"""
Write tools for single transactions: create a few, edit one, delete some.

Bulk history goes through the import tools (imports.py), which stage, check and undo as one batch.
These are for everyday changes ("add yesterday's 250 Kč lunch", "move this to Groceries"). Every
account, category, fund and tag ID is checked as the user's own first: foreign-key checks bypass
RLS, so the database alone would accept another user's category on the user's transaction.
"""

import datetime
from decimal import Decimal
from typing import Annotated, Any, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    TAGS_COLUMNS,
    TRANSACTION_TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ...helper.imports import fetch_active_fund_ids
from ...helper.merchants import load_merchant_book
from ...helper.shared_costs_store import plan_shared_parts, save_shared_parts
from ..auth import McpUser, get_mcp_user
from ._common import DESTRUCTIVE, EDIT, WRITE, db_errors, http_errors
from .imports import CENT, MAX_PROBLEMS_SHOWN, ImportRow, owned_ids, row_problems
from .merchants import resolve_merchant

TX = TRANSACTIONS_COLUMNS
MAX_PER_CALL = 50


def _rows(data: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], data or [])


class NewTransaction(ImportRow):
    """A transaction to add: an import row plus its merchant."""

    merchant: str | None = Field(
        default=None,
        max_length=200,
        description="Who was paid, in one short name: 'Billa', 'Netflix', 'Landlord'. Reuse a name from "
                    "list_merchants when one fits. Leave out for transfers, savings and fund moves.",
    )
    notes: str | None = Field(
        default=None,
        max_length=500,
        description="Only what the merchant and category don't already say, in a few words "
                    "('birthday gift', 'May rent'). Leave out when there is nothing to add; never a sentence.",
    )
    is_one_off: bool = Field(
        default=False,
        description="Leave it out of averages, rates and comparisons. Only when the user says so. See get_guide('one_offs').",
    )


class SavedTransaction(BaseModel):
    id: str
    account_id: str
    date: datetime.date
    amount: float
    category_id: int
    savings_fund_id: str | None
    merchant: str | None = None
    notes: str | None
    is_one_off: bool = False
    tag_ids: list[int] | None = None


def _saved(row: dict[str, Any], tag_ids: list[int] | None = None) -> SavedTransaction:
    return SavedTransaction(
        id=str(row[TX.ID.value]),
        account_id=str(row[TX.ACCOUNT_ID.value]),
        date=row[TX.DATE.value],
        amount=float(row[TX.AMOUNT.value]),
        category_id=int(row[TX.CATEGORY_ID.value]),
        savings_fund_id=row.get(TX.SAVINGS_FUND_ID.value),
        merchant=row.get(TX.MERCHANT.value),
        notes=row.get(TX.NOTES.value),
        is_one_off=bool(row.get(TX.IS_ONE_OFF.value)),
        tag_ids=tag_ids,
    )


def _owned(client: Any) -> dict[str, set[str]]:
    return {
        "accounts": owned_ids(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, ACCOUNTS_COLUMNS.IS_ACTIVE.value),
        "categories": owned_ids(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, CATEGORIES_COLUMNS.IS_ACTIVE.value),
        "funds": fetch_active_fund_ids(client),
        "tags": owned_ids(client, "dim_tags", TAGS_COLUMNS.ID.value),
    }


def _raise_problems(problems: list[str], what: str) -> None:
    if problems:
        shown = "\n".join(f"- {p}" for p in problems[:MAX_PROBLEMS_SHOWN])
        raise ToolError(f"Nothing was {what}. Fix these and try again:\n{shown}")


