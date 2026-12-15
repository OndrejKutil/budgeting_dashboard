"""The `list_recurring` tool: subscriptions, bills and salary the user tracks as recurring."""

from datetime import date
from typing import Annotated, Any, cast

from mcp.server.mcpserver import Context, MCPServer
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.columns import ACCOUNTS_COLUMNS, CATEGORIES_COLUMNS, RECURRING_COLUMNS
from ...helper.exchange_rates import get_rate
from ...routers.recurring import CADENCE_MONTHLY_FACTOR, _compute_summary
from ...schemas.base import RecurringSummary
from ..auth import get_mcp_user
from ._common import DEFAULT_CURRENCY, READ_ONLY, Currency, check_currency, db_errors

RC = RECURRING_COLUMNS


class RecurringItem(BaseModel):
    id: str
    name: str = Field(description="The template's notes, or its category name when it has none")
    amount: float = Field(description="Signed amount per occurrence in the account's currency (negative = money out)")
    currency: str | None
    monthly_equivalent: float = Field(description="Amount normalized to one month, converted into the requested currency")
    cadence: str = Field(description="weekly, biweekly, monthly, quarterly or yearly")
    next_date: date = Field(description="Next due date")
    category: str | None
    account: str | None
    is_active: bool
    auto_post: bool = Field(description="True = the app records each occurrence automatically")
    amount_is_estimate: bool = Field(description="True = amount varies (e.g. utilities); it is an estimate")


class RecurringList(BaseModel):
    summary: RecurringSummary = Field(description="Active items normalized to monthly/annual totals")
    items: list[RecurringItem] = Field(description="Sorted by next due date")


def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def list_recurring(
        ctx: Context,
        include_inactive: Annotated[bool, Field(description="Also list paused/ended items")] = False,
        currency: Currency = DEFAULT_CURRENCY,
    ) -> RecurringList:
        """
        List the user's recurring payments and income (subscriptions, rent, bills, salary):
        amount, cadence, next due date, and what each costs per month, plus monthly and annual
        totals across all active items.

        Use it for "what subscriptions do I have", "what's due this week", or "how much of my
        income is already committed each month".
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)

        with db_errors("load recurring items", user):
            db = get_db_client(user.access_token)
            query = db.table("dim_recurring").select(",".join([
                RC.ID.value, RC.ACCOUNT_ID.value, RC.AMOUNT.value, RC.CADENCE.value,
                RC.NEXT_DATE.value, RC.NOTES.value, RC.IS_ACTIVE.value, RC.AUTO_POST.value,
                RC.AMOUNT_MODE.value,
                f"dim_categories_users({CATEGORIES_COLUMNS.NAME.value})",
            ]))
            if not include_inactive:
                query = query.eq(RC.IS_ACTIVE.value, True)
            templates = cast(list[dict[str, Any]], query.order(RC.NEXT_DATE.value).execute().data or [])

            accounts = cast(list[dict[str, Any]], db.table("dim_accounts").select(
                f"{ACCOUNTS_COLUMNS.ID.value},{ACCOUNTS_COLUMNS.NAME.value},{ACCOUNTS_COLUMNS.CURRENCY.value}"
            ).execute().data or [])

        account_names = {a[ACCOUNTS_COLUMNS.ID.value]: a[ACCOUNTS_COLUMNS.NAME.value] for a in accounts}
        account_currencies = {a[ACCOUNTS_COLUMNS.ID.value]: a[ACCOUNTS_COLUMNS.CURRENCY.value] for a in accounts}

        items: list[RecurringItem] = []
        for t in templates:
            account_id = t[RC.ACCOUNT_ID.value]
            account_currency = account_currencies.get(account_id)
            amount = float(t[RC.AMOUNT.value])
            category = (t.get("dim_categories_users") or {}).get(CATEGORIES_COLUMNS.NAME.value)
            notes = (t.get(RC.NOTES.value) or "").strip()
            monthly = amount * CADENCE_MONTHLY_FACTOR.get(t[RC.CADENCE.value], 1.0)
            items.append(RecurringItem(
                id=str(t[RC.ID.value]),
                name=notes or category or "(unnamed)",
                amount=amount,
                currency=account_currency,
                monthly_equivalent=round(monthly * get_rate(account_currency or currency, currency), 2),
                cadence=t[RC.CADENCE.value],
                next_date=t[RC.NEXT_DATE.value],
                category=category,
                account=account_names.get(account_id),
                is_active=t.get(RC.IS_ACTIVE.value) is not False,
                auto_post=bool(t.get(RC.AUTO_POST.value)),
                amount_is_estimate=t.get(RC.AMOUNT_MODE.value) == "approximate",
            ))

        return RecurringList(
            # Same totals as the app's recurring page (it skips inactive templates itself).
            summary=_compute_summary(templates, account_currencies, currency),
            items=items,
        )
