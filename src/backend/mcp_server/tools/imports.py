"""
Import tools: the AI reads a bank export in the conversation and imports it through these.

Flow: start_import -> add_import_rows (as many calls as needed, up to 500 rows each) ->
finish_import. Rows wait in fct_import_staged_rows until finish_import, which checks them against
what the AI says it sent, skips ones already in the ledger, adds the starting-balance rows and then
writes everything as one import batch, the unit of "Undo" in the app (Import -> Your imports).

Every check that protects the user's data is here, not in the prompt: IDs must be the user's own,
counts and totals must match, and nothing is visible in balances before finish_import succeeds.
"""

import datetime
import logging
from collections import Counter
from collections.abc import Sequence
from decimal import Decimal
from typing import Annotated, Any, Literal, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    IMPORT_BATCHES_COLUMNS,
    IMPORT_STAGED_ROWS_COLUMNS,
    TAGS_COLUMNS,
    TRANSACTION_TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ...helper.imports import (
    BATCHES_TABLE,
    STAGED_ROWS_TABLE,
    STATUS_COMMITTED,
    STATUS_PENDING,
    create_batch,
    fetch_active_fund_ids,
    find_batch,
    list_committed_batches,
    starting_balance_category,
    sum_amounts,
    undo_batch,
)
from ...helper.statement_import.balance import (
    STARTING_BALANCE_NOTE,
    adjustment_date,
    balance_adjustment,
    fund_opening,
)
from ...helper.transaction_filters import fetch_all_pages
from ..auth import McpUser, get_mcp_user
from ._common import DESTRUCTIVE, READ_ONLY, WRITE, db_errors

logger = logging.getLogger(__name__)

TX = TRANSACTIONS_COLUMNS
STAGED = IMPORT_STAGED_ROWS_COLUMNS
BATCH = IMPORT_BATCHES_COLUMNS

MAX_ROWS_PER_CALL = 500
MAX_ROWS_PER_IMPORT = 20_000
MAX_PROBLEMS_SHOWN = 10
# Pending imports older than this were abandoned (the chat ended); start_import clears them.
ABANDONED_AFTER = datetime.timedelta(hours=24)
CENT = Decimal("0.01")

ImportId = Annotated[str, Field(description="The import_id start_import returned")]


def _rows(data: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], data or [])


def _money(value: Any) -> Decimal:
    return Decimal(str(value)).quantize(CENT)


# ================================================================================================
#                                           Models
# ================================================================================================

class ImportRow(BaseModel):
    account_id: str = Field(description="Account the transaction belongs to (list_accounts / create_account)")
    date: datetime.date = Field(description="Booking date, YYYY-MM-DD")
    amount: Decimal = Field(
        description="Signed, in the account's currency: negative = money out, positive = money in"
    )
    category_id: int = Field(description="Category ID (list_categories / create_category)")
    notes: str | None = Field(
        default=None,
        max_length=500,
        description="Short payment description as the bank wrote it; keep it to a few words, never a sentence",
    )
    savings_fund_id: str | None = Field(
        default=None,
        description="Savings fund this money goes into (negative amount) or comes out of (positive), "
                    "if any. See get_guide('funds').",
    )
    tag_ids: list[int] | None = Field(default=None, max_length=10, description="Tag IDs (list_tags)")


class ClosingBalance(BaseModel):
    account_id: str
    balance: Decimal = Field(description="The account's balance after the statement's last transaction")
    as_of: datetime.date | None = Field(
        default=None, description="Day that balance refers to; default: the account's last imported date"
    )


class FundBalance(BaseModel):
    savings_fund_id: str
    balance: Decimal = Field(description="What the fund holds as of the import's last date")
    account_id: str = Field(
        description="Account whose money the fund is kept in; its starting balance absorbs the "
                    "fund's opening so the account total doesn't change"
    )


class ImportStarted(BaseModel):
    import_id: str
    max_rows_per_call: int = MAX_ROWS_PER_CALL


class RowsAdded(BaseModel):
    import_id: str
    rows_added: int
    rows_staged: int = Field(description="Rows waiting in this import so far, across all calls")
    total_staged: float = Field(description="Sum of all staged amounts so far (mixed currencies are just added up)")


class BalanceRow(BaseModel):
    account_id: str | None = None
    savings_fund_id: str | None = None
    amount: float


