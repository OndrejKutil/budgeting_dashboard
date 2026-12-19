"""
Trading212 deposits and withdrawals: reading them from T212 into fct_t212_cash_flows, and
turning the stored rows into a "net deposited" series for the value chart.

Source is T212's own transaction list only, never the budget ledger (docs/specs/ui-polish.md
§3.7). That list is paged (50 items, newest first, cursor in `nextPagePath`) and rate limited to
about 6 requests a minute, so:

  * The first syncs after connecting read the whole list, at most MAX_PAGES_PER_RUN pages per
    sync. Where an unfinished read should resume is kept in fct_t212_connection.cash_flows_cursor;
    cash_flows_backfilled_at is set once the end is reached. Until then the read path reports no
    deposits at all, so the UI hides the line instead of showing a figure that is too low.
  * Later syncs read from the newest item until they meet a reference that is already stored --
    normally a single request.
  * A 429 ends the read for this sync and keeps the position; nothing is retried in a loop.

Nothing here raises: deposits are an extra on top of the positions sync, and a failure in them
must never turn a good sync into a failed one.
"""

import datetime
import logging
from collections.abc import Callable

from . import trading212_client as t212
from .columns import T212_CASH_FLOWS_COLUMNS, T212_CONNECTION_COLUMNS
from .transaction_filters import fetch_all_pages

logger = logging.getLogger(__name__)

CASH_FLOWS_TABLE = "fct_t212_cash_flows"
CONNECTION_TABLE = "fct_t212_connection"

# Six requests a minute is T212's documented limit for this endpoint; stay under it so the rest
# of the sync (and the next user's sync on the cron path) isn't the one that gets the 429.
MAX_PAGES_PER_RUN = 5

# Money moving in or out of the account. Fees, interest and dividends are not deposits -- they
# are part of what the account made or lost, so they belong in the gain.
_INFLOW_TYPES = {"DEPOSIT"}
_OUTFLOW_TYPES = {"WITHDRAW", "WITHDRAWAL"}
_SIGNED_TYPES = {"TRANSFER"}  # between your own T212 accounts; T212's sign gives the direction

# Not a T212 type: what this module stores instead of the DEPOSIT + WITHDRAW pair T212 lists for
# a currency conversion inside the account (e.g. USD left over from a sale changed into CZK).
# No money enters or leaves, so it must not count as a deposit.
CONVERSION_TYPE = "CONVERSION"


def net_amount(type_: str | None, amount: float) -> float:
    """
    How much an item adds to (or takes from) the money you put in.

    Deposits count in and withdrawals out whatever sign T212 gives them -- the docs don't say
    which convention it uses, and getting it backwards would double the error rather than
    cancel it. Transfers keep their sign. Every other type counts zero.
    """
    kind = (type_ or "").upper()
    if kind in _INFLOW_TYPES:
        return abs(amount)
    if kind in _OUTFLOW_TYPES:
        return -abs(amount)
    if kind in _SIGNED_TYPES:
        return amount
    return 0.0


def to_row(item: dict, user_id: str, currency: str) -> dict | None:
    """
    A T212 transaction item as a fct_t212_cash_flows row, or None if it's unusable.

    `currency` (the account's) is only the fallback: an item carries its own, and a deposit in
    another currency (say 74 EUR into a CZK account) must not be stored as 74 CZK.
    """
    type_ = item.get("type")
    occurred_at = item.get("dateTime") or item.get("date")
    try:
        amount = float(item.get("amount"))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not isinstance(type_, str) or not type_ or not isinstance(occurred_at, str):
        return None

    # Every item should carry a reference. If one doesn't, a key built from its own fields still
    # deduplicates it across syncs.
    reference = item.get("reference")
    if not isinstance(reference, str) or not reference:
        reference = f"{type_}:{occurred_at}:{amount}"

    return {
        T212_CASH_FLOWS_COLUMNS.USER_ID_FK.value: user_id,
        T212_CASH_FLOWS_COLUMNS.T212_REFERENCE.value: reference,
        T212_CASH_FLOWS_COLUMNS.TYPE.value: type_.upper(),
        T212_CASH_FLOWS_COLUMNS.AMOUNT.value: amount,
        T212_CASH_FLOWS_COLUMNS.CURRENCY.value: _item_currency(item) or currency,
        T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value: occurred_at,
    }


