from datetime import date as Date
from datetime import datetime
from decimal import Decimal
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

# ================================================================================================
#                                   Data Schemas
# ================================================================================================

class TagData(BaseModel):
    """Schema for a transaction tag"""
    tags_id_pk: int = Field(..., description="Tag ID")
    tag_name: str = Field(..., description="Tag name")
    transaction_count: int | None = Field(None, description="Transactions carrying the tag; only GET /tags fills it")


class SharedPart(BaseModel):
    """What one person owes the user for one transaction."""
    person_id: str = Field(..., description="Person ID")
    person_name: str = Field(..., description="Person's name")
    amount: Decimal = Field(..., description="Their part, positive, in the transaction's currency")
    open_amount: Decimal = Field(..., description="What of it isn't paid back yet")

    model_config = ConfigDict(json_encoders={Decimal: float})


class MerchantData(BaseModel):
    """One merchant (GET /merchants/)."""
    name: str = Field(..., description="Merchant name")
    count: int = Field(..., description="Transactions with this merchant")
    aliases: list[str] = Field(default_factory=list, description="Other spellings that mean this merchant")


class NoteSuggestionData(BaseModel):
    """What one distinct old note could become."""
    note: str = Field(..., description="The note as it is")
    merchant: str | None = Field(None, description="Suggested merchant, null when the note is only a description")
    new_note: str | None = Field(None, description="What would stay as the note")
    count: int = Field(..., description="Transactions with exactly this note and no merchant")


class TransactionData(BaseModel):
    """Schema for individual transaction data"""
    id_pk: str | None = Field(None, description="Transaction ID")
    user_id_fk: str | None = Field(None, description="User ID who owns this transaction")
    account_id_fk: str = Field(..., description="Account id associated with the transaction")
    category_id_fk: int = Field(..., description="Transaction category id")
    amount: Decimal = Field(..., description="Transaction amount")
    date: Date = Field(..., description="Transaction date")
    notes: str | None = Field(None, description="Transaction description")
    created_at: datetime | None = Field(None, description="Record creation timestamp")
    savings_fund_id_fk: str | None = Field(None, description="Savings fund ID associated with the transaction")
    tags: list[TagData] | None = Field(None, description="Tags associated with this transaction")
    merchant: str | None = Field(None, description="Who was paid, apart from the note")
    linked_transaction_id_fk: str | None = Field(None, description="On a fund withdrawal: the purchase it paid for")
    linked_purchase: str | None = Field(None, description="On a fund withdrawal: that purchase's merchant, or its note")
    paid_from_fund_id: str | None = Field(None, description="On a purchase: the savings fund a linked withdrawal took the money from")
    counted_amount: Decimal | None = Field(
        None, description="The user's own part: amount without what others owe or paid back. Budgets and analytics use it"
    )
    shared_parts: list[SharedPart] | None = Field(None, description="Who owes the user a part of this transaction")
    is_one_off: bool = Field(False, description="Marked as a one-off: counts in totals, left out of averages, rates and comparisons")

    model_config = ConfigDict(
        # Allow Decimal to be serialized as float in JSON
        json_encoders={Decimal: float},
        # Example for documentation
        json_schema_extra={
            "example": {
                "id_pk": "",
                "user_id_fk": "",
                "account_id_fk": "",
                "category_id_fk": 1,
                "amount": 100.00,
                "date": "2025-01-15",
                "notes": "",
                "created_at": "2025-01-15T10:30:00Z",
                "savings_fund_id_fk": None
            }
        }
    )

class CategoryType(str, Enum):
    """Enum for category types"""
    EXPENSE = "expense"
    INCOME = "income"
    TRANSFER = "transfer"
    SAVING = "saving"
    INVESTMENT = "investment"
    EXCLUDE = "exclude"

    def __str__(self):
        return self.value
    

class SpendingType(str, Enum):
    """Enum for spending types"""
    CORE = "Core"
    NECESSARY = "Necessary"
    FUN = "Fun"
    FUTURE = "Future"
    INCOME = "Income"

    def __str__(self):
        return self.value


class CategoryData(BaseModel):
    """Schema for individual category data"""
    categories_id_pk: int = Field(..., description="Category ID")
    category_name: str = Field(..., description="Category name")
    type: CategoryType = Field(..., description="Category type (expense, income, etc.)")
    is_active: bool | None = Field(True, description="Indicates if the category is active")
    spending_type: SpendingType | None = Field(None, description="Type of spending associated with the category")
    icon: str | None = Field(None, description="Lucide icon name; null = chosen from the name by the frontend")
    created_at: datetime | None = Field(None, description="Record creation timestamp")


class AccountData(BaseModel):
    """Schema for individual account data"""
    accounts_id_pk: str = Field(..., description="Account ID")
    user_id_fk: str | None = Field(None, description="User ID who owns this account")
    account_name: str = Field(..., description="Account name")
    type: str = Field(..., description="Type of the account (e.g., 'checking', 'savings')")
    currency: str | None = Field(..., description="Currency of the account")
    account_is_active: bool | None = Field(True, description="Whether the account is active")
    account_group_id_fk: str | None = Field(None, description="Group this account belongs to, if any")
    current_balance: float | None = Field(0.0, description="Current balance of the account, in its own currency")
    current_balance_base: float | None = Field(
        None,
        description="current_balance converted to the requested base_currency; null when base_currency was not supplied",
    )
    net_flow_mtd: float | None = Field(0.0, description="Net flow of the account since the start of the current month")
    net_flow_mtd_base: float | None = Field(
        None,
        description="net_flow_mtd converted to the requested base_currency; null when base_currency was not supplied",
    )
    history_30d: list[dict] | None = Field(None, description="Daily balance history for the last 30 days")
    created_at: datetime | None = Field(None, description="Record creation timestamp")


class AccountGroupData(BaseModel):
    """Schema for an account group -- a user-defined label tying together several accounts."""
    account_groups_id_pk: str = Field(..., description="Account group ID")
    user_id_fk: str | None = Field(None, description="User ID who owns this group")
    group_name: str = Field(..., description="Group name")
    created_at: datetime | None = Field(None, description="Record creation timestamp")

class UserData(BaseModel):
    """Schema for user registration data"""
    email: str = Field(..., description="User email address")
    password: str = Field(..., min_length=8, description="User password (min 8 characters)")
    full_name: str | None = Field(None, description="User full name")

class CategoryInsight(BaseModel):
    """Schema for category insight data"""
    name: str = Field(..., description="Category name")
    category_id: int | None = Field(None, description="Category id, for linking to its transactions")
    total: float = Field(..., description="Total amount spent")
    share_of_total: float = Field(..., description="Percentage share of total expenses")


class PeriodComparison(BaseModel):
    """Schema for period-over-period comparison data"""
    income_delta: float = Field(..., description="Absolute change in income vs previous period")
    income_delta_pct: float = Field(..., description="Percentage change in income vs previous period")
    expense_delta: float = Field(..., description="Absolute change in expenses vs previous period")
    expense_delta_pct: float = Field(..., description="Percentage change in expenses vs previous period")
    saving_delta_pct: float = Field(..., description="Percentage change in savings vs previous period")
    investment_delta_pct: float = Field(..., description="Percentage change in investments vs previous period")
    profit_delta_pct: float = Field(..., description="Percentage change in profit vs previous period")
    cashflow_delta_pct: float = Field(..., description="Percentage change in cashflow vs previous period")


class SixMonthAverage(BaseModel):
    """Average monthly totals over the (up to) six calendar months before the requested month"""
    months_counted: int = Field(..., description="How many of the six previous months contributed (months before the user's first transaction are skipped)")
    income: float = Field(..., description="Average monthly income (same definition as SummaryData.total_income)")
    expense: float = Field(..., description="Average monthly expenses")
    saving: float = Field(..., description="Average monthly net savings")
    investment: float = Field(..., description="Average monthly investments")
    profit: float = Field(..., description="Average monthly profit (same definition as SummaryData.profit)")
    net_cash_flow: float = Field(..., description="Average monthly net cash flow")


class TotalsWithoutOneOffs(BaseModel):
    """
    A period's totals without the transactions marked as one-offs. Averages, rates and comparisons
    are about these; compare an average with these and not with the full totals.
    """
    income: float
    expense: float
    saving: float
    investment: float
    profit: float
    net_cash_flow: float