def _link_tags(client: Any, user: McpUser, transaction_id: str, tag_ids: list[int]) -> None:
    rows = [
        {
            TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value: transaction_id,
            TRANSACTION_TAGS_COLUMNS.TAG_ID.value: tag_id,
            TRANSACTION_TAGS_COLUMNS.USER_ID.value: user.user_id,
        }
        for tag_id in dict.fromkeys(tag_ids)
    ]
    if rows:
        client.table("fct_transaction_tags").insert(rows).execute()


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=WRITE)
    def create_transactions(
        ctx: Context,
        transactions: Annotated[list[NewTransaction], Field(min_length=1, max_length=MAX_PER_CALL)],
    ) -> list[SavedTransaction]:
        """
        Add up to 50 transactions the user tells you about (a cash payment, a missed card
        payment). For a bank statement or longer history use the import tools instead: they
        skip duplicates and can be undone as one import.

        Put who was paid in `merchant` (short, reusing a name from list_merchants) and keep
        `notes` for the little that's left; see get_guide('merchants').

        Signed amounts: negative = money out. If any transaction is invalid, none are added.
        """
        user = get_mcp_user(ctx)
        with db_errors("add the transactions", user):
            client = get_db_client(user.access_token)
            owned = _owned(client)
            book = load_merchant_book(client)
            _raise_problems(
                row_problems(transactions, owned["accounts"], owned["categories"], owned["funds"], owned["tags"], datetime.date.today()),
                "added",
            )
            inserted = _rows(
                client.table("fct_transactions")
                .insert([
                    {
                        TX.USER_ID.value: user.user_id,
                        TX.ACCOUNT_ID.value: t.account_id,
                        TX.CATEGORY_ID.value: t.category_id,
                        TX.AMOUNT.value: float(t.amount.quantize(CENT)),
                        TX.DATE.value: t.date.isoformat(),
                        TX.MERCHANT.value: resolve_merchant(book, t.merchant),
                        TX.NOTES.value: t.notes,
                        TX.SAVINGS_FUND_ID.value: t.savings_fund_id,
                        TX.IS_ONE_OFF.value: t.is_one_off,
                    }
                    for t in transactions
                ])
                .execute()
                .data
            )
            for row, t in zip(inserted, transactions, strict=False):
                if t.tag_ids:
                    _link_tags(client, user, str(row[TX.ID.value]), t.tag_ids)
        return [_saved(row, t.tag_ids) for row, t in zip(inserted, transactions, strict=False)]

    @mcp.tool(annotations=EDIT)
    def update_transaction(
        ctx: Context,
        transaction_id: Annotated[str, Field(description="ID from search_transactions")],
        date: datetime.date | None = None,
        amount: Annotated[Decimal | None, Field(description="Signed: negative = money out")] = None,
        account_id: str | None = None,
        category_id: int | None = None,
        merchant: Annotated[
            str | None,
            Field(max_length=200, description="Who was paid, one short name (see list_merchants); '' removes it"),
        ] = None,
        notes: Annotated[str | None, Field(max_length=500, description="A few words; '' removes it")] = None,
        savings_fund_id: Annotated[str | None, Field(description="Move it into this savings fund")] = None,
        remove_savings_fund: Annotated[bool, Field(description="Take it out of its savings fund")] = False,
        tag_ids: Annotated[list[int] | None, Field(description="Replaces all its tags; [] removes them", max_length=10)] = None,
        is_one_off: Annotated[
            bool | None, Field(description="Mark it as a one-off, or take the mark off. See get_guide('one_offs')")
        ] = None,
    ) -> SavedTransaction:
        """
        Change one transaction. Only the fields you pass change. Show the user the change
        (before and after) and get a yes first.
        """
        user = get_mcp_user(ctx)
        if savings_fund_id and remove_savings_fund:
            raise ToolError("Pass either savings_fund_id or remove_savings_fund, not both.")
        with db_errors("update the transaction", user):
            client = get_db_client(user.access_token)
            current = _rows(client.table("fct_transactions").select("*").eq(TX.ID.value, transaction_id).limit(1).execute().data)
            if not current:
                raise ToolError(f"No transaction with id {transaction_id}.")
            before = current[0]
            merged = ImportRow(
                account_id=account_id or str(before[TX.ACCOUNT_ID.value]),
                date=date or before[TX.DATE.value],
                amount=amount if amount is not None else Decimal(str(before[TX.AMOUNT.value])),
                category_id=category_id if category_id is not None else int(before[TX.CATEGORY_ID.value]),
                notes=(notes or None) if notes is not None else before.get(TX.NOTES.value),
                savings_fund_id=None if remove_savings_fund else (savings_fund_id or before.get(TX.SAVINGS_FUND_ID.value)),
                tag_ids=tag_ids,
            )
            owned = _owned(client)
            # An unchanged account, category or fund may be archived since; only new ones must be active.
            problems = [
                p for p in row_problems([merged], owned["accounts"] | {str(before[TX.ACCOUNT_ID.value])},
                                        owned["categories"] | {str(before[TX.CATEGORY_ID.value])},
                                        owned["funds"] | {str(before.get(TX.SAVINGS_FUND_ID.value))},
                                        owned["tags"], datetime.date.today())
            ]
            _raise_problems(problems, "changed")
            # Shared parts must still fit the new amount, and a payment that settled them can't shrink.
            with http_errors():
                parts_plan = plan_shared_parts(
                    client, None, amount=merged.amount, account_id=merged.account_id,
                    category_id=merged.category_id, tx_date=merged.date, transaction_id=transaction_id,
                )

            changes: dict[str, Any] = {}
            if date is not None:
                changes[TX.DATE.value] = date.isoformat()
            if amount is not None:
                changes[TX.AMOUNT.value] = float(amount.quantize(CENT))
            if account_id is not None:
                changes[TX.ACCOUNT_ID.value] = account_id
            if category_id is not None:
                changes[TX.CATEGORY_ID.value] = category_id
            if merchant is not None:
                changes[TX.MERCHANT.value] = resolve_merchant(load_merchant_book(client), merchant)
            if notes is not None:
                changes[TX.NOTES.value] = notes or None
            if savings_fund_id is not None or remove_savings_fund:
                changes[TX.SAVINGS_FUND_ID.value] = merged.savings_fund_id
            if is_one_off is not None:
                changes[TX.IS_ONE_OFF.value] = is_one_off
            if not changes and tag_ids is None:
                raise ToolError("Nothing to change: pass at least one field.")

            after = before
            if changes:
                after = _rows(client.table("fct_transactions").update(changes).eq(TX.ID.value, transaction_id).execute().data)[0]
                if parts_plan:
                    save_shared_parts(client, parts_plan, transaction_id, user.user_id)
            if tag_ids is not None:
                client.table("fct_transaction_tags").delete().eq(TRANSACTION_TAGS_COLUMNS.TRANSACTION_ID.value, transaction_id).execute()
                _link_tags(client, user, transaction_id, tag_ids)
        return _saved(after, tag_ids)

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_transactions(
        ctx: Context,
        transaction_ids: Annotated[list[str], Field(min_length=1, max_length=MAX_PER_CALL, description="IDs from search_transactions")],
    ) -> str:
        """
        Delete up to 50 transactions by ID. This can't be undone: list them for the user (date,
        amount, note) and get a clear yes first. To remove a whole import, use undo_import.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the transactions", user):
            client = get_db_client(user.access_token)
            ids = list(dict.fromkeys(transaction_ids))
            found = {str(r[TX.ID.value]) for r in _rows(client.table("fct_transactions").select(TX.ID.value).in_(TX.ID.value, ids).execute().data)}
            missing = [i for i in ids if i not in found]
            if missing:
                raise ToolError(f"Nothing was deleted: no transaction with id {', '.join(missing[:MAX_PROBLEMS_SHOWN])}.")
            deleted = _rows(client.table("fct_transactions").delete().in_(TX.ID.value, ids).execute().data)
        return f"Deleted {len(deleted)} transaction(s)."