def _item_currency(item: dict) -> str | None:
    value = item.get("currency")
    return value.upper() if isinstance(value, str) and len(value) == 3 else None


def mark_conversions(rows: list[dict]) -> None:
    """
    Retype, in place, each DEPOSIT + WITHDRAW pair that T212 lists at the same moment in two
    different currencies: that is a currency conversion inside the account, not money in and out.
    """
    by_time: dict[str, list[dict]] = {}
    for row in rows:
        if row[T212_CASH_FLOWS_COLUMNS.TYPE.value] in ("DEPOSIT", "WITHDRAW", "WITHDRAWAL"):
            by_time.setdefault(row[T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value], []).append(row)
    for group in by_time.values():
        deposits = [r for r in group if r[T212_CASH_FLOWS_COLUMNS.TYPE.value] == "DEPOSIT"]
        withdrawals = [r for r in group if r[T212_CASH_FLOWS_COLUMNS.TYPE.value] != "DEPOSIT"]
        if len(deposits) == 1 and len(withdrawals) == 1:
            pair = deposits + withdrawals
            if pair[0][T212_CASH_FLOWS_COLUMNS.CURRENCY.value] != pair[1][T212_CASH_FLOWS_COLUMNS.CURRENCY.value]:
                for r in pair:
                    r[T212_CASH_FLOWS_COLUMNS.TYPE.value] = CONVERSION_TYPE


def _known_references(db_client, user_id: str) -> set[str]:
    query = (
        db_client.table(CASH_FLOWS_TABLE)
        .select(f"{T212_CASH_FLOWS_COLUMNS.ID_PK.value},{T212_CASH_FLOWS_COLUMNS.T212_REFERENCE.value}")
        .eq(T212_CASH_FLOWS_COLUMNS.USER_ID_FK.value, user_id)
        .order(T212_CASH_FLOWS_COLUMNS.ID_PK.value)
    )
    return {row[T212_CASH_FLOWS_COLUMNS.T212_REFERENCE.value] for row in fetch_all_pages(query)}


def sync_cash_flows(
    db_client,
    connection: dict,
    api_key: str,
    api_secret: str,
    currency: str | None,
    *,
    max_pages: int = MAX_PAGES_PER_RUN,
) -> None:
    """Read new items of the T212 transaction list into fct_t212_cash_flows. Never raises."""
    if not currency:
        return  # can't label the amounts; the next sync will have the currency

    user_id = connection[T212_CONNECTION_COLUMNS.USER_ID_FK.value]
    connection_id = connection[T212_CONNECTION_COLUMNS.ID_PK.value]
    backfilled = bool(connection.get(T212_CONNECTION_COLUMNS.CASH_FLOWS_BACKFILLED_AT.value))
    cursor = connection.get(T212_CONNECTION_COLUMNS.CASH_FLOWS_CURSOR.value)

    try:
        known = _known_references(db_client, user_id)
    except Exception as e:
        logger.warning(f"T212 cash flows: could not read stored references for user {user_id}: {e}")
        return

    budget = max_pages
    rows: dict[str, dict] = {}

    def walk(path: str | None, stop_on_known: bool) -> tuple[bool, str | None]:
        """
        Read pages starting at `path` (None = newest). -> (reached the end, page to resume at).

        "The end" is the last page, or -- with stop_on_known -- a page holding an item that is
        already stored, since everything older than it is stored too.
        """
        nonlocal budget
        while budget > 0:
            try:
                items, next_path = t212.get_transactions_page(api_key, api_secret, path)
            except t212.T212RateLimitError:
                logger.info(f"T212 cash flows: rate limited for user {user_id}; resuming next sync")
                return False, path
            budget -= 1
            met_known = False
            for item in items:
                row = to_row(item, user_id, currency)
                if row is None:
                    continue
                reference = row[T212_CASH_FLOWS_COLUMNS.T212_REFERENCE.value]
                if reference in known:
                    met_known = True
                else:
                    rows[reference] = row
            if next_path is None or (stop_on_known and met_known):
                return True, None
            path = next_path
        return False, path

    updates: dict = {}
    try:
        if backfilled:
            walk(None, stop_on_known=True)
        else:
            if cursor:
                # Mid-backfill: first whatever arrived since it started, then carry on from the
                # cursor. The first read ignores stored items, so it always starts at the top.
                walk(None, stop_on_known=True)
            done, resume_at = walk(cursor, stop_on_known=False)
            if done:
                updates = {
                    T212_CONNECTION_COLUMNS.CASH_FLOWS_CURSOR.value: None,
                    T212_CONNECTION_COLUMNS.CASH_FLOWS_BACKFILLED_AT.value: datetime.datetime.now(
                        datetime.UTC
                    ).isoformat(),
                }
            elif resume_at:
                updates = {T212_CONNECTION_COLUMNS.CASH_FLOWS_CURSOR.value: resume_at}
    except t212.T212ApiError as e:
        logger.warning(f"T212 cash flows: transaction list fetch failed for user {user_id}: {e}")

    # Write the rows before moving the cursor: if the write fails, the next sync reads the same
    # pages again instead of skipping them.
    try:
        if rows:
            mark_conversions(list(rows.values()))
            db_client.table(CASH_FLOWS_TABLE).upsert(
                list(rows.values()),
                on_conflict=f"{T212_CASH_FLOWS_COLUMNS.USER_ID_FK.value},{T212_CASH_FLOWS_COLUMNS.T212_REFERENCE.value}",
            ).execute()
        if updates:
            db_client.table(CONNECTION_TABLE).update(updates).eq(
                T212_CONNECTION_COLUMNS.ID_PK.value, connection_id
            ).execute()
    except Exception as e:
        logger.warning(f"T212 cash flows: could not store cash flows for user {user_id}: {e}")


