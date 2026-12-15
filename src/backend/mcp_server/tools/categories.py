import logging
from typing import Any, cast

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import CATEGORIES_COLUMNS as COLS
from ...schemas.base import CategoryType, SpendingType
from ..auth import get_mcp_user
from ._common import READ_ONLY

logger = logging.getLogger(__name__)

TABLE_NAME = "dim_categories_users"


class Category(BaseModel):
    """One of the user's categories, trimmed to what a model needs (no icon/timestamps)."""

    id: int = Field(description="Category ID; use it to filter transactions by category")
    name: str
    type: CategoryType = Field(description="What kind of money flow the category represents")
    spending_type: SpendingType | None = Field(
        description="Budgeting bucket for expenses; null when not set"
    )
    is_active: bool = Field(description="False = retired, but older transactions may still use it")


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def list_categories(ctx: Context) -> list[Category]:
        """
        List all of the user's transaction categories, sorted by name.

        Each category has:
        - type: income, expense, saving, transfer, investment, or exclude
          ("exclude" = left out of analytics, e.g. internal moves).
        - spending_type: for expenses, the budgeting bucket: Core, Necessary, Fun, Future
          (or Income); may be null.
        - is_active: inactive categories are retired but still appear on older transactions,
          so they are included.

        Call this to map category names to IDs before filtering transactions by category,
        or to understand how the user groups their spending.
        """
        user = get_mcp_user(ctx)

        try:
            response = (
                get_db_client(user.access_token)
                .table(TABLE_NAME)
                .select(
                    f"{COLS.ID.value},{COLS.NAME.value},{COLS.TYPE.value},"
                    f"{COLS.SPENDING_TYPE.value},{COLS.IS_ACTIVE.value}"
                )
                .order(COLS.NAME.value)
                .execute()
            )
        except Exception as e:
            logger.error(f"MCP list_categories query failed for user_id: {user.user_id}")
            logger.info(f"Error details: {e}")
            raise ToolError("Could not load categories right now; try again shortly.")

        # postgrest types `data` as generic JSON; with select(...) above each row is a flat dict.
        rows = cast(list[dict[str, Any]], response.data)
        return [
            Category(
                id=row[COLS.ID.value],
                name=row[COLS.NAME.value],
                type=row[COLS.TYPE.value],
                spending_type=row[COLS.SPENDING_TYPE.value],
                # NULL in the DB means active (same default as the REST API's CategoryData)
                is_active=row[COLS.IS_ACTIVE.value] is not False,
            )
            for row in rows
        ]