class ImportFinished(BaseModel):
    import_id: str
    transactions_imported: int = Field(description="Statement rows written (starting-balance rows not included)")
    duplicates_skipped: int = Field(description="Rows left out because the same transaction was already in the app")
    starting_balances: list[BalanceRow] = Field(description="'Starting balance' rows added per account")
    fund_openings: list[BalanceRow] = Field(description="Opening amounts booked per savings fund")
    date_from: datetime.date
    date_to: datetime.date
    undo: str = Field(description="How the user can undo this import")


class ImportSummary(BaseModel):
    import_id: str
    source: Literal["file", "screenshot", "ai"]
    source_name: str | None
    account_id: str | None = Field(description="Null when the import spans accounts")
    transactions: int
    date_from: datetime.date | None
    date_to: datetime.date | None
    created_at: str | None


# ================================================================================================
#                                           Helpers
# ================================================================================================

def _pending_batch(client: Any, import_id: str) -> dict[str, Any]:
    try:
        batch = find_batch(client, import_id)
    except Exception:
        batch = None  # not a UUID: PostgREST rejects the filter
    if batch is None:
        raise ToolError(f"No import with id {import_id}. Call start_import first.")
    if batch.get(BATCH.STATUS.value) != STATUS_PENDING:
        raise ToolError("This import is already finished. Start a new one with start_import.")
    return cast(dict[str, Any], batch)


def owned_ids(client: Any, table: str, id_col: str, active_col: str | None = None) -> set[str]:
    cols = id_col if active_col is None else f"{id_col},{active_col}"
    rows = _rows(client.table(table).select(cols).execute().data)
    return {str(r[id_col]) for r in rows if active_col is None or r.get(active_col) is not False}


def row_problems(
    rows: Sequence[ImportRow],
    accounts: set[str],
    categories: set[str],
    funds: set[str],
    tags: set[str],
    today: datetime.date,
) -> list[str]:
    problems: list[str] = []
    for i, row in enumerate(rows):
        where = f"row {i} ({row.date} {row.amount})"
        if row.account_id not in accounts:
            problems.append(f"{where}: account {row.account_id} is not one of the user's active accounts")
        if str(row.category_id) not in categories:
            problems.append(f"{where}: category {row.category_id} is not one of the user's active categories")
        if row.savings_fund_id is not None and row.savings_fund_id not in funds:
            problems.append(f"{where}: savings fund {row.savings_fund_id} is not one of the user's active funds")
        unknown_tags = [t for t in row.tag_ids or [] if str(t) not in tags]
        if unknown_tags:
            problems.append(f"{where}: tags {unknown_tags} don't exist")
        if row.amount == 0:
            problems.append(f"{where}: amount is 0")
        if row.date > today:
            problems.append(f"{where}: date is in the future")
    return problems


def _staged_rows(client: Any, import_id: str) -> list[dict[str, Any]]:
    query = (
        client.table(STAGED_ROWS_TABLE)
        .select("*")
        .eq(STAGED.BATCH_ID.value, import_id)
        .order(STAGED.ID.value)
    )
    return _rows(fetch_all_pages(query))


def _existing_keys(
    client: Any, account_ids: set[str], date_from: datetime.date, date_to: datetime.date
) -> Counter[tuple[str, str, Decimal]]:
    """(account, date, amount) of the transactions already in the ledger, with how many of each."""
    query = (
        client.table("fct_transactions")
        .select(f"{TX.ID.value},{TX.ACCOUNT_ID.value},{TX.DATE.value},{TX.AMOUNT.value}")
        .in_(TX.ACCOUNT_ID.value, sorted(account_ids))
        .gte(TX.DATE.value, date_from.isoformat())
        .lte(TX.DATE.value, date_to.isoformat())
        .order(TX.ID.value)
    )
    return Counter(
        (str(r[TX.ACCOUNT_ID.value]), str(r[TX.DATE.value]), _money(r[TX.AMOUNT.value]))
        for r in _rows(fetch_all_pages(query))
    )


def _drop_duplicates(staged: list[dict[str, Any]], existing: Counter[tuple[str, str, Decimal]]) -> list[dict[str, Any]]:
    """
    Leave out staged rows that match a ledger transaction on account, date and amount. Each
    ledger transaction matches at most one staged row, so two real 100 CZK coffees on one day
    still import when only one is in the app.
    """
    remaining = existing.copy()
    kept: list[dict[str, Any]] = []
    for row in staged:
        key = (str(row[STAGED.ACCOUNT_ID.value]), str(row[STAGED.DATE.value]), _money(row[STAGED.AMOUNT.value]))
        if remaining[key] > 0:
            remaining[key] -= 1
        else:
            kept.append(row)
    return kept


