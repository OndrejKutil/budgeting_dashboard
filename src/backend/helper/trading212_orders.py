"""
Filled Trading 212 orders in fct_t212_orders, from two sources: the API's order history, read in
pages during the sync, and the CSV files a user can export and upload.

Both give the same fill different numbers, so a fill is recognised by what it was (`order_key`,
the table's unique constraint). An API row replaces the CSV row of the same fill, a CSV row never
replaces an API one: rows with source "api" then mark how far the API history has been read.
"""

import csv
import datetime
import io
import logging
import re
import time
from decimal import Decimal, InvalidOperation

from . import trading212_client as t212
from .columns import T212_CONNECTION_COLUMNS, T212_ORDERS_COLUMNS
from .transaction_filters import fetch_all_pages

logger = logging.getLogger(__name__)

ORDERS_TABLE = "fct_t212_orders"
CONNECTION_TABLE = "fct_t212_connection"
NO_PERMISSION = "no_permission"

# T212 allows 20 requests a minute here. The rest of a long history is read by the next syncs.
MAX_PAGES_PER_RUN = 15
TIME_BUDGET_SECONDS = 30.0

_CONFLICT_COLUMNS = ",".join(c.value for c in (
    T212_ORDERS_COLUMNS.USER_ID, T212_ORDERS_COLUMNS.ISIN, T212_ORDERS_COLUMNS.SIDE,
    T212_ORDERS_COLUMNS.FILLED_AT, T212_ORDERS_COLUMNS.QUANTITY,
))
_WRITE_CHUNK = 500


def parse_time(value: str) -> datetime.datetime:
    """A UTC time cut to the second; T212 writes it with and without fractions and offset."""
    parsed = datetime.datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=datetime.UTC)
    return parsed.astimezone(datetime.UTC).replace(microsecond=0)


def _decimal(value: object) -> Decimal | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        parsed = Decimal(str(value).strip())
    except InvalidOperation:
        return None
    return parsed if parsed.is_finite() else None


def order_key(row: dict) -> tuple:
    return (
        row[T212_ORDERS_COLUMNS.ISIN.value],
        row[T212_ORDERS_COLUMNS.SIDE.value],
        parse_time(row[T212_ORDERS_COLUMNS.FILLED_AT.value]),
        Decimal(str(row[T212_ORDERS_COLUMNS.QUANTITY.value])),
    )


def _row(
    *, user_id: str, isin: str, ticker: str, name: str | None, side: str, quantity: Decimal, price: Decimal,
    price_currency: str, total: Decimal | None, currency: str | None, filled_at: datetime.datetime,
    source: str, reference: str | None,
) -> dict:
    if total is None or not currency:
        currency, divisor = t212.to_major_currency(price_currency)
        total = quantity * price / Decimal(str(divisor))
    return {
        T212_ORDERS_COLUMNS.USER_ID.value: user_id,
        T212_ORDERS_COLUMNS.ISIN.value: isin,
        T212_ORDERS_COLUMNS.TICKER.value: ticker,
        T212_ORDERS_COLUMNS.INSTRUMENT_NAME.value: name,
        T212_ORDERS_COLUMNS.SIDE.value: side,
        T212_ORDERS_COLUMNS.QUANTITY.value: format(quantity, "f"),
        T212_ORDERS_COLUMNS.PRICE.value: format(price, "f"),
        T212_ORDERS_COLUMNS.PRICE_CURRENCY.value: price_currency,
        T212_ORDERS_COLUMNS.TOTAL.value: format(abs(total), "f"),
        T212_ORDERS_COLUMNS.CURRENCY.value: currency,
        T212_ORDERS_COLUMNS.FILLED_AT.value: filled_at.isoformat(),
        T212_ORDERS_COLUMNS.SOURCE.value: source,
        T212_ORDERS_COLUMNS.T212_REFERENCE.value: reference,
    }


# ================================================================================================
#                                   CSV files
# ================================================================================================

class OrdersFileError(ValueError):
    """The file can't be used; the message is written for the user."""


_TRADE_ACTION = re.compile(r"^(market|limit|stop|stop limit) (buy|sell)$")
_SPLIT_ACTIONS = {"stock split close": "split_out", "stock split open": "split_in"}
# Older exports name the currency in the header: "Total (EUR)" instead of "Currency (Total)".
_TOTAL_WITH_CURRENCY = re.compile(r"^Total \(([A-Z]{3})\)$")
_REQUIRED_COLUMNS = {"Action", "ISIN", "Ticker", "No. of shares", "Price / share", "Currency (Price / share)"}