# ================================================================================================
#                                   Read side
# ================================================================================================

def load_cash_flows(db_client, user_id: str) -> list[dict]:
    """Every stored cash flow of a user, oldest first."""
    query = (
        db_client.table(CASH_FLOWS_TABLE)
        .select(
            f"{T212_CASH_FLOWS_COLUMNS.ID_PK.value},"
            f"{T212_CASH_FLOWS_COLUMNS.TYPE.value},"
            f"{T212_CASH_FLOWS_COLUMNS.AMOUNT.value},"
            f"{T212_CASH_FLOWS_COLUMNS.CURRENCY.value},"
            f"{T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value}"
        )
        .eq(T212_CASH_FLOWS_COLUMNS.USER_ID_FK.value, user_id)
        .order(T212_CASH_FLOWS_COLUMNS.ID_PK.value)
    )
    rows = fetch_all_pages(query)
    rows.sort(key=lambda row: _parse_ts(row[T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value]))
    return rows


def _parse_ts(value: str) -> datetime.datetime:
    parsed = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=datetime.UTC)


def net_deposits_by_time(
    rows: list[dict],
    base_currency: str,
    get_rate: Callable[[str | None, str | None], float],
    rate_on: Callable[[str | None, str | None, datetime.date], float] | None = None,
) -> list[tuple[datetime.datetime, float]]:
    """
    [(time, net deposited up to and including that time)] in base_currency, oldest first, one
    entry per item that moves money. Converted the same way the value history is -- at each
    day's own rate when `rate_on` is given, else at the current rate -- so the gap between the
    two lines is never an FX artefact of converting them differently.
    """
    running = 0.0
    series: list[tuple[datetime.datetime, float]] = []
    for row in rows:
        amount = net_amount(row.get(T212_CASH_FLOWS_COLUMNS.TYPE.value), float(row[T212_CASH_FLOWS_COLUMNS.AMOUNT.value]))
        if amount == 0.0:
            continue
        occurred_at = _parse_ts(row[T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value])
        currency = row.get(T212_CASH_FLOWS_COLUMNS.CURRENCY.value)
        rate = rate_on(currency, base_currency, occurred_at.date()) if rate_on else get_rate(currency, base_currency)
        running += amount * rate
        series.append((occurred_at, running))
    return series


def net_deposits_at(series: list[tuple[datetime.datetime, float]], at: str) -> float:
    """Net deposited as of an ISO timestamp (0 before the first deposit)."""
    moment = _parse_ts(at)
    value = 0.0
    for occurred_at, running in series:
        if occurred_at > moment:
            break
        value = running
    return value
