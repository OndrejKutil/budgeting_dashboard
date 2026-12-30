"""
Setup tools: accounts, categories, savings funds and tags -- create, edit, delete.

The AI must propose these to the user and get a yes first (server instructions and the import
prompt say so, and the client asks before running a write tool). Names are checked against the
user's existing ones so a retried call can't create duplicates. Deleting follows the app's rules
(routers/accounts.py etc.): an account or fund must be at zero, and anything transactions still
use is archived (made inactive) instead of deleted, so no transaction loses its category.
"""

from decimal import Decimal
from typing import Annotated, Any, Literal, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import (
    ACCOUNTS_COLUMNS,
    CATEGORIES_COLUMNS,
    SAVINGS_FUNDS_COLUMNS,
    TAGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ...schemas.base import CategoryType, SpendingType
from ..auth import get_mcp_user
from ._common import DESTRUCTIVE, EDIT, WRITE, check_currency, db_errors

AccountType = Literal["checking", "savings", "credit", "cash", "investment"]

Name = Annotated[str, Field(min_length=1, max_length=100, description="Name as the user will see it")]


class CreatedAccount(BaseModel):
    id: str = Field(description="New account ID, for add_import_rows and filters")
    name: str
    type: AccountType
    currency: str


class CreatedCategory(BaseModel):
    id: int = Field(description="New category ID, for add_import_rows and filters")
    name: str
    type: CategoryType
    spending_type: SpendingType


def _rows(data: Any) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], data or [])


def _same_name(a: str, b: str) -> bool:
    return a.strip().casefold() == b.strip().casefold()


class CreatedFund(BaseModel):
    id: str = Field(description="New savings fund ID")
    name: str
    target_amount: int


class CreatedTag(BaseModel):
    id: int = Field(description="New tag ID")
    name: str


def _one(client: Any, table: str, id_col: str, row_id: str | int, what: str) -> dict[str, Any]:
    """The user's row (RLS-scoped) or a ToolError saying it doesn't exist."""
    found = _rows(client.table(table).select("*").eq(id_col, row_id).limit(1).execute().data)
    if not found:
        raise ToolError(f"No {what} with id {row_id}.")
    return found[0]


def _clash(client: Any, table: str, id_col: str, name_col: str, name: str, own_id: str | int,
           active_col: str | None, what: str) -> None:
    """ToolError if another active row already has this name."""
    cols = f"{id_col},{name_col}" + (f",{active_col}" if active_col else "")
    for row in _rows(client.table(table).select(cols).execute().data):
        if str(row[id_col]) == str(own_id) or (active_col and row.get(active_col) is False):
            continue
        if _same_name(str(row[name_col]), name):
            raise ToolError(f"Another {what} is already named '{row[name_col]}' (id {row[id_col]}).")


def _usage(client: Any, column: str, value: str | int) -> tuple[bool, Decimal]:
    """Whether any transaction uses this account/category/fund, and the sum of their amounts."""
    rows = _rows(
        client.table("fct_transactions")
        .select(f"{TRANSACTIONS_COLUMNS.ID.value},{TRANSACTIONS_COLUMNS.AMOUNT.value}")
        .eq(column, value)
        .execute()
        .data
    )
    return bool(rows), sum((Decimal(str(r[TRANSACTIONS_COLUMNS.AMOUNT.value])) for r in rows), Decimal(0))