class SummaryData(BaseModel):
    """Schema for financial summary data"""
    total_income: float = Field(..., description="Total income amount")
    total_expense: float = Field(..., description="Total expense amount")
    total_saving: float = Field(..., description="Total saving amount")
    total_investment: float = Field(..., description="Total investment amount")
    profit: float = Field(..., description="Profit (income - expenses)")
    net_cash_flow: float = Field(..., description="Net cash flow (income - expenses - savings - investments)")
    
    # New fields
    comparison: PeriodComparison = Field(..., description="Period-over-period comparison metrics")
    savings_rate: float = Field(..., description="Savings rate as percentage of income")
    investment_rate: float = Field(..., description="Investment rate as percentage of income")

    # Overview redesign fields
    expense_categories: list[CategoryInsight] = Field(default_factory=list, description="All expense categories of the period, largest first")
    daily_cumulative_expense: list[float] = Field(
        default_factory=list,
        description="Cumulative expenses by day of the month of start_date; index 0 is day 1. Ends at today for the current month, is empty for a future month. Only filled when the request is exactly one whole calendar month; empty for any other date range",
    )
    average_daily_cumulative_expense: list[float] = Field(
        default_factory=list,
        description="Average cumulative expenses by day of month over the previous six calendar months, one value per day of the requested month. Each month is padded with its final value and the sum divided by the months counted, so the series never decreases. Empty without history or when the request is not exactly one whole calendar month",
    )
    six_month_average: SixMonthAverage | None = Field(None, description="Average monthly totals over the previous six months, one-offs left out; null without history or when the request is not exactly one whole calendar month")
    without_one_offs: TotalsWithoutOneOffs | None = Field(None, description="The totals above without one-offs; null when the period has none")
    

    
    # by_category removed as requested

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "total_income": 5000.00,
                "total_expense": 3500.00,
                "total_saving": 1000.00,
                "total_investment": 500.00,
                "profit": 1500.00,
                "net_cash_flow": 0.00,
                "comparison": {
                    "income_delta": 500.00,
                    "income_delta_pct": 11.1,
                    "expense_delta": -200.00,
                    "expense_delta_pct": -5.4,
                    "saving_delta": 100.00,
                    "investment_delta": 0.00,
                    "profit_delta": 700.00,
                    "cashflow_delta": 0.00
                },
                "savings_rate": 20.0,
                "investment_rate": 10.0,
                "by_category": {
                    "Salary": 5000.00,
                    "Groceries": -800.00,
                    "Utilities": -300.00
                }
            }
        }
    )


class SavingsFundsData(BaseModel):
    savings_funds_id_pk: str = Field(..., description="ID of the savings fund")
    user_id_fk: str = Field(..., description="ID of the user who owns the savings fund")
    fund_name: str = Field(..., description="Name of the savings fund")
    target_amount: int = Field(..., description="Target amount for the savings fund")
    fund_is_active: bool | None = Field(True, description="Whether the fund is active")
    current_amount: float | None = Field(0.0, description="Current amount in the savings fund")
    net_flow_30d: float | None = Field(0.0, description="Net flow of the savings fund in the last 30 days")
    created_at: str | None = Field(..., description="Creation timestamp of the savings fund")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "savings_funds_id_pk": "123aaa",
                "user_id_fk": "456user",
                "fund_name": "Emergency Fund",
                "target_amount": 5000,
                "created_at": "2025-01-15T10:30:00Z"
            }
        }
    )

class RecurringData(BaseModel):
    """Schema for a recurring transaction template"""
    recurring_id_pk: str | None = Field(None, description="Recurring template ID")
    user_id_fk: str | None = Field(None, description="User ID")
    account_id_fk: str = Field(..., description="Account ID")
    category_id_fk: int = Field(..., description="Category ID")
    savings_fund_id_fk: str | None = Field(None, description="Savings fund ID")
    amount: Decimal = Field(..., description="Transaction amount (signed)")
    cadence: str = Field(..., description="Recurrence cadence: weekly|biweekly|monthly|quarterly|yearly")
    next_date: Date = Field(..., description="Next due date")
    notes: str | None = Field(None, description="Notes")
    is_active: bool | None = Field(True, description="Whether template is active")
    auto_post: bool = Field(False, description="Post due occurrences automatically (daily job)")
    amount_mode: Literal["exact", "approximate"] = Field("exact", description="approximate: the amount is an estimate")
    date_mode: Literal["exact", "window", "month"] = Field("exact", description="How precise next_date is")
    date_window_days: int | None = Field(None, description="± days around next_date when date_mode is 'window'")
    match_keyword: str | None = Field(None, description="Text looked for in a transaction's merchant and notes when matching")
    created_at: datetime | None = Field(None, description="Created at")
    updated_at: datetime | None = Field(None, description="Updated at")

    model_config = ConfigDict(json_encoders={Decimal: float})


class RecurringNotification(BaseModel):
    """
    An occurrence the daily job posted automatically (source 'auto') or the backend linked to an
    existing transaction (source 'matched'), not yet dismissed by the user.
    """
    posting_id: str = Field(..., description="fct_recurring_postings ID (used to dismiss)")
    recurring_id: str = Field(..., description="Template that produced the transaction")
    transaction_id: str = Field(..., description="The posted transaction")
    occurrence_date: Date = Field(..., description="Due date the transaction was posted for")
    posted_at: datetime = Field(..., description="When the job posted it")
    transaction: TransactionData = Field(..., description="The posted transaction as it is now (incl. tags)")
    source: Literal["auto", "manual", "matched"] = Field("auto", description="How the occurrence was recorded")
    template_name: str | None = Field(None, description="The template's notes, or its category name")


class RecurringCandidate(BaseModel):
    """A transaction that could be a template's occurrence, with the signals it matched on."""
    transaction: TransactionData = Field(..., description="The candidate transaction")
    score: int = Field(..., description="Number of signals matched (0-4)")
    category_match: bool = Field(..., description="Same category as the template")
    keyword_match: bool = Field(..., description="The template's keyword appears in the merchant or notes")
    amount_match: bool = Field(..., description="Amount within tolerance of the template's")
    account_match: bool = Field(..., description="Same account as the template")


class RecurringSuggestion(BaseModel):
    """An occurrence with more than one plausible transaction (or only weak ones): the user picks."""
    recurring_id: str = Field(..., description="Template")
    template_name: str = Field(..., description="The template's notes, or its category name")
    occurrence_date: Date = Field(..., description="The occurrence (the template's next_date)")
    expected_amount: Decimal = Field(..., description="The template's amount")
    candidates: list[RecurringCandidate] = Field(..., description="Best first")


class RecurringSummary(BaseModel):
    monthly_total: float = Field(..., description="Sum of all active recurring amounts normalized to monthly")
    monthly_income: float = Field(0.0, description="Active incoming templates, normalized to monthly (positive)")
    monthly_expense: float = Field(0.0, description="Active outgoing templates, normalized to monthly (positive)")
    annual_total: float = Field(..., description="Sum of all active recurring amounts normalized to yearly")
    base_currency: str = Field(..., description="Currency used for totals")


class InvestmentContribution(BaseModel):
    """The latest Trading212 portfolio value, folded into the net-worth headline."""
    total_value: float = Field(..., description="Latest synced portfolio value, converted to base currency")
    synced_at: str = Field(..., description="ISO timestamp of the snapshot this value came from")
    is_stale: bool = Field(..., description="True when synced_at is older than ~2x the sync cadence")


class NetWorthTimelineData(BaseModel):
    """Schema for net-worth timeline data point"""
    dates: list[str] = Field(..., description="ISO date strings")
    net_worth: list[float] = Field(..., description="Net worth values in base currency")
    base_currency: str = Field(..., description="Base currency used")
    investments: InvestmentContribution | None = Field(
        None, description="Latest T212 portfolio value, or null when the feature is off/unconnected/never synced"
    )


class TokenData(BaseModel):
    access_token: str = Field(..., description="Access token")
    refresh_token: str = Field(..., description="Refresh token")
    user_id: str = Field(..., description="User ID")

# ================================================================================================
#                                Monthly Analytics Schemas
# ================================================================================================

class DailySpendingData(BaseModel):
    """Schema for daily spending heatmap data"""
    day: str = Field(..., description="Date in YYYY-MM-DD format")
    amount: float = Field(..., description="Total spending amount for the day")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "day": "2025-01-15",
                "amount": 125.50
            }
        }
    )


class CategoryBreakdownData(BaseModel):
    """Schema for category breakdown data"""
    category: str = Field(..., description="Category name")
    total: float = Field(..., description="Total amount for the category")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "category": "Groceries",
                "total": 450.75
            }
        }
    )