def parse_csv(content: bytes, file_name: str, user_id: str) -> list[dict]:
    """The filled orders of one T212 "history" export. Deposits, dividends and the like are skipped."""
    try:
        text = content.decode("utf-8-sig")
    except UnicodeDecodeError:
        raise OrdersFileError(f"{file_name} could not be read. Upload the CSV file as Trading 212 made it.")
    reader = csv.DictReader(io.StringIO(text, newline=""))
    try:
        headers = [header or "" for header in reader.fieldnames or []]
        time_column = next((h for h in headers if h in ("Time (UTC)", "Time")), None)
        if time_column is None or not _REQUIRED_COLUMNS <= set(headers):
            raise OrdersFileError(
                f"{file_name} is not a Trading 212 history export. In Trading 212 open History, "
                "choose the export and keep Orders included."
            )
        total_columns = {
            match.group(1): header for header in headers if (match := _TOTAL_WITH_CURRENCY.match(header))
        }
        rows = []
        for line in reader:
            side = _csv_side(line.get("Action"))
            if side is None:
                continue
            row = _csv_row(line, side, time_column, total_columns, user_id)
            if row is None:
                raise OrdersFileError(f"{file_name} has an order on line {reader.line_num} that could not be read.")
            rows.append(row)
    except csv.Error:
        raise OrdersFileError(f"{file_name} could not be read. Upload the CSV file as Trading 212 made it.")
    return rows


def _csv_side(action: str | None) -> str | None:
    name = (action or "").strip().lower()
    match = _TRADE_ACTION.match(name)
    return match.group(2) if match else _SPLIT_ACTIONS.get(name)


def _csv_row(line: dict, side: str, time_column: str, total_columns: dict[str, str], user_id: str) -> dict | None:
    def text(column: str) -> str:
        return (line.get(column) or "").strip()

    total, currency = _decimal(text("Total")), text("Currency (Total)")
    for code, column in total_columns.items():
        if total is None and (value := _decimal(text(column))) is not None:
            total, currency = value, code

    quantity, price = _decimal(text("No. of shares")), _decimal(text("Price / share"))
    if side.startswith("split") and price is None:
        price = Decimal(0)
    try:
        filled_at = parse_time(text(time_column))
    except ValueError:
        return None
    price_currency = text("Currency (Price / share)") or currency
    if not text("ISIN") or not text("Ticker") or not price_currency or quantity is None or quantity <= 0 or price is None:
        return None
    return _row(
        user_id=user_id, isin=text("ISIN"), ticker=text("Ticker"), name=text("Name") or None, side=side,
        quantity=quantity, price=price, price_currency=price_currency, total=total, currency=currency,
        filled_at=filled_at, source="csv", reference=text("ID") or None,
    )


def store_csv_rows(db_client, rows: list[dict]) -> int:
    """Insert the orders that aren't stored yet; returns how many that was."""
    unique = list({order_key(row): row for row in rows}.values())
    added = 0
    for i in range(0, len(unique), _WRITE_CHUNK):
        response = db_client.table(ORDERS_TABLE).upsert(
            unique[i:i + _WRITE_CHUNK], on_conflict=_CONFLICT_COLUMNS, ignore_duplicates=True
        ).execute()
        added += len(response.data or [])
    return added


# ================================================================================================
#                                   API
# ================================================================================================

def api_row(item: dict, user_id: str) -> dict | None:
    """
    One item of the order history as a row, or None when it isn't a filled trade or split. Other
    corporate actions (a spin-off, a merger) are left out: how they change the purchase date and
    price differs case by case, and the tax page reports pieces it can't explain.
    """
    raw_order, raw_fill = item.get("order"), item.get("fill")
    order: dict = raw_order if isinstance(raw_order, dict) else {}
    fill: dict = raw_fill if isinstance(raw_fill, dict) else {}
    raw_instrument, raw_wallet = order.get("instrument"), fill.get("walletImpact")
    instrument: dict = raw_instrument if isinstance(raw_instrument, dict) else {}
    wallet: dict = raw_wallet if isinstance(raw_wallet, dict) else {}

    kind = fill.get("type") or "TRADE"
    quantity, price = _decimal(fill.get("quantity")), _decimal(fill.get("price"))
    isin, ticker = instrument.get("isin"), instrument.get("ticker") or order.get("ticker")
    price_currency = instrument.get("currency") or order.get("currency")
    if kind not in ("TRADE", "STOCK_SPLIT") or not quantity or not isin or not ticker or not price_currency:
        return None
    try:
        filled_at = parse_time(str(fill.get("filledAt") or ""))
    except ValueError:
        return None

    # T212 gives sold pieces a minus sign.
    sells = order.get("side") == "SELL" or quantity < 0
    if kind == "STOCK_SPLIT":
        side = "split_out" if sells else "split_in"
    elif price is None:
        return None
    else:
        side = "sell" if sells else "buy"
    reference = fill.get("id") or order.get("id")
    return _row(
        user_id=user_id, isin=isin, ticker=ticker, name=instrument.get("name"), side=side,
        quantity=abs(quantity), price=price or Decimal(0), price_currency=price_currency,
        total=_decimal(wallet.get("netValue")), currency=wallet.get("currency"),
        filled_at=filled_at, source="api", reference=str(reference) if reference else None,
    )


