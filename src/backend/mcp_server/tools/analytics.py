"""
Analytics tools. Each one reuses the calculation behind the matching app page, so Claude
sees the same numbers the user sees: month/year overviews, the monthly budget, net worth.
"""

from datetime import date, timedelta
from typing import Annotated

from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from pydantic import BaseModel, Field

from ...data.database import get_db_client
from ...helper.calculations import net_worth_calc
from ...helper.calculations.budgets_calc import get_month_budget_view
from ...helper.calculations.monthly_page_calc import _monthly_analytics
from ...helper.calculations.yearly_page_calc import _yearly_analytics
from ...helper.trading212_networth import get_t212_net_worth_contribution
from ...schemas.base import (
    BudgetSummaryResponse,
    FixedRowResponse,
    InvestmentContribution,
    MonthlyAnalyticsData,
    UnplannedRowResponse,
    YearlyAnalyticsData,
)
from ...schemas.responses import (
    ExpenseRowResponse,
    IncomeRowResponse,
    InvestmentRowResponse,
    SavingsRowResponse,
)
from ..auth import get_mcp_user
from ._common import DEFAULT_CURRENCY, READ_ONLY, Currency, check_currency, db_errors

Year = Annotated[int | None, Field(ge=2000, le=2100, description="Year, e.g. 2026; defaults to the current year")]
Month = Annotated[int | None, Field(ge=1, le=12, description="Month 1-12; defaults to the current month")]


def _year_month(year: int | None, month: int | None) -> tuple[int, int]:
    today = date.today()
    return year or today.year, month or today.month


# ================================================================================================
#                                           Models
# ================================================================================================

class MonthBudget(BaseModel):
    """The month's budget plan next to what actually happened."""

    year: int
    month: int
    currency: str
    has_plan: bool = Field(description="False = the user made no budget for this month; only actuals are shown")
    summary: BudgetSummaryResponse = Field(description="Planned vs actual totals for the whole month")
    income_rows: list[IncomeRowResponse]
    expense_rows: list[ExpenseRowResponse]
    savings_rows: list[SavingsRowResponse]
    investment_rows: list[InvestmentRowResponse]
    unplanned_rows: list[UnplannedRowResponse] = Field(
        description="Categories with activity this month that no plan row covers"
    )
    fixed_rows: list[FixedRowResponse] = Field(description="Recurring payments due this month")


class NetWorthPoint(BaseModel):
    month: str = Field(description="YYYY-MM")
    net_worth: float = Field(description="Net worth on the last day of that month (or end_date)")


class NetWorthOverview(BaseModel):
    currency: str
    start_date: date
    end_date: date
    start_value: float = Field(description="Net worth on start_date")
    end_value: float = Field(description="Net worth on end_date")
    change: float = Field(description="end_value - start_value")
    change_pct: float | None = Field(description="Change relative to start_value, in percent")
    monthly: list[NetWorthPoint] = Field(description="Month-end values across the window")
    investments: InvestmentContribution | None = Field(
        description="Latest Trading212 portfolio value, NOT included in the figures above; "
                    "null when the user has no Trading212 connection"
    )


# ================================================================================================
#                                           Tools
# ================================================================================================