class SpendingTypeBreakdownData(BaseModel):
    """Schema for spending type breakdown data"""
    type: str = Field(..., description="Spending type (Core, Fun, or Future)")
    amount: float = Field(..., description="Total amount for the spending type")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "type": "Core",
                "amount": 1250.00
            }
        }
    )



class RunRateForecast(BaseModel):
    """Schema for run-rate and forecast data"""
    average_daily_spend: float = Field(..., description="Average daily spending so far")
    projected_month_end_expenses: float = Field(..., description="Projected total expenses for the month")
    days_elapsed: int = Field(..., description="Number of days elapsed in the month")
    days_remaining: int = Field(..., description="Number of days remaining in the month")


class ForecastCategory(BaseModel):
    """Expected spending of one expense category at the end of the month"""
    category: str = Field(..., description="Category name")
    spent: float = Field(..., description="Spent so far this month")
    expected: float = Field(..., description="Expected total at the end of the month")
    low: float = Field(..., description="Lower edge of the likely range (80 %)")
    high: float = Field(..., description="Upper edge of the likely range (80 %)")
    usual: float = Field(..., description="Average of the last six full months")
    kind: Literal["done", "fixed", "range", "average"] = Field(
        ...,
        description="done: nothing more to come; fixed: a known amount is still to come; "
        "range: an estimate; average: too little history, so the plain average",
    )


class SpendingForecast(BaseModel):
    """
    Expected spending by the end of the month. The daily series are running totals: spent for
    days 1..today, expected/low/high from today to the last day, usual for every day.
    """
    spent: float = Field(..., description="Spent so far this month")
    expected: float = Field(..., description="Expected total at the end of the month")
    low: float = Field(..., description="Lower edge of the likely range (80 %)")
    high: float = Field(..., description="Upper edge of the likely range (80 %)")
    usual: float = Field(..., description="Average of the last six full months")
    daily_spent: list[float]
    daily_expected: list[float]
    daily_low: list[float]
    daily_high: list[float]
    daily_usual: list[float]
    categories: list[ForecastCategory]


class ForecastBacktestDay(BaseModel):
    """Average misses of past months' totals when forecasting on this day of the month"""
    day: int
    miss: float = Field(..., description="Average miss of the forecast")
    average_miss: float = Field(..., description="Average miss of the plain six-month average")
    run_rate_miss: float = Field(..., description="Average miss of spending so far continued in a straight line")
    in_range: float = Field(..., description="Share of months whose real total was inside the likely range")


class ForecastBacktest(BaseModel):
    """How the forecast would have done in past months"""
    months: int = Field(..., description="Number of past months checked")
    days: list[ForecastBacktestDay]


class SpendingForecastData(BaseModel):
    """Spending forecast for the current month, with proof of how good it is"""
    year: int
    month: int
    day: int = Field(..., description="Day of the month the forecast was made on")
    beats_average: bool = Field(..., description="The forecast missed past months by less than the plain average did")
    backtest: ForecastBacktest
    forecast: SpendingForecast | None = Field(None, description="Only present when beats_average is true")


class DaySplit(BaseModel):
    """Schema for weekend vs weekday spending split"""
    average_weekday_spend: float = Field(..., description="Average daily spend on weekdays")
    average_weekend_spend: float = Field(..., description="Average daily spend on weekends")


class CategoryConcentration(BaseModel):
    """Schema for category concentration insights"""
    top_3_share_pct: float = Field(..., description="Percentage share of expenses from top 3 categories")
    top_3_categories: list[CategoryBreakdownData] = Field(..., description="Top 3 categories by spending")


class MonthlyPeriodComparison(BaseModel):
    """Schema for monthly period-over-period comparison"""
    income_delta: float = Field(..., description="Absolute change in income vs previous month")
    income_delta_pct: float = Field(..., description="Percentage change in income vs previous month")
    expenses_delta: float = Field(..., description="Absolute change in expenses vs previous month")
    expenses_delta_pct: float = Field(..., description="Percentage change in expenses vs previous month")
    savings_delta: float = Field(..., description="Absolute change in savings vs previous month")
    savings_delta_pct: float = Field(..., description="Percentage change in savings vs previous month")
    investments_delta: float = Field(..., description="Absolute change in investments vs previous month")
    investments_delta_pct: float = Field(..., description="Percentage change in investments vs previous month")
    profit_delta: float = Field(..., description="Absolute change in profit vs previous month")
    profit_delta_pct: float = Field(..., description="Percentage change in profit vs previous month")
    cashflow_delta: float = Field(..., description="Absolute change in cashflow vs previous month")
    cashflow_delta_pct: float = Field(..., description="Percentage change in cashflow vs previous month")


class MonthlySixMonthAverage(BaseModel):
    """Average monthly totals over the (up to) six calendar months before the requested month"""
    months_counted: int = Field(..., description="How many of the six previous months contributed (months before the user's first transaction are skipped)")
    income: float = Field(..., description="Average monthly income (same definition as MonthlyAnalyticsData.income)")
    expenses: float = Field(..., description="Average monthly expenses")
    savings: float = Field(..., description="Average monthly net savings")
    investments: float = Field(..., description="Average monthly investments")
    profit: float = Field(..., description="Average monthly profit")
    cashflow: float = Field(..., description="Average monthly net cash flow")
    savings_rate: float | None = Field(None, description="Average of the monthly savings rates (percent of income) over the counted months that had income; null when none had income")


class MonthlyAnalyticsData(BaseModel):
    """Schema for monthly analytics data"""
    year: int = Field(..., description="Year of the analysis")
    month: int = Field(..., description="Month of the analysis (1-12)")
    month_name: str = Field(..., description="Name of the month")
    income: float = Field(..., description="Total income for the month")
    expenses: float = Field(..., description="Total expenses for the month (absolute value)")
    savings: float = Field(..., description="Total savings for the month (absolute value)")
    investments: float = Field(..., description="Total investments for the month (absolute value)")
    profit: float = Field(..., description="Calculated profit (income + expenses + investments)")
    cashflow: float = Field(..., description="Calculated cashflow (income + expenses + investments + savings)")
    savings_rate: float = Field(..., description="Savings rate as percentage of income")
    investment_rate: float = Field(..., description="Investment rate as percentage of income")

    # New fields
    run_rate: RunRateForecast = Field(..., description="Run-rate and forecast data")
    day_split: DaySplit = Field(..., description="Weekday vs Weekend spending split")
    category_concentration: CategoryConcentration = Field(..., description="Category concentration insights")
    comparison: MonthlyPeriodComparison = Field(..., description="Comparison with previous month")
    six_month_average: MonthlySixMonthAverage | None = Field(None, description="Average of the six months before this one, one-offs left out; null when the user has no history before this month")
    without_one_offs: TotalsWithoutOneOffs | None = Field(None, description="The totals above without one-offs; null when the month has none")

    daily_spending_heatmap: list[DailySpendingData] = Field(..., description="Daily spending data for heatmap")
    # breakdown: List[CategoryBreakdownData] # REMOVED
    income_breakdown: list[CategoryBreakdownData] = Field(..., description="Income breakdown by category")
    expenses_breakdown: list[CategoryBreakdownData] = Field(..., description="Expenses breakdown by category")
    saving_breakdown: list[CategoryBreakdownData] = Field(default_factory=list, description="Saving breakdown by category")
    investment_breakdown: list[CategoryBreakdownData] = Field(default_factory=list, description="Investment breakdown by category")
    spending_type_breakdown: list[SpendingTypeBreakdownData] = Field(..., description="Breakdown by spending type")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "year": 2025,
                "month": 1,
                "month_name": "January",
                "income": 5000.00,
                "expenses": 2500.00,
                "savings": 1000.00,
                "investments": 500.00,
                "profit": 2000.00,
                "cashflow": 1000.00,
                "daily_spending_heatmap": [
                    {"day": "2025-01-15", "amount": 125.50},
                    {"day": "2025-01-16", "amount": 75.25}
                ],
                "category_breakdown": [
                    {"category": "Salary", "total": 5000.00},
                    {"category": "Groceries", "total": 450.75}
                ],
                "spending_type_breakdown": [
                    {"type": "Core", "amount": 1250.00},
                    {"type": "Fun", "amount": 300.00}
                ]
            }
        }
    )


# ================================================================================================
#                                   Yearly Analytics Schemas
# ================================================================================================


class MonthMetric(BaseModel):
    """Schema for single month metric"""
    month: str = Field(..., description="Month name")
    value: float = Field(..., description="Metric value")

