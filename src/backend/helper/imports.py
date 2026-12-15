"""
Import batches, shared by every way of importing: a bank file (routers/statement_import.py), a
screenshot (routers/screenshot_import.py) and an AI app over MCP (mcp_server/tools/imports.py).

A batch is the unit of "Undo": every transaction an import writes carries its id. Also here: the
balance arithmetic a file or AI import uses to make an account (and its savings funds) end at the
balance the user states, via one "Starting balance" transaction.
"""

from __future__ import annotations

import datetime
import logging
from decimal import Decimal
from typing import Any, Literal

from .columns import (
    CATEGORIES_COLUMNS,
    IMPORT_BATCHES_COLUMNS,
    SAVINGS_FUNDS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from .statement_import.balance import (
    EXCLUDE_TYPE,
    STARTING_BALANCE_NAME,
    pick_starting_balance_category,
)

logger = logging.getLogger(__name__)

BATCHES_TABLE = "fct_import_batches"
STAGED_ROWS_TABLE = "fct_import_staged_rows"
FETCH_PAGE_SIZE = 1000
MAX_BATCHES_LISTED = 100

ImportSource = Literal["file", "screenshot", "ai"]
STATUS_PENDING = "pending"
STATUS_COMMITTED = "committed"


def sum_amounts(client: Any, column: str, value: str, as_of: datetime.date) -> Decimal:
    """
    Sum of the transactions with `column` = `value` dated on or before `as_of`, all pages. Stated
    balances are the ones after an import's last row, so later transactions already in the ledger
    must not count -- otherwise importing an older file would be off by everything since.
    """
    query = (
        client.table("fct_transactions")
        .select(f"{TRANSACTIONS_COLUMNS.ID.value},{TRANSACTIONS_COLUMNS.AMOUNT.value}")
        .eq(column, value)
        .lte(TRANSACTIONS_COLUMNS.DATE.value, as_of.isoformat())
        .order(TRANSACTIONS_COLUMNS.ID.value)
    )
    total = Decimal(0)
    offset = 0
    while True:
        batch = query.range(offset, offset + FETCH_PAGE_SIZE - 1).execute().data or []
        total += sum((Decimal(str(r[TRANSACTIONS_COLUMNS.AMOUNT.value])) for r in batch), Decimal(0))
        if len(batch) < FETCH_PAGE_SIZE:
            break
        offset += FETCH_PAGE_SIZE
    return total


def fetch_active_fund_ids(client: Any) -> set[str]:
    response = (
        client.table("dim_savings_funds")
        .select(SAVINGS_FUNDS_COLUMNS.ID.value)
        .eq(SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value, True)
        .execute()
    )
    return {str(r[SAVINGS_FUNDS_COLUMNS.ID.value]) for r in response.data or []}


def starting_balance_category(client: Any, categories: list[dict], user_id: str) -> int:
    """The user's Starting Balance category, created from the template if they have no exclude one."""
    existing = pick_starting_balance_category(categories)
    if existing is not None:
        return int(existing)
    row: dict[str, Any] = {
        CATEGORIES_COLUMNS.NAME.value: STARTING_BALANCE_NAME,
        CATEGORIES_COLUMNS.TYPE.value: EXCLUDE_TYPE,
        CATEGORIES_COLUMNS.IS_ACTIVE.value: True,
        CATEGORIES_COLUMNS.USER_ID.value: user_id,
    }
    try:
        template = (
            client.table("dim_categories")
            .select(CATEGORIES_COLUMNS.SPENDING_TYPE.value)
            .eq(CATEGORIES_COLUMNS.NAME.value, STARTING_BALANCE_NAME)
            .limit(1)
            .execute()
        )
        if template.data and template.data[0].get(CATEGORIES_COLUMNS.SPENDING_TYPE.value):
            row[CATEGORIES_COLUMNS.SPENDING_TYPE.value] = template.data[0][CATEGORIES_COLUMNS.SPENDING_TYPE.value]
    except Exception as e:  # noqa: BLE001 -- the column default is fine too
        logger.info(f"Reading the Starting Balance template failed: {str(e)}")
    created = client.table("dim_categories_users").insert(row).execute()
    return int(created.data[0][CATEGORIES_COLUMNS.ID.value])


def create_batch(
    client: Any,
    user_id: str,
    *,
    source: ImportSource,
    account_id: str | None,
    row_count: int,
    date_from: datetime.date | None,
    date_to: datetime.date | None,
    source_name: str | None = None,
    status: str = STATUS_COMMITTED,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Insert one batch row and return it."""
    row: dict[str, Any] = {
        IMPORT_BATCHES_COLUMNS.USER_ID.value: user_id,
        IMPORT_BATCHES_COLUMNS.ACCOUNT_ID.value: account_id,
        IMPORT_BATCHES_COLUMNS.SOURCE.value: source,
        IMPORT_BATCHES_COLUMNS.SOURCE_NAME.value: source_name,
        IMPORT_BATCHES_COLUMNS.STATUS.value: status,
        IMPORT_BATCHES_COLUMNS.ROW_COUNT.value: row_count,
        IMPORT_BATCHES_COLUMNS.DATE_FROM.value: date_from.isoformat() if date_from else None,
        IMPORT_BATCHES_COLUMNS.DATE_TO.value: date_to.isoformat() if date_to else None,
        **(extra or {}),
    }
    return dict(client.table(BATCHES_TABLE).insert(row).execute().data[0])


def delete_batch_quietly(client: Any, batch_id: str) -> None:
    """Remove a batch whose transactions failed to save. Logged, never raised: the caller is already failing."""
    try:
        client.table(BATCHES_TABLE).delete().eq(IMPORT_BATCHES_COLUMNS.ID.value, batch_id).execute()
    except Exception as cleanup_error:  # noqa: BLE001
        logger.error(f"Removing the empty import batch {batch_id} failed: {str(cleanup_error)}")


def list_committed_batches(client: Any, limit: int = MAX_BATCHES_LISTED) -> list[dict[str, Any]]:
    """The user's finished imports, newest first. Pending AI imports aren't imports yet."""
    response = (
        client.table(BATCHES_TABLE)
        .select("*")
        .eq(IMPORT_BATCHES_COLUMNS.STATUS.value, STATUS_COMMITTED)
        .order(IMPORT_BATCHES_COLUMNS.CREATED_AT.value, desc=True)
        .limit(limit)
        .execute()
    )
    return [dict(r) for r in response.data or []]


def find_batch(client: Any, batch_id: str) -> dict[str, Any] | None:
    response = (
        client.table(BATCHES_TABLE)
        .select("*")
        .eq(IMPORT_BATCHES_COLUMNS.ID.value, batch_id)
        .limit(1)
        .execute()
    )
    return dict(response.data[0]) if response.data else None


def undo_batch(client: Any, batch_id: str) -> int:
    """
    Delete one import's transactions (including ones edited since; their tag links cascade),
    then the batch (its staged rows cascade). Returns how many transactions were removed.
    """
    deleted = (
        client.table("fct_transactions")
        .delete()
        .eq(TRANSACTIONS_COLUMNS.IMPORT_BATCH_ID.value, batch_id)
        .execute()
    )
    client.table(BATCHES_TABLE).delete().eq(IMPORT_BATCHES_COLUMNS.ID.value, batch_id).execute()
    return len(deleted.data or [])