def register(mcp: MCPServer) -> None:

    @mcp.tool(annotations=READ_ONLY)
    def get_month_overview(
        ctx: Context,
        year: Year = None,
        month: Month = None,
        currency: Currency = DEFAULT_CURRENCY,
    ) -> MonthlyAnalyticsData:
        """
        The app's monthly analytics for one month: income, expenses, savings, investments,
        profit, cash flow, savings rate, breakdowns by category and spending type (Core,
        Necessary, Fun, Future), daily spending, a month-end forecast, and comparisons with the
        previous month and the 6-month average. The month's totals include transactions marked as
        one-offs; the rates, comparisons and averages leave them out (without_one_offs has the
        totals they are based on).

        expenses/savings/investments are positive magnitudes here. Transfers between the
        user's own accounts are left out. Use it for "how did I do in March" questions.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        year, month = _year_month(year, month)

        with db_errors("load the month overview", user):
            return _monthly_analytics(user.access_token, year, month, currency)

    @mcp.tool(annotations=READ_ONLY)
    def get_year_overview(
        ctx: Context,
        year: Year = None,
        currency: Currency = DEFAULT_CURRENCY,
        include_one_offs: Annotated[
            bool, Field(description="Count transactions marked as one-offs too; false shows how the year normally went")
        ] = False,
    ) -> YearlyAnalyticsData:
        """
        The app's yearly analytics: yearly totals, how they and every expense category compare with
        the same days of the year before, spending by tag (trips) and top merchants, month-by-month
        series (income, expenses, savings, investments, savings rate) and highlights (best/worst
        months). Use it for whole-year questions, "what changed since last year" and trends.

        Transactions the user marked as one-offs are left out unless include_one_offs is true;
        one_off_count says how many there are. Say so when you quote a total without them.

        Monthly series are lists aligned with `months` (January first).
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        year = year or date.today().year

        with db_errors("load the year overview", user):
            return _yearly_analytics(user.access_token, year, currency, include_one_offs)

    @mcp.tool(annotations=READ_ONLY)
    def get_budget(
        ctx: Context,
        year: Year = None,
        month: Month = None,
        currency: Currency = DEFAULT_CURRENCY,
    ) -> MonthBudget:
        """
        The user's budget for a month: each planned row (income, expense, savings,
        investment) with its planned and actual amount, plus categories that had activity
        but no plan ("unplanned"), and recurring payments due that month.

        Use it for "am I on budget", "where did I overspend" questions.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        year, month = _year_month(year, month)

        with db_errors("load the budget", user):
            view = get_month_budget_view(month, year, user.access_token, currency)

        return MonthBudget(
            year=year,
            month=month,
            currency=currency,
            has_plan=bool(view.income_rows or view.expense_rows or view.savings_rows or view.investment_rows),
            summary=view.summary,
            income_rows=view.income_rows,
            expense_rows=view.expense_rows,
            savings_rows=view.savings_rows,
            investment_rows=view.investment_rows,
            unplanned_rows=view.unplanned_rows,
            fixed_rows=view.fixed_rows,
        )

    @mcp.tool(annotations=READ_ONLY)
    def get_net_worth(
        ctx: Context,
        start_date: Annotated[
            date | None, Field(description="Start of the window; defaults to 12 months before end_date")
        ] = None,
        end_date: Annotated[date | None, Field(description="End of the window; defaults to today")] = None,
        currency: Currency = DEFAULT_CURRENCY,
    ) -> NetWorthOverview:
        """
        The user's net worth over time: the sum of all account balances, converted into one
        currency, with month-end values across the window and the change over it.

        Investments synced from Trading212 are reported separately in `investments` and are
        not part of the net-worth figures.
        """
        user = get_mcp_user(ctx)
        currency = check_currency(currency)
        end = end_date or date.today()
        start = start_date or end - timedelta(days=365)
        if start > end:
            raise ToolError("start_date must be on or before end_date.")

        with db_errors("load net worth", user):
            db = get_db_client(user.access_token)
            timeline = net_worth_calc.calculate_net_worth_timeline(
                db_client=db, end_date=end, start_date=start, base_currency=currency,
            )
            investments = get_t212_net_worth_contribution(db, user.access_token, currency)

        dates: list[str] = timeline["dates"]
        values: list[float] = timeline["net_worth"]

        # One point per month: the last day of each month present in the daily series.
        month_end: dict[str, float] = {}
        for day, value in zip(dates, values, strict=True):
            month_end[day[:7]] = value
        start_value = values[0] if values else 0.0
        end_value = values[-1] if values else 0.0

        return NetWorthOverview(
            currency=currency,
            start_date=start,
            end_date=end,
            start_value=round(start_value, 2),
            end_value=round(end_value, 2),
            change=round(end_value - start_value, 2),
            change_pct=round((end_value - start_value) / abs(start_value) * 100, 1) if start_value else None,
            monthly=[NetWorthPoint(month=m, net_worth=round(v, 2)) for m, v in month_end.items()],
            investments=investments,
        )