class YearlyHighlights(BaseModel):
    """Schema for yearly highlights"""
    highest_cashflow_month: MonthMetric = Field(..., description="Month with highest cashflow")
    highest_expense_month: MonthMetric = Field(..., description="Month with highest expenses")
    highest_savings_rate_month: MonthMetric = Field(..., description="Month with highest savings rate")
    most_saved_month: MonthMetric = Field(..., description="Month with the most saved, withdrawals taken off")

class TrendDirectionItem(BaseModel):
    """Schema for a single trend direction metric"""
    direction: str = Field(..., description="Trend direction: 'growing', 'stable', or 'declining'")
    avg_monthly_change_pct: float = Field(..., description="Average monthly change as percentage")

class TrendDirectionMetrics(BaseModel):
    """Schema for trend direction metrics replacing volatility"""
    income_trend: TrendDirectionItem = Field(..., description="Income trend direction")
    savings_rate_trend: TrendDirectionItem = Field(..., description="Savings rate trend direction")
    core_expense_trend: TrendDirectionItem = Field(..., description="Core expense trend direction")


class YearlySpendingBalance(BaseModel):
    """Schema for yearly spending balance"""
    core_share_pct: float = Field(..., description="Share of Core expenses (%)")
    necessary_share_pct: float = Field(0.0, description="Share of Necessary expenses (%)")
    fun_share_pct: float = Field(..., description="Share of Fun expenses (%)")
    future_share_pct: float = Field(..., description="Share of Future expenses (%)")

class YearlyChange(BaseModel):
    """One figure against the same part of the year before"""
    previous: float = Field(..., description="The figure in the year before")
    change: float = Field(..., description="This year's figure minus that one")
    change_pct: float | None = Field(None, description="Change in percent; null when the figure before was zero or negative")


class YearlyComparison(BaseModel):
    """
    The year against the same days of the year before, both up to today for the current year.
    One-offs are left out of both, or counted in both, like in the rest of the answer.
    """
    year: int = Field(..., description="The year before")
    until: Date = Field(..., description="Last day compared, in the year before; it starts on January 1")
    income: YearlyChange
    expense: YearlyChange
    saving: YearlyChange
    investment: YearlyChange
    profit: YearlyChange
    net_cash_flow: YearlyChange


class YearlyCategory(BaseModel):
    """What one expense category cost this year and the year before"""
    category_id: int | None = Field(None, description="Category id, for linking to its transactions")
    name: str
    total: float
    previous: float | None = Field(None, description="The same part of the year before; null when the years can't be compared")


class YearlyTag(BaseModel):
    """What was spent under one tag. A transaction with two tags counts under both"""
    tag_id: int
    name: str
    total: float = Field(..., description="Own part of the spending, refunds taken off")
    count: int = Field(..., description="Number of transactions")


class YearlyMerchant(BaseModel):
    """What was spent at one merchant"""
    name: str
    total: float = Field(..., description="Own part of the spending, refunds taken off")
    count: int = Field(..., description="Number of transactions")


class YearlyOneOff(BaseModel):
    """The largest one-off of the year"""
    label: str = Field(..., description="Its note, merchant or category")
    amount: float = Field(..., description="Signed: positive is money in")
    date: Date


class YearlyWorthData(BaseModel):
    """
    What the user owned on each day of a year. Daily closing values; the first day is December 31
    of the year before, or the day of the first transaction when that is later.
    """
    year: int
    currency: str
    dates: list[Date]
    cash: list[float] = Field(..., description="All accounts together, savings funds included")
    investments: list[float | None] = Field(..., description="Trading 212 and typed-in holdings; null before the first known value")
    starts_known: bool = Field(..., description="The first day covers everything, so last minus first is the change over the year")
    has_investments: bool
    largest_one_off: YearlyOneOff | None = None


class YearlyAnalyticsData(BaseModel):
    """Schema for yearly analytics data"""
    year: int = Field(..., description="Year of the analytics")
    total_income: float = Field(..., description="Total income for the year")
    total_expense: float = Field(..., description="Total expenses for the year")
    total_saving: float = Field(..., description="Total savings for the year")
    total_investment: float = Field(..., description="Total investments for the year")
    total_core_expense: float = Field(..., description="Total core expenses of the months analyzed")
    total_necessary_expense: float = Field(0.0, description="Total necessary expenses for the year")
    total_fun_expense: float = Field(..., description="Total fun expenses for the year")
    total_future_expense: float = Field(..., description="Put aside for the future: net savings, investments and expenses of type Future")
    profit: float = Field(..., description="Profit (income - expenses)")
    net_cash_flow: float = Field(..., description="Net cash flow")
    savings_rate: float = Field(..., description="Savings rate as percentage of income")
    investment_rate: float = Field(..., description="Investment rate as percentage of income")
    
    # New fields
    highlights: YearlyHighlights = Field(..., description="Yearly highlights")
    trend_directions: TrendDirectionMetrics = Field(..., description="Trend direction metrics")
    spending_balance: YearlySpendingBalance = Field(..., description="Spending balance summary")
    includes_one_offs: bool = Field(..., description="Whether transactions marked as one-offs count in the figures here")
    one_off_count: int = Field(..., description="How many transactions of the year are marked as one-offs")
    comparison: YearlyComparison | None = Field(None, description="Against the year before; null when that year wasn't recorded from its start")
    categories: list[YearlyCategory] = Field(default_factory=list, description="Expense categories of either year, the largest first")
    tags: list[YearlyTag] = Field(default_factory=list, description="Spending by tag, the largest first")
    top_merchants: list[YearlyMerchant] = Field(default_factory=list, description="The merchants with the most spending, the largest first")
    
    months: list[str] = Field(..., description="Month names")
    monthly_income: list[float] = Field(..., description="Monthly income amounts")
    monthly_expense: list[float] = Field(..., description="Monthly expense amounts")
    monthly_saving: list[float] = Field(..., description="Monthly saving amounts")
    monthly_investment: list[float] = Field(..., description="Monthly investment amounts")
    monthly_core_expense: list[float] = Field(..., description="Monthly core expense amounts")
    monthly_necessary_expense: list[float] = Field(
        default_factory=list, description="Monthly necessary expense amounts"
    )
    monthly_fun_expense: list[float] = Field(..., description="Monthly fun expense amounts")
    monthly_future_expense: list[float] = Field(..., description="Put aside each month, like total_future_expense; 0 in a month that took more out than it put in")
    monthly_savings_rate: list[float] = Field(..., description="Monthly savings rate percentages")
    monthly_investment_rate: list[float] = Field(..., description="Monthly investment rate percentages")
    by_category: dict[str, float] = Field(..., description="Breakdown by category")
    core_categories: dict[str, float] = Field(..., description="Core category breakdown")
    income_by_category: dict[str, float] = Field(..., description="Income breakdown by category")
    expense_by_category: dict[str, float] = Field(..., description="Expense breakdown by category")
    saving_by_category: dict[str, float] = Field(default_factory=dict, description="Saving breakdown by category")
    investment_by_category: dict[str, float] = Field(default_factory=dict, description="Investment breakdown by category")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "year": 2024,
                "total_income": 60000.00,
                "total_expense": 45000.00,
                "total_saving": 10000.00,
                "total_investment": 5000.00,
                "total_core_expense": 30000.00,
                "total_fun_expense": 15000.00,
                "total_future_expense": 5000.00,
                "profit": 15000.00,
                "net_cash_flow": 0.00,
                "savings_rate": 16.67,
                "investment_rate": 8.33,
                "months": ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
                "monthly_income": [5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000],
                "monthly_expense": [3750, 3750, 3750, 3750, 3750, 3750, 3750, 3750, 3750, 3750, 3750, 3750],
                "monthly_saving": [833, 833, 833, 833, 833, 833, 833, 833, 833, 833, 833, 833],
                "monthly_investment": [417, 417, 417, 417, 417, 417, 417, 417, 417, 417, 417, 417],
                "monthly_core_expense": [2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500, 2500],
                "monthly_fun_expense": [1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250, 1250],
                "monthly_future_expense": [417, 417, 417, 417, 417, 417, 417, 417, 417, 417, 417, 417],
                "monthly_savings_rate": [16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67, 16.67],
                "monthly_investment_rate": [8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33, 8.33],
                "by_category": {
                    "Salary": 60000.00,
                    "Rent": -18000.00,
                    "Groceries": -12000.00
                },
                "core_categories": {
                    "Rent": 18000.00,
                    "Groceries": 12000.00
                },
                "income_by_category": {
                    "Salary": 60000.00
                },
                "expense_by_category": {
                    "Rent": 18000.00,
                    "Groceries": 12000.00
                }
            }
        }
    )