def _known_api_keys(db_client, user_id: str) -> set[tuple]:
    query = (
        db_client.table(ORDERS_TABLE)
        .select(",".join(c.value for c in (
            T212_ORDERS_COLUMNS.ID, T212_ORDERS_COLUMNS.ISIN, T212_ORDERS_COLUMNS.SIDE,
            T212_ORDERS_COLUMNS.FILLED_AT, T212_ORDERS_COLUMNS.QUANTITY,
        )))
        .eq(T212_ORDERS_COLUMNS.USER_ID.value, user_id)
        .eq(T212_ORDERS_COLUMNS.SOURCE.value, "api")
        .order(T212_ORDERS_COLUMNS.ID.value)
    )
    return {order_key(row) for row in fetch_all_pages(query)}


def sync_orders(
    db_client, connection: dict, api_key: str, api_secret: str, *,
    max_pages: int = MAX_PAGES_PER_RUN, time_budget: float = TIME_BUDGET_SECONDS,
) -> None:
    """
    Read new pages of the order history into fct_t212_orders. Never raises: orders are an extra on
    top of the positions, like the cash flows.

    Each run first reads from the newest order down to one the API already gave us, then goes on
    with the unread older part, which starts at orders_cursor. If the first read is cut short, the
    unread part starts where it stopped.
    """
    user_id = connection[T212_CONNECTION_COLUMNS.USER_ID_FK.value]
    backfilled = bool(connection.get(T212_CONNECTION_COLUMNS.ORDERS_BACKFILLED_AT.value))
    cursor = connection.get(T212_CONNECTION_COLUMNS.ORDERS_CURSOR.value)
    error = connection.get(T212_CONNECTION_COLUMNS.ORDERS_ERROR.value)
    started = time.monotonic()
    pages_left = max_pages
    rows: dict[tuple, dict] = {}

    try:
        known = _known_api_keys(db_client, user_id)
    except Exception as e:
        logger.warning(f"T212 orders: could not read stored orders for user {user_id}: {e}")
        return

    def walk(path: str | None, stop_on_known: bool) -> tuple[bool, str | None]:
        """Read pages from `path` (None = newest) -> (nothing older is left to read, where to resume)."""
        nonlocal pages_left, error
        while pages_left > 0 and time.monotonic() - started < time_budget:
            pages_left -= 1
            try:
                items, next_path = t212.get_orders_page(api_key, api_secret, path)
            except t212.T212PermissionError:
                error = NO_PERMISSION
                return False, path
            except t212.T212ApiError as e:
                logger.info(f"T212 orders: stopped for user {user_id}, resuming next sync: {e}")
                return False, path
            error = None
            page = [row for item in items if (row := api_row(item, user_id)) is not None]
            keys = [order_key(row) for row in page]
            rows.update((key, row) for key, row in zip(keys, page, strict=True) if key not in known)
            if next_path is None or (stop_on_known and any(key in known for key in keys)):
                return True, None
            path = next_path
        return False, path

    resume_at = cursor
    if known:
        reached_known, stopped_at = walk(None, stop_on_known=True)
        if not reached_known and stopped_at:
            resume_at = stopped_at
        can_go_on = reached_known
    else:
        can_go_on = True
    if can_go_on and (resume_at or not backfilled):
        done, resume_at = walk(resume_at, stop_on_known=False)
        backfilled_now = done
    else:
        backfilled_now = False

    updates: dict = {
        T212_CONNECTION_COLUMNS.ORDERS_CURSOR.value: resume_at,
        T212_CONNECTION_COLUMNS.ORDERS_ERROR.value: error,
    }
    if backfilled_now:
        updates[T212_CONNECTION_COLUMNS.ORDERS_BACKFILLED_AT.value] = datetime.datetime.now(datetime.UTC).isoformat()

    # The rows first: if that fails, the next sync reads the same pages again.
    try:
        pending = list(rows.values())
        for i in range(0, len(pending), _WRITE_CHUNK):
            db_client.table(ORDERS_TABLE).upsert(
                pending[i:i + _WRITE_CHUNK], on_conflict=_CONFLICT_COLUMNS
            ).execute()
        if any(connection.get(column) != value for column, value in updates.items()):
            db_client.table(CONNECTION_TABLE).update(updates).eq(
                T212_CONNECTION_COLUMNS.ID_PK.value, connection[T212_CONNECTION_COLUMNS.ID_PK.value]
            ).execute()
    except Exception as e:
        logger.warning(f"T212 orders: could not store orders for user {user_id}: {e}")


def load_orders(db_client, user_id: str) -> list[dict]:
    """Every stored order of a user, in no particular order."""
    return fetch_all_pages(
        db_client.table(ORDERS_TABLE)
        .select("*")
        .eq(T212_ORDERS_COLUMNS.USER_ID.value, user_id)
        .order(T212_ORDERS_COLUMNS.ID.value)
    )