def _date(row: dict[str, Any]) -> datetime.date:
    return datetime.date.fromisoformat(str(row[STAGED.DATE.value]))


# ================================================================================================
#                                           Tools
# ================================================================================================

def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=WRITE)
    def start_import(
        ctx: Context,
        app_name: Annotated[
            str, Field(min_length=1, max_length=40, description="Your app's name, e.g. Claude; shown in the user's import list")
        ],
    ) -> ImportStarted:
        """
        Begin importing transactions (from a bank statement the user gave you, for example).

        Before calling this, follow get_guide('import'): agree with the user which account(s)
        the rows belong to, what to create, how to treat transfers and which balances to set.
        Then send the rows with add_import_rows and complete with finish_import. Nothing shows
        in the user's budget until finish_import succeeds.
        """
        user = get_mcp_user(ctx)
        with db_errors("start the import", user):
            client = get_db_client(user.access_token)
            cutoff = datetime.datetime.now(datetime.UTC) - ABANDONED_AFTER
            try:
                (
                    client.table(BATCHES_TABLE)
                    .delete()
                    .eq(BATCH.STATUS.value, STATUS_PENDING)
                    .lt(BATCH.CREATED_AT.value, cutoff.isoformat())
                    .execute()
                )
            except Exception as e:  # noqa: BLE001 -- tidying up never blocks a new import
                logger.info(f"Clearing abandoned AI imports failed: {e}")
            batch = create_batch(
                client,
                user.user_id,
                source="ai",
                source_name=app_name.strip(),
                account_id=None,
                row_count=0,
                date_from=None,
                date_to=None,
                status=STATUS_PENDING,
            )
        return ImportStarted(import_id=str(batch[BATCH.ID.value]))

    @mcp.tool(annotations=WRITE)
    def add_import_rows(
        ctx: Context,
        import_id: ImportId,
        rows: Annotated[list[ImportRow], Field(min_length=1, max_length=MAX_ROWS_PER_CALL)],
    ) -> RowsAdded:
        """
        Add up to 500 transactions to a started import. Call as many times as needed.

        Every row needs an account, a date, a signed amount and a category; IDs must come from
        list_accounts, list_categories, list_savings_funds and list_tags (or what you created).
        If any row is invalid, none of this call's rows are added and the error lists the
        problems: fix them and send the same rows again. Rows are not visible in the app until
        finish_import.
        """
        user = get_mcp_user(ctx)
        with db_errors("add the rows", user):
            client = get_db_client(user.access_token)
            _pending_batch(client, import_id)

            problems = row_problems(
                rows,
                accounts=owned_ids(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, ACCOUNTS_COLUMNS.IS_ACTIVE.value),
                categories=owned_ids(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, CATEGORIES_COLUMNS.IS_ACTIVE.value),
                funds=fetch_active_fund_ids(client),
                tags=owned_ids(client, "dim_tags", TAGS_COLUMNS.ID.value),
                today=datetime.date.today(),
            )
            if problems:
                shown = "\n".join(f"- {p}" for p in problems[:MAX_PROBLEMS_SHOWN])
                more = f"\n...and {len(problems) - MAX_PROBLEMS_SHOWN} more" if len(problems) > MAX_PROBLEMS_SHOWN else ""
                raise ToolError(f"No rows were added. Fix these and send the rows again:\n{shown}{more}")

            already = _staged_rows(client, import_id)
            if len(already) + len(rows) > MAX_ROWS_PER_IMPORT:
                raise ToolError(
                    f"One import holds at most {MAX_ROWS_PER_IMPORT} rows. Finish this one and start another."
                )

            client.table(STAGED_ROWS_TABLE).insert([
                {
                    STAGED.BATCH_ID.value: import_id,
                    STAGED.USER_ID.value: user.user_id,
                    STAGED.ACCOUNT_ID.value: row.account_id,
                    STAGED.CATEGORY_ID.value: row.category_id,
                    STAGED.SAVINGS_FUND_ID.value: row.savings_fund_id,
                    STAGED.DATE.value: row.date.isoformat(),
                    STAGED.AMOUNT.value: str(row.amount.quantize(CENT)),
                    STAGED.NOTES.value: row.notes,
                    STAGED.TAG_IDS.value: sorted(set(row.tag_ids)) if row.tag_ids else None,
                }
                for row in rows
            ]).execute()

        total = sum((_money(r[STAGED.AMOUNT.value]) for r in already), Decimal(0)) + sum(
            (r.amount.quantize(CENT) for r in rows), Decimal(0)
        )
        return RowsAdded(
            import_id=import_id, rows_added=len(rows), rows_staged=len(already) + len(rows), total_staged=float(total)
        )

    @mcp.tool(annotations=WRITE)
    def finish_import(
        ctx: Context,
        import_id: ImportId,
        expected_row_count: Annotated[int, Field(ge=1, description="How many rows you sent in total, across all add_import_rows calls")],
        expected_total: Annotated[Decimal, Field(description="Sum of all amounts you sent")],
        closing_balances: Annotated[
            list[ClosingBalance] | None,
            Field(description="Per account: the balance the statement ends at. Adds one 'Starting balance' row so the account ends exactly there."),
        ] = None,
        fund_balances: Annotated[
            list[FundBalance] | None,
            Field(description="Per savings fund: what it holds as of the import's last date. Books its opening amount."),
        ] = None,
        skip_duplicates: Annotated[
            bool, Field(description="Leave out rows already in the app (same account, date and amount)")
        ] = True,
    ) -> ImportFinished:
        """
        Check and save the import. Only after the user saw your summary and said yes.

        The row count and total must match what you sent, so a dropped or doubled chunk is
        caught: if they don't, nothing is saved and the error says what arrived. Then rows already
        in the app are skipped, starting balances and fund openings are added, and everything is
        saved as one import the user can undo in the app (Import -> Your imports) or with
        undo_import.
        """
        user = get_mcp_user(ctx)
        with db_errors("finish the import", user):
            client = get_db_client(user.access_token)
            _pending_batch(client, import_id)
            staged = _staged_rows(client, import_id)
            if not staged:
                raise ToolError("This import has no rows. Send them with add_import_rows first.")

            staged_total = sum((_money(r[STAGED.AMOUNT.value]) for r in staged), Decimal(0))
            if len(staged) != expected_row_count or abs(staged_total - expected_total) > CENT:
                raise ToolError(
                    f"Nothing was saved: {len(staged)} rows totalling {staged_total} arrived, but you expected "
                    f"{expected_row_count} rows totalling {expected_total}. Compare your chunks, then undo_import "
                    "this one and start again, or add the missing rows."
                )

            rows = staged
            if skip_duplicates:
                accounts = {str(r[STAGED.ACCOUNT_ID.value]) for r in staged}
                rows = _drop_duplicates(
                    staged, _existing_keys(client, accounts, min(map(_date, staged)), max(map(_date, staged)))
                )
            skipped = len(staged) - len(rows)
            if not rows:
                raise ToolError(
                    f"All {len(staged)} rows are already in the app, so there is nothing to import. "
                    "Call undo_import to discard this import."
                )

            transactions, starting, openings = _balance_rows(client, user, rows, closing_balances or [], fund_balances or [])
            transactions = [_transaction(r, user, import_id) for r in rows] + [
                {**t, TX.IMPORT_BATCH_ID.value: import_id} for t in transactions
            ]

            inserted = _rows(client.table("fct_transactions").insert(transactions).execute().data)
            try:
                tag_links = [
                    {
                        TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value: tx[TX.ID.value],
                        TRANSACTION_TAGS_COLUMNS.TAG_ID.value: tag_id,
                        TRANSACTION_TAGS_COLUMNS.USER_ID.value: user.user_id,
                    }
                    for tx, row in zip(inserted, rows, strict=False)
                    for tag_id in row.get(STAGED.TAG_IDS.value) or []
                ]
                if tag_links:
                    client.table("fct_transaction_tags").insert(tag_links).execute()
            except Exception:
                # Keep it all-or-nothing: take the transactions out again; the staged rows stay for a retry.
                client.table("fct_transactions").delete().eq(TX.IMPORT_BATCH_ID.value, import_id).execute()
                raise

            dates = [_date(r) for r in rows]
            account_ids = {str(r[STAGED.ACCOUNT_ID.value]) for r in rows}
            (
                client.table(BATCHES_TABLE)
                .update({
                    BATCH.STATUS.value: STATUS_COMMITTED,
                    BATCH.ROW_COUNT.value: len(rows),
                    BATCH.DATE_FROM.value: min(dates).isoformat(),
                    BATCH.DATE_TO.value: max(dates).isoformat(),
                    BATCH.ACCOUNT_ID.value: next(iter(account_ids)) if len(account_ids) == 1 else None,
                })
                .eq(BATCH.ID.value, import_id)
                .execute()
            )
            try:
                client.table(STAGED_ROWS_TABLE).delete().eq(STAGED.BATCH_ID.value, import_id).execute()
            except Exception as e:  # noqa: BLE001 -- leftovers are invisible and go with the batch on undo
                logger.info(f"Clearing staged rows of import {import_id} failed: {e}")

        logger.info(
            f"AI import committed - user_id: {user.user_id}, batch: {import_id}, rows: {len(rows)}, skipped: {skipped}"
        )
        return ImportFinished(
            import_id=import_id,
            transactions_imported=len(rows),
            duplicates_skipped=skipped,
            starting_balances=starting,
            fund_openings=openings,
            date_from=min(dates),
            date_to=max(dates),
            undo="In the app: Profile -> Import -> Your imports -> Undo. Or ask me to undo it.",
        )

    @mcp.tool(annotations=READ_ONLY)
    def list_imports(
        ctx: Context, limit: Annotated[int, Field(ge=1, le=100)] = 20
    ) -> list[ImportSummary]:
        """The user's past imports (from files, screenshots and AI apps), newest first."""
        user = get_mcp_user(ctx)
        with db_errors("load the imports", user):
            batches = list_committed_batches(get_db_client(user.access_token), limit)
        return [
            ImportSummary(
                import_id=str(b[BATCH.ID.value]),
                source=b.get(BATCH.SOURCE.value) or "file",
                source_name=b.get(BATCH.SOURCE_NAME.value),
                account_id=b.get(BATCH.ACCOUNT_ID.value),
                transactions=int(b.get(BATCH.ROW_COUNT.value) or 0),
                date_from=b.get(BATCH.DATE_FROM.value),
                date_to=b.get(BATCH.DATE_TO.value),
                created_at=b.get(BATCH.CREATED_AT.value),
            )
            for b in batches
        ]

    @mcp.tool(annotations=DESTRUCTIVE)
    def undo_import(ctx: Context, import_id: ImportId) -> str:
        """
        Remove an import completely: every transaction it added (even ones edited since) and its
        starting-balance rows. Also discards an unfinished import. Only when the user asks for it.
        Accounts and categories created along the way stay.
        """
        user = get_mcp_user(ctx)
        with db_errors("undo the import", user):
            client = get_db_client(user.access_token)
            try:
                batch = find_batch(client, import_id)
            except Exception:
                batch = None
            if batch is None:
                raise ToolError(f"No import with id {import_id}.")
            count = undo_batch(client, import_id)
        return f"Removed the import and its {count} transaction(s)."