class EmergencyFundData(BaseModel):
    """
    Emergency fund analysis. A past year is averaged whole, the current one over the last twelve
    finished months.
    """
    year: int = Field(..., description="Year of the analysis")
    
    # Core Expenses (Existing)
    average_monthly_core_expenses: float = Field(..., description="Average monthly core expenses")
    total_core_expenses: float = Field(..., description="Total core expenses of the months analyzed")
    three_month_core_target: float = Field(..., description="Target amount for 3-month core emergency fund")
    six_month_core_target: float = Field(..., description="Target amount for 6-month core emergency fund")
    core_category_breakdown: dict[str, float] = Field(..., description="Breakdown of core expenses by category")
    
    # Core + Necessary Expenses (New)
    average_monthly_core_necessary: float = Field(..., description="Average monthly core + necessary expenses")
    total_core_necessary: float = Field(..., description="Total core + necessary expenses of the months analyzed")
    three_month_core_necessary_target: float = Field(..., description="Target amount for 3-month core + necessary emergency fund")
    six_month_core_necessary_target: float = Field(..., description="Target amount for 6-month core + necessary emergency fund")
    
    # All Expenses (New - sans Future)
    average_monthly_all_expenses: float = Field(..., description="Average monthly all expenses (excluding future)")
    total_all_expenses: float = Field(..., description="Total all expenses of the months analyzed (excluding future)")
    three_month_all_target: float = Field(..., description="Target amount for 3-month all expenses emergency fund")
    six_month_all_target: float = Field(..., description="Target amount for 6-month all expenses emergency fund")
    
    # Current State
    current_savings_amount: float = Field(..., description="Current total amount in savings funds")
    months_analyzed: int = Field(..., description="Number of months with data")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "year": 2024,
                "average_monthly_core_expenses": 2500.00,
                "total_core_expenses": 30000.00,
                "three_month_fund_target": 7500.00,
                "six_month_fund_target": 15000.00,
                "core_category_breakdown": {
                    "Rent": 18000.00,
                    "Groceries": 8000.00,
                    "Utilities": 4000.00
                },
                "months_analyzed": 12
            }
        }
    )


# ================================================================================================
#                                   Profile Schemas
# ================================================================================================

class IdentityData(BaseModel):
    """Schema for user identity provider data"""
    id: str | None = Field(None, description="Identity ID")
    identity_id: str | None = Field(None, description="Provider identity ID")
    user_id: str | None = Field(None, description="Associated user ID")
    provider: str | None = Field(None, description="Identity provider name")
    identity_data: dict | None = Field(None, description="Provider-specific identity data")
    created_at: datetime | None = Field(None, description="Identity creation timestamp")
    last_sign_in_at: datetime | None = Field(None, description="Last sign in timestamp")
    updated_at: datetime | None = Field(None, description="Identity update timestamp")


class ProfileData(BaseModel):
    """Schema for user profile data"""
    # Core identity
    id: str | None = Field(None, description="User ID")
    aud: str | None = Field(None, description="Audience claim")
    role: str | None = Field(None, description="User role")
    is_anonymous: bool = Field(False, description="Whether user is anonymous")
    
    # Email information
    email: str | None = Field(None, description="User email address")
    email_confirmed_at: datetime | None = Field(None, description="Email confirmation timestamp")
    email_change_sent_at: datetime | None = Field(None, description="Email change request timestamp")
    new_email: str | None = Field(None, description="Pending new email address")
    
    # Phone information
    phone: str | None = Field(None, description="User phone number")
    phone_confirmed_at: datetime | None = Field(None, description="Phone confirmation timestamp")
    new_phone: str | None = Field(None, description="Pending new phone number")
    
    # Authentication timestamps
    created_at: datetime | None = Field(None, description="Account creation timestamp")
    updated_at: datetime | None = Field(None, description="Profile update timestamp")
    last_sign_in_at: datetime | None = Field(None, description="Last sign in timestamp")
    confirmed_at: datetime | None = Field(None, description="Account confirmation timestamp")
    confirmation_sent_at: datetime | None = Field(None, description="Confirmation email sent timestamp")
    recovery_sent_at: datetime | None = Field(None, description="Recovery email sent timestamp")
    invited_at: datetime | None = Field(None, description="Invitation sent timestamp")
    
    # Metadata
    app_metadata: dict | None = Field(None, description="Application-specific metadata")
    user_metadata: dict | None = Field(None, description="User-specific metadata")
    
    # Identity and security
    identities: list[IdentityData] | None = Field(None, description="User identity providers")
    factors: list[dict] | None = Field(None, description="MFA factors")
    action_link: str | None = Field(None, description="Pending action link")

    model_config = ConfigDict(
        json_schema_extra={
            "example": {
                "id": "user123",
                "aud": "authenticated",
                "role": "authenticated",
                "is_anonymous": False,
                "email": "user@example.com",
                "email_confirmed_at": "2025-01-15T10:30:00Z",
                "created_at": "2025-01-15T10:30:00Z",
                "last_sign_in_at": "2025-01-20T14:00:00Z",
                "app_metadata": {},
                "user_metadata": {"full_name": "John Doe"}
            }
        }
    )

# ================================================================================================
#                                      Budget Schemas
# ================================================================================================


class IncomeRowResponse(BaseModel):
    name: str = Field(..., description="Name of the income source")
    amount: Decimal = Field(..., description="Amount allocated for this income source")
    actual_amount: Decimal | None = Field(None, description="Actual amount received for this income source")
    difference_pct: Decimal | None = Field(None, description="Difference between allocated and actual amount")
    category_ids: list[int] | None = Field(None, description="Linked category IDs used for actuals calculation")
    tags: list[int] | None = Field(None, description="Linked tag IDs used for actuals calculation")
    fund_ids: list[str] | None = Field(None, description="Linked savings fund IDs used for actuals calculation")
    include_in_total: bool = Field(True, description="Whether to include this row in the total calculations")

class ExpenseRowResponse(BaseModel):
    name: str = Field(..., description="Name of the expense category")
    amount: Decimal = Field(..., description="Amount allocated for this expense category")
    actual_amount: Decimal | None = Field(None, description="Actual amount spent for this expense category")
    difference_pct: Decimal | None = Field(None, description="Difference between allocated and actual amount")
    category_ids: list[int] | None = Field(None, description="Linked category IDs used for actuals calculation")
    tags: list[int] | None = Field(None, description="Linked tag IDs used for actuals calculation")
    fund_ids: list[str] | None = Field(None, description="Linked savings fund IDs used for actuals calculation")
    include_in_total: bool = Field(True, description="Whether to include this row in the total calculations")

class SavingsRowResponse(BaseModel):
    name: str = Field(..., description="Name of the savings goal")
    amount: Decimal = Field(..., description="Amount allocated for this savings goal")
    actual_amount: Decimal | None = Field(None, description="Actual amount saved for this savings goal")
    difference_pct: Decimal | None = Field(None, description="Difference between allocated and actual amount")
    category_ids: list[int] | None = Field(None, description="Linked category IDs used for actuals calculation")
    tags: list[int] | None = Field(None, description="Linked tag IDs used for actuals calculation")
    fund_ids: list[str] | None = Field(None, description="Linked savings fund IDs used for actuals calculation")
    include_in_total: bool = Field(True, description="Whether to include this row in the total calculations")

class InvestmentRowResponse(BaseModel):
    name: str = Field(..., description="Name of the investment")
    amount: Decimal = Field(..., description="Amount allocated for this investment")
    actual_amount: Decimal | None = Field(None, description="Actual amount invested")
    difference_pct: Decimal | None = Field(None, description="Difference between allocated and actual amount")
    category_ids: list[int] | None = Field(None, description="Linked category IDs used for actuals calculation")
    tags: list[int] | None = Field(None, description="Linked tag IDs used for actuals calculation")
    fund_ids: list[str] | None = Field(None, description="Linked savings fund IDs used for actuals calculation")
    include_in_total: bool = Field(True, description="Whether to include this row in the total calculations")