def _changes(**fields: Any) -> dict[str, Any]:
    changes = {k: v for k, v in fields.items() if v is not None}
    if not changes:
        raise ToolError("Nothing to change: pass at least one field.")
    return changes


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=WRITE)
    def create_account(ctx: Context, name: Name, type: AccountType, currency: str) -> CreatedAccount:
        """
        Create a new account (a bank account, card, cash wallet, savings or investment account).

        Only after the user agreed to it: propose the name, type and currency first. Use it when
        a statement belongs to an account the user doesn't have in the app yet, or for the other
        side of transfers to an own account the user wants tracked. Fails if an active account
        with the same name exists (its ID is in the error).
        Don't add a new savings account: money set aside is tracked in savings funds
        (get_guide('funds')).
        """
        user = get_mcp_user(ctx)
        code = check_currency(currency)
        with db_errors("create the account", user):
            client = get_db_client(user.access_token)
            existing = _rows(
                client.table("dim_accounts")
                .select(f"{ACCOUNTS_COLUMNS.ID.value},{ACCOUNTS_COLUMNS.NAME.value},{ACCOUNTS_COLUMNS.IS_ACTIVE.value}")
                .execute()
                .data
            )
            for row in existing:
                if row.get(ACCOUNTS_COLUMNS.IS_ACTIVE.value) is not False and _same_name(
                    str(row[ACCOUNTS_COLUMNS.NAME.value]), name
                ):
                    raise ToolError(
                        f"An account named '{row[ACCOUNTS_COLUMNS.NAME.value]}' already exists "
                        f"(id {row[ACCOUNTS_COLUMNS.ID.value]}). Use it instead."
                    )
            created = _rows(
                client.table("dim_accounts")
                .insert({
                    ACCOUNTS_COLUMNS.NAME.value: name.strip(),
                    ACCOUNTS_COLUMNS.TYPE.value: type,
                    ACCOUNTS_COLUMNS.CURRENCY.value: code,
                    ACCOUNTS_COLUMNS.IS_ACTIVE.value: True,
                    ACCOUNTS_COLUMNS.USER_ID.value: user.user_id,
                })
                .execute()
                .data
            )[0]
        return CreatedAccount(id=str(created[ACCOUNTS_COLUMNS.ID.value]), name=name.strip(), type=type, currency=code)

    @mcp.tool(annotations=WRITE)
    def create_category(
        ctx: Context,
        name: Name,
        type: Annotated[
            Literal["income", "expense", "saving", "investment", "exclude"],
            Field(description="income or expense for real money in/out; saving or investment for money "
                              "set aside; exclude for movements left out of analytics"),
        ],
        spending_type: Annotated[
            SpendingType,
            Field(description="Budget bucket: Core (essentials like rent), Necessary (needed but "
                              "variable), Fun (wants), Future (saving/investing), Income (for income)"),
        ],
    ) -> CreatedCategory:
        """
        Create a new transaction category.

        Only after the user agreed to it: propose the name, type and spending type first, with
        the transactions that would use it. Prefer the user's existing categories; create one
        only for a group of transactions none of them fits. Fails if an active category with the
        same name exists (its ID is in the error).
        """
        user = get_mcp_user(ctx)
        with db_errors("create the category", user):
            client = get_db_client(user.access_token)
            existing = _rows(
                client.table("dim_categories_users")
                .select(f"{CATEGORIES_COLUMNS.ID.value},{CATEGORIES_COLUMNS.NAME.value},{CATEGORIES_COLUMNS.IS_ACTIVE.value}")
                .execute()
                .data
            )
            for row in existing:
                if row.get(CATEGORIES_COLUMNS.IS_ACTIVE.value) is not False and _same_name(
                    str(row[CATEGORIES_COLUMNS.NAME.value]), name
                ):
                    raise ToolError(
                        f"A category named '{row[CATEGORIES_COLUMNS.NAME.value]}' already exists "
                        f"(id {row[CATEGORIES_COLUMNS.ID.value]}). Use it instead."
                    )
            created = _rows(
                client.table("dim_categories_users")
                .insert({
                    CATEGORIES_COLUMNS.NAME.value: name.strip(),
                    CATEGORIES_COLUMNS.TYPE.value: type,
                    CATEGORIES_COLUMNS.SPENDING_TYPE.value: spending_type,
                    CATEGORIES_COLUMNS.IS_ACTIVE.value: True,
                    CATEGORIES_COLUMNS.USER_ID.value: user.user_id,
                })
                .execute()
                .data
            )[0]
        return CreatedCategory(
            id=int(created[CATEGORIES_COLUMNS.ID.value]), name=name.strip(), type=type, spending_type=spending_type
        )

    # ------------------------------------------------------------------ accounts

    @mcp.tool(annotations=EDIT)
    def update_account(
        ctx: Context,
        account_id: str,
        name: Name | None = None,
        type: AccountType | None = None,
        currency: Annotated[str | None, Field(description="Only for an account without transactions")] = None,
        is_active: Annotated[bool | None, Field(description="False closes the account, true reopens it")] = None,
    ) -> str:
        """Rename an account, change its type or currency, or close / reopen it. Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("update the account", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, account_id, "account")
            if name is not None:
                _clash(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, ACCOUNTS_COLUMNS.NAME.value, name, account_id,
                       ACCOUNTS_COLUMNS.IS_ACTIVE.value, "account")
            code = None
            if currency is not None:
                code = check_currency(currency)
                if _usage(client, TRANSACTIONS_COLUMNS.ACCOUNT_ID.value, account_id)[0]:
                    raise ToolError("This account has transactions in its currency, so its currency can't change. Create a new account instead.")
            changes = _changes(**{
                ACCOUNTS_COLUMNS.NAME.value: name.strip() if name else None,
                ACCOUNTS_COLUMNS.TYPE.value: type,
                ACCOUNTS_COLUMNS.CURRENCY.value: code,
                ACCOUNTS_COLUMNS.IS_ACTIVE.value: is_active,
            })
            client.table("dim_accounts").update(changes).eq(ACCOUNTS_COLUMNS.ID.value, account_id).execute()
        return f"Account {account_id} updated: {', '.join(changes)}."

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_account(ctx: Context, account_id: str) -> str:
        """
        Delete an account. Its balance must be zero. If it has transactions it is closed (kept,
        hidden from new entries) instead, so history stays intact. Only after the user agreed.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the account", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_accounts", ACCOUNTS_COLUMNS.ID.value, account_id, "account")
            used, balance = _usage(client, TRANSACTIONS_COLUMNS.ACCOUNT_ID.value, account_id)
            if round(balance, 2) != 0:
                raise ToolError(f"The account's balance is {balance}, not zero. Move the money out first (a transfer).")
            if used:
                client.table("dim_accounts").update({ACCOUNTS_COLUMNS.IS_ACTIVE.value: False}).eq(ACCOUNTS_COLUMNS.ID.value, account_id).execute()
                return "The account has transactions, so it was closed instead of deleted."
            client.table("dim_accounts").delete().eq(ACCOUNTS_COLUMNS.ID.value, account_id).execute()
        return "Account deleted."

    # ------------------------------------------------------------------ categories

    @mcp.tool(annotations=EDIT)
    def update_category(
        ctx: Context,
        category_id: int,
        name: Name | None = None,
        type: Literal["income", "expense", "saving", "investment", "exclude"] | None = None,
        spending_type: SpendingType | None = None,
        is_active: Annotated[bool | None, Field(description="False archives it, true brings it back")] = None,
    ) -> str:
        """
        Rename a category, change its type or spending type, or archive / restore it. Changing
        the type moves all its transactions between income, spending and savings in every
        report: say so to the user. Only after the user agreed.
        """
        user = get_mcp_user(ctx)
        with db_errors("update the category", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, category_id, "category")
            if name is not None:
                _clash(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, CATEGORIES_COLUMNS.NAME.value, name,
                       category_id, CATEGORIES_COLUMNS.IS_ACTIVE.value, "category")
            changes = _changes(**{
                CATEGORIES_COLUMNS.NAME.value: name.strip() if name else None,
                CATEGORIES_COLUMNS.TYPE.value: type,
                CATEGORIES_COLUMNS.SPENDING_TYPE.value: spending_type,
                CATEGORIES_COLUMNS.IS_ACTIVE.value: is_active,
            })
            client.table("dim_categories_users").update(changes).eq(CATEGORIES_COLUMNS.ID.value, category_id).execute()
        return f"Category {category_id} updated: {', '.join(changes)}."

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_category(ctx: Context, category_id: int) -> str:
        """
        Delete a category. If transactions use it, it is archived instead so they keep their
        category; move them first (update_transaction) if the user wants it gone. Only after the
        user agreed.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the category", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_categories_users", CATEGORIES_COLUMNS.ID.value, category_id, "category")
            if _usage(client, TRANSACTIONS_COLUMNS.CATEGORY_ID.value, category_id)[0]:
                client.table("dim_categories_users").update({CATEGORIES_COLUMNS.IS_ACTIVE.value: False}).eq(CATEGORIES_COLUMNS.ID.value, category_id).execute()
                return "Transactions use this category, so it was archived instead of deleted."
            client.table("dim_categories_users").delete().eq(CATEGORIES_COLUMNS.ID.value, category_id).execute()
        return "Category deleted."

    # ------------------------------------------------------------------ savings funds

    @mcp.tool(annotations=WRITE)
    def create_savings_fund(
        ctx: Context,
        name: Name,
        target_amount: Annotated[int, Field(ge=0, description="Goal in the user's main currency; 0 = no target")] = 0,
    ) -> CreatedFund:
        """Create a savings fund (a goal like Emergency fund or Japan trip). Only after the user agreed. See get_guide('funds')."""
        user = get_mcp_user(ctx)
        with db_errors("create the savings fund", user):
            client = get_db_client(user.access_token)
            _clash(client, "dim_savings_funds", SAVINGS_FUNDS_COLUMNS.ID.value, SAVINGS_FUNDS_COLUMNS.NAME.value, name, "",
                   SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value, "savings fund")
            created = _rows(
                client.table("dim_savings_funds")
                .insert({
                    SAVINGS_FUNDS_COLUMNS.NAME.value: name.strip(),
                    SAVINGS_FUNDS_COLUMNS.TARGET_AMOUNT.value: target_amount,
                    SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value: True,
                    SAVINGS_FUNDS_COLUMNS.USER_ID.value: user.user_id,
                })
                .execute()
                .data
            )[0]
        return CreatedFund(id=str(created[SAVINGS_FUNDS_COLUMNS.ID.value]), name=name.strip(), target_amount=target_amount)

    @mcp.tool(annotations=EDIT)
    def update_savings_fund(
        ctx: Context,
        savings_fund_id: str,
        name: Name | None = None,
        target_amount: Annotated[int | None, Field(ge=0, description="0 = no target")] = None,
    ) -> str:
        """Rename a savings fund or change its target. Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("update the savings fund", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_savings_funds", SAVINGS_FUNDS_COLUMNS.ID.value, savings_fund_id, "savings fund")
            if name is not None:
                _clash(client, "dim_savings_funds", SAVINGS_FUNDS_COLUMNS.ID.value, SAVINGS_FUNDS_COLUMNS.NAME.value, name,
                       savings_fund_id, SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value, "savings fund")
            changes = _changes(**{
                SAVINGS_FUNDS_COLUMNS.NAME.value: name.strip() if name else None,
                SAVINGS_FUNDS_COLUMNS.TARGET_AMOUNT.value: target_amount,
            })
            client.table("dim_savings_funds").update(changes).eq(SAVINGS_FUNDS_COLUMNS.ID.value, savings_fund_id).execute()
        return f"Savings fund {savings_fund_id} updated: {', '.join(changes)}."

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_savings_fund(ctx: Context, savings_fund_id: str) -> str:
        """
        Delete a savings fund. It must hold nothing (withdraw the money first). If transactions
        use it, it is archived instead. Only after the user agreed.
        """
        user = get_mcp_user(ctx)
        with db_errors("delete the savings fund", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_savings_funds", SAVINGS_FUNDS_COLUMNS.ID.value, savings_fund_id, "savings fund")
            used, total = _usage(client, TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value, savings_fund_id)
            if round(total, 2) != 0:
                raise ToolError(f"The fund still holds {-total}. Withdraw it first (a transaction with 'Savings Funds Withdrawal').")
            if used:
                client.table("dim_savings_funds").update({SAVINGS_FUNDS_COLUMNS.IS_ACTIVE.value: False}).eq(SAVINGS_FUNDS_COLUMNS.ID.value, savings_fund_id).execute()
                return "Transactions use this fund, so it was archived instead of deleted."
            client.table("dim_savings_funds").delete().eq(SAVINGS_FUNDS_COLUMNS.ID.value, savings_fund_id).execute()
        return "Savings fund deleted."

    # ------------------------------------------------------------------ tags

    @mcp.tool(annotations=WRITE)
    def create_tag(ctx: Context, name: Annotated[str, Field(min_length=1, max_length=50)]) -> CreatedTag:
        """Create a tag (a label across categories, like 'Holiday 2026' or 'Work trip'). Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("create the tag", user):
            client = get_db_client(user.access_token)
            _clash(client, "dim_tags", TAGS_COLUMNS.ID.value, TAGS_COLUMNS.NAME.value, name, -1, None, "tag")
            created = _rows(
                client.table("dim_tags").insert({TAGS_COLUMNS.NAME.value: name.strip(), TAGS_COLUMNS.USER_ID.value: user.user_id}).execute().data
            )[0]
        return CreatedTag(id=int(created[TAGS_COLUMNS.ID.value]), name=name.strip())

    @mcp.tool(annotations=EDIT)
    def update_tag(ctx: Context, tag_id: int, name: Annotated[str, Field(min_length=1, max_length=50)]) -> str:
        """Rename a tag. Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("rename the tag", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_tags", TAGS_COLUMNS.ID.value, tag_id, "tag")
            _clash(client, "dim_tags", TAGS_COLUMNS.ID.value, TAGS_COLUMNS.NAME.value, name, tag_id, None, "tag")
            client.table("dim_tags").update({TAGS_COLUMNS.NAME.value: name.strip()}).eq(TAGS_COLUMNS.ID.value, tag_id).execute()
        return f"Tag {tag_id} renamed to '{name.strip()}'."

    @mcp.tool(annotations=DESTRUCTIVE)
    def delete_tag(ctx: Context, tag_id: int) -> str:
        """Delete a tag. Its transactions stay; they just lose this tag. Only after the user agreed."""
        user = get_mcp_user(ctx)
        with db_errors("delete the tag", user):
            client = get_db_client(user.access_token)
            _one(client, "dim_tags", TAGS_COLUMNS.ID.value, tag_id, "tag")
            client.table("dim_tags").delete().eq(TAGS_COLUMNS.ID.value, tag_id).execute()
        return "Tag deleted."

