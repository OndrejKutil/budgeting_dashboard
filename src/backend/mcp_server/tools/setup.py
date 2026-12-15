"""
Setup tools: create the accounts and categories an import needs.

The AI must propose these to the user and get a yes first (server instructions and the import
prompt say so, and the client asks before running a write tool). Names are checked against the
user's existing ones so a retried call can't create duplicates.
"""

from typing import Annotated, Any, Literal, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import ACCOUNTS_COLUMNS, CATEGORIES_COLUMNS
from ...schemas.base import CategoryType, SpendingType
from ..auth import get_mcp_user
from ._common import WRITE, check_currency, db_errors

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


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=WRITE)
    def create_account(ctx: Context, name: Name, type: AccountType, currency: str) -> CreatedAccount:
        """
        Create a new account (a bank account, card, cash wallet, savings or investment account).

        Only after the user agreed to it: propose the name, type and currency first. Use it when
        a statement belongs to an account the user doesn't have in the app yet, or for the other
        side of transfers to an own account the user wants tracked. Fails if an active account
        with the same name exists (its ID is in the error).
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