class BudgetSummaryResponse(BaseModel):
    total_income: Decimal = Field(..., description="Total budgeted income")
    total_expense: Decimal = Field(..., description="Total budgeted expenses")
    total_savings: Decimal = Field(..., description="Total budgeted savings")
    total_investments: Decimal = Field(..., description="Total budgeted investments")
    remaining_budget: Decimal = Field(..., description="Remaining budget after expenses, savings, and investments")
    # Actuals for the WHOLE month, by category type (transfer/exclude left out), whether or not a
    # plan row covers them. None when the view was computed without the month's transactions.
    actual_income: Decimal | None = Field(None, description="Income actually received this month")
    actual_expense: Decimal | None = Field(None, description="Expenses actually spent this month")
    actual_savings: Decimal | None = Field(None, description="Amount actually saved this month")
    actual_investments: Decimal | None = Field(None, description="Amount actually invested this month")
    actual_from_funds: Decimal | None = Field(
        None, description="Withdrawn from savings funds this month; not part of actual_income"
    )
    actual_remaining: Decimal | None = Field(
        None, description="Actual income plus fund withdrawals, minus expenses, savings and investments"
    )


class FixedRowResponse(BaseModel):
    """
    One occurrence of a recurring template in the budget's month ("Fixed (from Recurring)").
    Planned from the template, actual from the transaction linked to the occurrence.
    """
    recurring_id: str = Field(..., description="Template")
    name: str = Field(..., description="The template's notes, or its category name")
    group: str = Field(..., description="Budget group: income, expense, saving or investment")
    occurrence_date: Date = Field(..., description="The occurrence's date")
    planned_amount: Decimal = Field(..., description="The template's amount in base currency (positive)")
    actual_amount: Decimal | None = Field(None, description="The linked transaction's amount (positive), if linked")
    status: Literal["done", "due", "upcoming"] = Field(..., description="Linked, past its date/window, or still ahead")
    approximate: bool = Field(False, description="The planned amount is an estimate")
    usual_amount: Decimal | None = Field(
        None, description="The template's amount, only when a one-off amount replaces it in planned_amount"
    )


class UnplannedRowResponse(BaseModel):
    """Real activity in a category that no plan row covers ("Not in plan")."""
    category_id: int = Field(..., description="Category the uncovered transactions belong to")
    name: str = Field(..., description="Category name")
    group: str = Field(..., description="Budget group: income, expense, saving or investment")
    actual_amount: Decimal = Field(..., description="Signed like a plan row's actual (spending is positive)")
    transaction_count: int = Field(..., description="Number of uncovered transactions")

# ================================================================================================
#                                   Internal Json Schemas
# ================================================================================================

class BudgetPlanRow(BaseModel):
    """Schema for a single row in the budget plan JSON"""
    group: str = Field(..., description="Group name (income, expense, saving, investment)")
    name: str = Field(..., min_length=1, max_length=255, description="Name of the budget item")
    amount: Decimal = Field(..., ge=0, description="Planned amount")
    include_in_total: bool = Field(True, description="Whether to include this row in the total calculations")
    category_ids: list[int] | None = Field(None, description="Linked category IDs for actuals (replaces category_id)")
    tags: list[int] | None = Field(None, description="Linked tag IDs for actuals filtering")
    fund_ids: list[str] | None = Field(None, description="Linked savings fund IDs for actuals filtering")

    @model_validator(mode='before')
    @classmethod
    def migrate_category_id(cls, data: Any) -> Any:
        if isinstance(data, dict) and 'category_id' in data and 'category_ids' not in data:
            cat_id = data.pop('category_id')
            if cat_id is not None:
                data['category_ids'] = [cat_id]
        return data

class FixedOverride(BaseModel):
    """A one-off amount for one recurring occurrence, in this month's budget only"""
    recurring_id: str = Field(..., description="The recurring payment")
    occurrence_date: Date = Field(..., description="Which of its occurrences")
    amount: Decimal = Field(..., ge=0, description="Planned amount this time (positive)")


class BudgetPlan(BaseModel):
    """Schema for the entire budget plan JSON structure"""
    rows: list[BudgetPlanRow] = Field(..., description="List of budget plan rows")
    fixed_overrides: list[FixedOverride] | None = Field(
        None, description="One-off amounts for recurring payments. Left out of a save, the month keeps the ones it has"
    )


# ================================================================================================
#                                   Dividend Calculator Schemas
# ================================================================================================


class DividendYieldFrequency(str, Enum):
    """Enum for dividend yield frequency"""
    ANNUAL = "annual"
    QUARTERLY = "quarterly"
    MONTHLY = "monthly"

    def __str__(self):
        return self.value


class DividendStockRow(BaseModel):
    """Schema for a single stock row in the dividend portfolio"""
    ticker: str = Field(..., min_length=1, max_length=10, description="Stock ticker symbol")
    weight_pct: Decimal = Field(..., ge=Decimal("0"), le=Decimal("100"), description="Portfolio weight percentage (0-100)")
    dividend_yield: Decimal = Field(..., ge=Decimal("0"), description="Dividend yield percentage")
    yield_frequency: DividendYieldFrequency = Field(DividendYieldFrequency.ANNUAL, description="Dividend frequency: annual or monthly")

    model_config = ConfigDict(
        json_encoders={Decimal: float},
        json_schema_extra={
            "example": {
                "ticker": "AAPL",
                "weight_pct": 25.0,
                "dividend_yield": 0.55,
                "yield_frequency": "annual"
            }
        }
    )


class DividendPortfolio(BaseModel):
    """Schema for the full portfolio stored as JSON"""
    rows: list[DividendStockRow] = Field(..., description="List of stock rows")


class DividendCalculationResult(BaseModel):
    """Computed dividend metrics returned to the frontend"""
    weighted_avg_yield: Decimal = Field(..., description="Weighted average annual yield (%)")
    annual_income: Decimal = Field(..., description="Estimated annual dividend income")
    monthly_income: Decimal = Field(..., description="Estimated monthly dividend income (annual / 12)")
    portfolio_value: Decimal = Field(..., description="Total portfolio value used in calculations")
    rows: list[DividendStockRow] = Field(..., description="Stock rows as saved")

    model_config = ConfigDict(
        json_encoders={Decimal: float}
    )


# ================================================================================================
#                                   Feature Flags
# ================================================================================================

class FeatureFlagData(BaseModel):
    """A single feature and whether it is enabled for the current user"""
    feature_key: str = Field(..., description="Stable identifier the code branches on")
    feature_name: str = Field(..., description="Human-readable feature name")
    feature_description: str | None = Field(None, description="What the feature does")
    is_enabled: bool = Field(..., description="Whether the feature is enabled for this user")


# ================================================================================================
#                                   Screenshot Import
# ================================================================================================

class FieldSource(str, Enum):
    """
    Where a draft field's value came from.

    The review UI shows this per field, and it is what makes the rules-first design legible:
    a field sourced from MODEL that the user corrects is exactly the signal that should become
    a rule, so the next import sources it from RULE instead.
    """
    RULE = "rule"        # matched a deterministic user rule
    MODEL = "model"      # the model guessed it
    DEFAULT = "default"  # filled from user context (e.g. their only account, home currency)
    NONE = "none"        # nothing produced a value; the user must supply it

    def __str__(self):
        return self.value


class DraftTransactionData(BaseModel):
    """
    One proposed transaction extracted from a screenshot.

    Nothing here is final. Amounts and dates should be right nearly always, the category is a
    best guess.
    """
    amount: Decimal | None = Field(None, description="Transaction amount")
    currency: str | None = Field(None, description="Currency code as read from the screenshot")
    date: Date | None = Field(None, description="Transaction date")
    account_id_fk: str | None = Field(None, description="Resolved account ID, if one could be determined")
    category_id_fk: int | None = Field(None, description="Best-guess category ID")
    merchant: str | None = Field(None, description="Merchant name when read, spelled the way the user already writes it")
    notes: str | None = Field(None, description="Only when the user's instructions asked for a label")
    savings_fund_id_fk: str | None = Field(None, description="Savings fund, when the user's instructions asked for one")
    tags: list[int] = Field(default_factory=list, description="IDs of the user's existing tags to attach")
    new_tag_names: list[str] = Field(
        default_factory=list,
        description="Tags the user asked for that don't exist yet; created by the client at import time",
    )
    confidence: float = Field(0.0, ge=0.0, le=1.0, description="Overall confidence in this draft (0-1)")
    field_sources: dict[str, FieldSource] = Field(
        default_factory=dict,
        description="Per-field provenance, keyed by field name"
    )
    warnings: list[str] = Field(
        default_factory=list,
        description="Anything the user should look at before saving this draft"
    )

    model_config = ConfigDict(
        json_encoders={Decimal: float}
    )