# ================================================================================================
#                                   Building the transactions
# ================================================================================================

def _transaction(row: dict[str, Any], user: McpUser, import_id: str) -> dict[str, Any]:
    return {
        TX.USER_ID.value: user.user_id,
        TX.ACCOUNT_ID.value: row[STAGED.ACCOUNT_ID.value],
        TX.CATEGORY_ID.value: row[STAGED.CATEGORY_ID.value],
        TX.AMOUNT.value: float(_money(row[STAGED.AMOUNT.value])),
        TX.DATE.value: str(row[STAGED.DATE.value]),
        TX.NOTES.value: row.get(STAGED.NOTES.value),
        TX.SAVINGS_FUND_ID.value: row.get(STAGED.SAVINGS_FUND_ID.value),
        TX.IMPORT_BATCH_ID.value: import_id,
    }


def _balance_rows(
    client: Any,
    user: McpUser,
    rows: list[dict[str, Any]],
    closing_balances: list[ClosingBalance],
    fund_balances: list[FundBalance],
) -> tuple[list[dict[str, Any]], list[BalanceRow], list[BalanceRow]]:
    """
    The 'Starting balance' transactions: one per account that needs it, plus one per fund opening.

    Same arithmetic as the file import (helper/statement_import/balance.py): the account row makes
    the account end at its stated balance; a fund opening is booked on the fund and given back to
    the account in its starting-balance row, so it moves the fund but not the account. Unlike a
    file import, AI rows may already touch funds, so those count towards the fund's balance too.
    """
    if not closing_balances and not fund_balances:
        return [], [], []

    accounts = owned_ids(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, ACCOUNTS_COLUMNS.IS_ACTIVE.value)
    for account_id in [c.account_id for c in closing_balances] + [f.account_id for f in fund_balances]:
        if account_id not in accounts:
            raise ToolError(f"Nothing was saved: account {account_id} is not one of the user's active accounts.")
    funds = fetch_active_fund_ids(client)
    for fb in fund_balances:
        if fb.savings_fund_id not in funds:
            raise ToolError(f"Nothing was saved: savings fund {fb.savings_fund_id} is not one of the user's active funds.")
    if len({c.account_id for c in closing_balances}) != len(closing_balances):
        raise ToolError("Nothing was saved: an account's closing balance is given twice.")
    if len({f.savings_fund_id for f in fund_balances}) != len(fund_balances):
        raise ToolError("Nothing was saved: a fund's balance is given twice.")

    all_dates = [_date(r) for r in rows]
    corrections: dict[str, Decimal] = {}
    first_date: dict[str, datetime.date] = {}
    for r in rows:
        acc = str(r[STAGED.ACCOUNT_ID.value])
        first_date[acc] = min(first_date.get(acc, _date(r)), _date(r))

    for cb in closing_balances:
        own = [r for r in rows if str(r[STAGED.ACCOUNT_ID.value]) == cb.account_id]
        as_of = cb.as_of or (max(map(_date, own)) if own else max(all_dates))
        imported = sum((_money(r[STAGED.AMOUNT.value]) for r in own if _date(r) <= as_of), Decimal(0))
        before = sum_amounts(client, TX.ACCOUNT_ID.value, cb.account_id, as_of)
        corrections[cb.account_id] = corrections.get(cb.account_id, Decimal(0)) + balance_adjustment(
            cb.balance, before, imported
        )

    openings: list[tuple[FundBalance, Decimal]] = []
    as_of_all = max(all_dates)
    for fb in fund_balances:
        staged_fund = sum(
            (_money(r[STAGED.AMOUNT.value]) for r in rows
             if r.get(STAGED.SAVINGS_FUND_ID.value) == fb.savings_fund_id and _date(r) <= as_of_all),
            Decimal(0),
        )
        before = -(sum_amounts(client, TX.SAVINGS_FUND_ID.value, fb.savings_fund_id, as_of_all) + staged_fund)
        opening = fund_opening(fb.balance, before)
        if opening != 0:
            openings.append((fb, opening))
            corrections[fb.account_id] = corrections.get(fb.account_id, Decimal(0)) + opening

    corrections = {acc: amount for acc, amount in corrections.items() if amount != 0}
    if not corrections and not openings:
        return [], [], []

    categories = _rows(
        client.table("dim_categories_users")
        .select(f"{CATEGORIES_COLUMNS.ID.value},{CATEGORIES_COLUMNS.NAME.value},{CATEGORIES_COLUMNS.TYPE.value},{CATEGORIES_COLUMNS.IS_ACTIVE.value}")
        .execute()
        .data
    )
    category_id = starting_balance_category(client, categories, user.user_id)

    def row(account_id: str, amount: Decimal, fund_id: str | None = None) -> dict[str, Any]:
        day = adjustment_date(first_date.get(account_id, min(all_dates)))
        return {
            TX.USER_ID.value: user.user_id,
            TX.ACCOUNT_ID.value: account_id,
            TX.CATEGORY_ID.value: category_id,
            TX.AMOUNT.value: float(amount),
            TX.DATE.value: day.isoformat(),
            TX.NOTES.value: STARTING_BALANCE_NOTE,
            TX.SAVINGS_FUND_ID.value: fund_id,
        }

    transactions = [row(acc, amount) for acc, amount in corrections.items()]
    # Negative = money into the fund (a fund's balance is minus the sum of its rows).
    transactions += [row(fb.account_id, -opening, fb.savings_fund_id) for fb, opening in openings]
    return (
        transactions,
        [BalanceRow(account_id=acc, amount=float(amount)) for acc, amount in corrections.items()],
        [BalanceRow(savings_fund_id=fb.savings_fund_id, amount=float(opening)) for fb, opening in openings],
    )