class NoTransactionsReason(str, Enum):
    """
    Why a screenshot yielded no drafts, as reported by the vision stage itself.

    Every one of these reaches the backend as the same empty `transactions` array, so nothing
    downstream can tell them apart -- a blurry photo of a screen, a screenshot of something
    that isn't banking at all, and a genuinely empty wallet screen are indistinguishable after
    the fact. The vision model is the only thing that saw the image, so it is asked to say
    which case it was; these are the four answers it may give.

    Carried as a code rather than a sentence because the frontend renders it through i18n --
    see `pages.screenshotImport.reason.*`. Adding a member here means adding that key in every
    language, or the UI falls back to the generic empty state.
    """
    UNREADABLE = "unreadable"
    NOT_A_TRANSACTION_SCREENSHOT = "not_a_transaction_screenshot"
    ONLY_GROUPED_NOTIFICATIONS = "only_grouped_notifications"
    NO_TRANSACTIONS_VISIBLE = "no_transactions_visible"

    def __str__(self):
        return self.value


class ExtractionData(BaseModel):
    """Result of one screenshot extraction, plus how it was produced."""
    drafts: list[DraftTransactionData] = Field(..., description="Proposed transactions for review")
    # Named inference_* rather than model_*: pydantic v2 reserves the `model_` field namespace.
    inference_model: str | None = Field(None, description="Model identifier, if one was called")
    inference_called: bool = Field(False, description="Whether the model ran, or rules covered it")
    rules_hit: int = Field(0, description="Number of fields resolved by deterministic rules")
    raw_text: str | None = Field(None, description="Raw text read off the screenshot, for debugging")
    reason: NoTransactionsReason | None = Field(
        None, description="Why nothing was extracted; null whenever drafts is non-empty"
    )


# ================================================================================================
#                                   Trading212 Integration
# ================================================================================================

class T212SyncStatus(str, Enum):
    """Mirrors the fct_t212_connection_status_check constraint in the migration."""
    OK = "ok"
    AUTH_FAILED = "auth_failed"
    RATE_LIMITED = "rate_limited"
    ERROR = "error"

    def __str__(self):
        return self.value


class T212ConnectionData(BaseModel):
    """GET /trading212/connection. Never includes the key/secret, not even masked."""
    connected: bool = Field(..., description="Whether this user has a stored Trading212 connection")
    last_synced_at: str | None = Field(None, description="ISO timestamp of the last successful sync")
    last_sync_status: T212SyncStatus | None = Field(
        None, description="null (no sync attempted yet) | ok | auth_failed | rate_limited | error"
    )
    account_currency: str | None = Field(None, description="T212 account's primary currency, once known")


class T212PositionData(BaseModel):
    """
    One open position from the latest synced snapshot.

    Two denominations on purpose: the per-share prices stay in the instrument's own quote
    currency (`instrument_currency`), while market_value and unrealised_pnl are converted to
    the caller's base currency (`T212PositionsData.currency`). A EUR-quoted ETF held in a CZK
    account genuinely has a EUR price and a CZK value; collapsing both into one currency label
    is what made this table nonsense before.
    """
    ticker: str = Field(..., description="T212 instrument ticker, raw (VWCEd_EQ) -- the stable key")
    display_ticker: str = Field(..., description="Ticker for display: T212's shortName, else the raw one undecorated (VWCE)")
    instrument_name: str | None = Field(None, description="Instrument name from T212's catalogue; null until resolved")
    quantity: float = Field(..., description="Shares held")
    average_price: float = Field(..., description="Average price paid per share, in instrument_currency")
    current_price: float = Field(..., description="Current market price per share, in instrument_currency")
    market_value: float = Field(..., description="quantity * current_price, converted to the caller's base currency")
    market_value_native: float | None = Field(
        None,
        description="quantity * current_price in instrument_currency itself (pence quotes normalised "
                    "to the major unit), unconverted -- the value as the instrument's own market sees it",
    )
    unrealised_pnl: float = Field(
        ..., description="Unrealised profit/loss on this position, converted to the caller's base currency"
    )
    unrealised_pnl_pct: float | None = Field(
        None,
        description="unrealised_pnl as a percentage of cost basis (market_value - unrealised_pnl), "
                    "0-100 scale. Total return in the base currency, FX included. Null without a "
                    "positive cost basis.",
    )
    instrument_currency: str | None = Field(
        None,
        description="Quote currency of average_price/current_price. Null when it couldn't be resolved "
                    "(never synced since this field was added, or ticker missing from T212's catalogue) -- "
                    "treat those prices as being of unknown currency.",
    )
    weight_pct: float = Field(..., description="This position's share of total portfolio market value, 0-100")
    cost_basis: float | None = Field(
        None, description="What the position cost (T212 walletImpact.totalCost), in the base currency; null before the first sync from /equity/positions"
    )
    fx_impact: float | None = Field(
        None, description="Part of unrealised_pnl caused by the instrument currency moving against the account currency, in the base currency"
    )
    contribution_pct: float | None = Field(
        None, description="unrealised_pnl as a percentage of the whole portfolio's cost basis, 0-100 scale; the positions add up to the total return"
    )


class T212MetricsPoint(BaseModel):
    """One day of the Performance chart."""
    date: str = Field(..., description="Local calendar day (ISO)")
    value: float = Field(..., description="Portfolio value that day, in the display currency at that day's rate")
    twr_index: float = Field(..., description="Time-weighted growth of 100 invested on the span's first day")
    benchmark_index: float | None = Field(None, description="The benchmark rebased to 100 on its first day in the span")


class T212GainSplit(BaseModel):
    """Where the all-time gain (value - net deposits) came from. `other` is what the parts don't explain."""
    price: float
    fx: float | None = Field(None, description="Null until positions are synced from /equity/positions")
    realized: float | None = None
    interest: float
    fees: float
    other: float
    total: float


class T212IncomeMonth(BaseModel):
    month: str = Field(..., description="YYYY-MM")
    interest: float
    fees: float = Field(..., description="Negative: money paid")


class T212BenchmarkOption(BaseModel):
    key: str
    name: str
    symbol: str


class IndexFall(BaseModel):
    """One index in one crash."""
    fall: float = Field(..., description="Fraction lost from the peak to the bottom (0.34 = 34 %)")
    months_to_recover: float | None = Field(None, description="Months from the peak back to it; null = not there yet")


class IndexCrash(BaseModel):
    key: str = Field(..., description="'2008', '2020' or '2022'")
    currency: str = Field(..., description="Currency the falls are in; 2008 is always USD")
    falls: dict[str, IndexFall | None] = Field(..., description="By benchmark key; null = prices don't reach back")


class IndexHistoryData(BaseModel):
    """GET /investments/index-history"""
    currency: str
    months: list[str] = Field(..., description="YYYY-MM without gaps; the last one may still be running")
    levels: dict[str, list[float | None]] = Field(..., description="By benchmark key: month-end level, dividends included")
    crashes: list[IndexCrash]


class T212MetricsData(BaseModel):
    """GET /trading212/metrics. Fractions, not percentages (0.05 = 5 %)."""
    currency: str
    span: str
    start_date: str | None = None
    end_date: str | None = None
    tracking_since: str | None = Field(None, description="First day with a value snapshot")
    years: list[int] = Field(default_factory=list, description="Past calendar years with value history, newest first")
    value: float | None = None
    net_deposits: float | None = Field(None, description="Null until the deposit history is fully read")
    total_gain: float | None = None
    xirr_all_time: float | None = Field(None, description="Money-weighted annual return over all deposits")
    twr: float | None = Field(None, description="Time-weighted return over the span")
    twr_annualized: float | None = Field(None, description="Only for spans of a year or longer")
    span_days: int = 0
    period_gain: float | None = Field(None, description="Value change over the span minus deposits in it")
    max_drawdown: float | None = None
    volatility: float | None = None
    sharpe: float | None = None
    risk_free_rate: float
    risk_samples: int = Field(0, description="Weekday returns behind volatility and Sharpe")
    risk_reliable: bool = Field(False, description="Enough samples to take volatility and Sharpe at face value")
    benchmark_key: str | None = None
    benchmark_return: float | None = None
    benchmarks: list[T212BenchmarkOption] = Field(default_factory=list)
    gain_split: T212GainSplit | None = None
    income: list[T212IncomeMonth] = Field(default_factory=list)
    interest_total: float = 0.0
    fees_total: float = 0.0
    series: list[T212MetricsPoint] = Field(default_factory=list)


# ================================================================================================
#                                   Statement Import (CSV / XLSX)
# ================================================================================================

class StatementMapping(BaseModel):
    """
    Which columns of a bank export mean what. A bank preset is one of these, and the mapping
    screen produces the same shape, so a file is always read through exactly one mapping.

    The amount comes either from one signed `amount_column` or from separate `debit_column`
    (money out) / `credit_column` (money in) columns. `date_format` is a strptime pattern; null
    means "try the common formats" (what the mapping screen sends).
    """
    date_column: str = Field(..., min_length=1, description="Header of the transaction-date column")
    date_format: str | None = Field(None, description="strptime format, e.g. %d.%m.%Y; null = auto-detect")
    amount_column: str | None = Field(None, description="Header of a signed amount column (money out negative)")
    debit_column: str | None = Field(None, description="Header of a money-out column (used when amount_column is null)")
    credit_column: str | None = Field(None, description="Header of a money-in column (used when amount_column is null)")
    decimal_separator: Literal[",", "."] = Field(",", description="Decimal separator of the amount columns")
    currency_column: str | None = Field(None, description="Header of the account-currency column, if any")
    merchant_columns: list[str] = Field(default_factory=list, description="Merchant text, in priority order; first non-empty wins")
    message_columns: list[str] = Field(default_factory=list, description="Payment message columns, appended to the note")
    own_account_column: str | None = Field(None, description="Header of the user's own account number, for the mixed-accounts check")

    @model_validator(mode="after")
    def _needs_an_amount(self) -> "StatementMapping":
        if not self.amount_column and not (self.debit_column or self.credit_column):
            raise ValueError("A mapping needs amount_column, or debit_column / credit_column")
        return self

    def columns(self) -> list[str]:
        """Every header this mapping reads."""
        cols = [self.date_column, self.amount_column, self.debit_column, self.credit_column,
                self.currency_column, self.own_account_column, *self.merchant_columns, *self.message_columns]
        return [c for c in cols if c]


# ================================================================================================
#                                   Investments: tax
# ================================================================================================

PurchasesKnown = Literal["none", "incomplete", "complete"]


class TaxLotData(BaseModel):
    """What is left of one purchase, oldest first within a holding."""
    bought_on: Date = Field(..., description="Day of the purchase order")
    tax_free_from: Date = Field(..., description="First day it can be sold tax-free whatever the amount")
    tax_free: bool = Field(..., description="That day has come")
    quantity: float = Field(..., description="Pieces left")
    unit_cost: float = Field(..., description="Price paid per piece in CZK, at the rate of the purchase day")


class TaxHoldingData(BaseModel):
    key: str = Field(..., description='"t212:<ticker>" or "manual:<holding id>"')
    ticker: str = Field(..., description="Short code to show; the name when there is none")
    name: str
    price: float = Field(..., description="Price of one piece now, in CZK")
    value: float = Field(..., description="Value now, in CZK")
    purchases: PurchasesKnown = Field(..., description="Whether the known purchases add up to what is owned")
    lots: list[TaxLotData] = Field(default_factory=list)


class TaxFreeSoonData(BaseModel):
    date: Date
    ticker: str
    quantity: float
    value: float = Field(..., description="Value now, in CZK")


class TaxT212Data(BaseModel):
    available: bool = Field(..., description="The Trading 212 integration is on for this user")
    connected: bool
    orders_error: Literal["no_permission"] | None = Field(None, description="The key may not read past orders")
    reading: bool = Field(..., description="Part of the order history is still to be read by the next syncs")


class TaxOverviewData(BaseModel):
    """GET /investments/tax/overview. All money is in CZK."""
    year: int = Field(..., description="Year a sale made today belongs to (by its settlement day)")
    limit: float = Field(..., description="Sales up to this amount a year are not taxed")
    tax_rate: float
    sold: float = Field(..., description="Received for everything sold this year")
    gain: float = Field(..., description="Gain on this year's sales of pieces held up to three years")
    taxed_gain: float = Field(..., description="The part of gain that is taxed already: all of it over the limit, else 0")
    purchases: PurchasesKnown
    next_tax_free: list[TaxFreeSoonData] = Field(default_factory=list)
    holdings: list[TaxHoldingData] = Field(default_factory=list, description="Largest first")
    t212: TaxT212Data


class TaxUploadData(BaseModel):
    """POST /investments/tax/orders/upload"""
    found: int = Field(..., description="Orders in the files")
    added: int = Field(..., description="Orders that weren't known yet")



class StatementPresetData(BaseModel):
    """A recognised export format."""
    key: str = Field(..., description="Stable preset key, e.g. 'raiffeisenbank'")
    name: str = Field(..., description="Display name, e.g. 'Raiffeisenbank' (also the suggested account name)")


class StatementDraftRow(BaseModel):
    """One parsed statement row, ready for review. Nothing is saved yet."""
    row_number: int = Field(..., description="1-based line/row number in the file, for error messages")
    date: Date | None = Field(None, description="Transaction date; null when the row failed to parse")
    amount: Decimal | None = Field(None, description="Signed amount in the account currency (money out negative)")
    merchant: str = Field("", description="What the row is grouped by on the review screen")
    merchant_key: str = Field("", description="normalize_merchant(merchant); the frontend groups by this plus the sign")
    merchant_to_save: str | None = Field(
        None, description="Proposed merchant to store; null when the row names no merchant (own transfer, message only)"
    )
    notes: str = Field("", description="Proposed note to store on the transaction")
    category_id_fk: int | None = Field(None, description="Suggested category, if any")
    category_source: FieldSource = Field(FieldSource.NONE, description="rule (user history), model, or none")
    duplicate: bool = Field(False, description="Already in the ledger (same account, date and amount); skipped by default")
    own_transfer: bool = Field(
        False, description="Money moved to/from the account holder themselves (counterparty = holder's name); never sent to the model"
    )
    warning: str | None = Field(None, description="Something to look at before importing (e.g. a non-zero fee)")
    error: str | None = Field(None, description="Why the row could not be read; such rows are left out")

    model_config = ConfigDict(json_encoders={Decimal: float})


class StatementPreviewData(BaseModel):
    """Result of POST /statement-import/preview."""
    needs_mapping: bool = Field(False, description="True when the columns could not be recognised; only the mapping fields below are filled")
    headers: list[str] = Field(default_factory=list, description="Header row of the file")
    sample_rows: list[list[str]] = Field(default_factory=list, description="First rows of the file as text (only when needs_mapping)")
    mapping: StatementMapping | None = Field(None, description="The mapping used, or the best guess when needs_mapping")
    preset: StatementPresetData | None = Field(None, description="Recognised bank, or null")
    rows: list[StatementDraftRow] = Field(default_factory=list, description="Draft rows, in file order")
    date_from: Date | None = Field(None, description="Earliest date among the readable rows")
    date_to: Date | None = Field(None, description="Latest date among the readable rows")
    currency: str | None = Field(None, description="Currency of the file (from its currency column), or the account's")
    suggestions_available: bool = Field(False, description="False when the suggestion call failed")
    ai_skipped: bool = Field(False, description="True when the user opted out of AI suggestions (use_ai=false); only history was used")


class ImportBatchData(BaseModel):
    """One past import (a row of fct_import_batches): a bank file, a screenshot or an AI app."""
    import_batch_id_pk: str = Field(..., description="Batch ID")
    account_id_fk: str | None = Field(None, description="Account imported into; null when the import spans accounts")
    source: Literal["file", "screenshot", "ai"] = Field("file", description="How the transactions were imported")
    source_name: str | None = Field(None, description="For source 'ai': the app that imported them, e.g. Claude")
    file_name: str | None = Field(None, description="Original file name")
    preset: str | None = Field(None, description="Preset key used, or null for a custom mapping")
    mapping_json: dict[str, Any] | None = Field(None, description="The StatementMapping used")
    row_count: int = Field(..., description="Number of statement rows imported (the balance adjustment not included)")
    date_from: Date | None = Field(None, description="Earliest imported date")
    date_to: Date | None = Field(None, description="Latest imported date")
    created_at: datetime | None = Field(None, description="When the import happened")


class StatementCommitData(BaseModel):
    """Result of POST /statement-import/commit."""
    batch: ImportBatchData = Field(..., description="The new batch")
    rows_written: int = Field(..., description="Statement rows inserted")
    balance_adjustment: Decimal | None = Field(None, description="Amount of the 'Starting balance' transaction added, if any")
    fund_adjustments: dict[str, Decimal] = Field(
        default_factory=dict, description="Savings fund ID -> opening amount added to that fund (only non-zero ones)"
    )

    model_config = ConfigDict(json_encoders={Decimal: float})
