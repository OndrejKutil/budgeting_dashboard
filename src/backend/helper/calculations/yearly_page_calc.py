
# imports
import calendar
import logging
from datetime import date, timedelta
from typing import cast

import polars as pl
from pydantic import BaseModel, Field

from ...data.database import get_db_client

# schemas
from ...schemas.base import (
    EmergencyFundData,
    MonthMetric,
    TrendDirectionItem,
    TrendDirectionMetrics,
    YearlyAnalyticsData,
    YearlyHighlights,
    YearlySpendingBalance,
)
from ..columns import COUNTED_AMOUNT_AS_AMOUNT, FUND_WITHDRAWAL_CATEGORY, TRANSACTIONS_COLUMNS
from ..transaction_filters import fetch_all_pages
from .summary_calc import _fetch_summary_transactions, net_amount, regular_rows
from .yearly_comparison_calc import (
    compare_categories,
    compare_totals,
    comparison_window,
    tag_and_merchant_totals,
)

# Create logger for this module
logger = logging.getLogger(__name__)


# ================================================================================================
#                                   Internal Data Classes
# ================================================================================================

class YearlyTotals(BaseModel):
    """Internal data class for storing calculated yearly totals"""
    income: float = Field(default=0.0)
    expense: float = Field(default=0.0)
    saving: float = Field(default=0.0)
    investment: float = Field(default=0.0)
    core_expense: float = Field(default=0.0)
    necessary_expense: float = Field(default=0.0)
    fun_expense: float = Field(default=0.0)
    future_expense: float = Field(default=0.0)
    profit: float = Field(default=0.0)
    net_cash_flow: float = Field(default=0.0)
    savings_rate: float = Field(default=0.0)
    investment_rate: float = Field(default=0.0)
    
class MonthlyDataPoint(BaseModel):
    """Internal data class for monthly aggregated data"""
    income: float = Field(default=0.0)
    income_wo_savings_funds: float = Field(default=0.0)
    expense: float = Field(default=0.0)
    saving: float = Field(default=0.0)
    savings_w_withdrawals: float = Field(default=0.0)
    investment: float = Field(default=0.0)
    core_expense: float = Field(default=0.0)
    necessary_expense: float = Field(default=0.0)
    fun_expense: float = Field(default=0.0)
    future_expense: float = Field(default=0.0)
    
class CategoryBreakdowns(BaseModel):
    """Internal data class for category breakdowns"""
    by_category: dict[str, float] = Field(default_factory=dict)
    core_categories: dict[str, float] = Field(default_factory=dict)
    income_by_category: dict[str, float] = Field(default_factory=dict)
    expense_by_category: dict[str, float] = Field(default_factory=dict)
    saving_by_category: dict[str, float] = Field(default_factory=dict)
    investment_by_category: dict[str, float] = Field(default_factory=dict)


# ================================================================================================
#                                   Helper Functions
# ================================================================================================

def _get_year_date_range(year: int) -> tuple[date, date]:
    """Get the start and end dates for a specific year."""
    start_date = date(year, 1, 1)
    end_date = date(year, 12, 31)
    return start_date, end_date


# Read by tag_and_merchant_totals from the plain rows; the dataframes don't need them.
_TAGS_EMBED = "fct_transaction_tags"
_YEARLY_EXTRA_FIELDS = (TRANSACTIONS_COLUMNS.MERCHANT.value, f"{_TAGS_EMBED}(dim_tags(tags_id_pk,tag_name))")


def _fetch_yearly_transactions(access_token: str, start_date: date, end_date: date) -> list[dict]:
    """Every transaction of a date range, paged: a busy year passes PostgREST's 1000-row cap."""
    return _fetch_summary_transactions(access_token, start_date, end_date, _YEARLY_EXTRA_FIELDS)


def _prepare_transactions_dataframe(transactions: list[dict]) -> pl.DataFrame:
    """Convert raw transaction data to a prepared polars DataFrame."""
    if not transactions:
        return pl.DataFrame({
            'amount': pl.Series(dtype=pl.Float64),
            'date': pl.Series(dtype=pl.Utf8),
            'category_type': pl.Series(dtype=pl.Utf8),
            'category_name': pl.Series(dtype=pl.Utf8),
            'spending_type': pl.Series(dtype=pl.Utf8),
            'savings_funds': pl.Series(dtype=pl.Utf8),
            'date_parsed': pl.Series(dtype=pl.Date),
            'month_name': pl.Series(dtype=pl.Utf8),
            'net_amount': pl.Series(dtype=pl.Float64),
            'currency': pl.Series(dtype=pl.Utf8),
        })

    df = pl.from_dicts(transactions)
    
    struct_col = None
    if 'dim_categories_users' in df.columns:
        struct_col = 'dim_categories_users'
    elif 'dim_categories' in df.columns:
        struct_col = 'dim_categories'
    elif 'categories' in df.columns:
        struct_col = 'categories'
        
    if struct_col:
        existing_cols = set(df.columns)
        struct_dtype = df.schema[struct_col]
        field_names = []
        if hasattr(struct_dtype, 'fields'):
             field_names = [f.name for f in struct_dtype.fields]
        elif hasattr(struct_dtype, 'to_schema'):
             field_names = list(struct_dtype.to_schema().keys())
             
        if field_names:
            new_names = [f"{struct_col}_{x}" if x in existing_cols else x for x in field_names]
            df = df.with_columns(
                pl.col(struct_col).struct.rename_fields(new_names)
            )
        df = df.unnest(struct_col)

    if 'dim_accounts' in df.columns:
        df = df.with_columns(
            pl.col('dim_accounts').struct.field('currency').alias('currency')
        ).drop('dim_accounts')

    def safe_with_column(df, name, default, dtype):
        if name not in df.columns:
            return df.with_columns(pl.lit(default).cast(dtype).alias(name))
        return df

    df = safe_with_column(df, 'amount', 0.0, pl.Float64)
    df = safe_with_column(df, 'date', None, pl.Utf8)
    df = safe_with_column(df, 'type', '', pl.Utf8)
    df = safe_with_column(df, 'category_name', 'Unknown Category', pl.Utf8)
    df = safe_with_column(df, 'spending_type', '', pl.Utf8)
    df = safe_with_column(df, 'currency', None, pl.Utf8)
    
    rename_map = {}
    if 'type' in df.columns and 'category_type' not in df.columns:
        rename_map['type'] = 'category_type'
    if 'savings_fund_id_fk' in df.columns:
        rename_map['savings_fund_id_fk'] = 'savings_funds'
    elif 'savings_fund_id' in df.columns:
        rename_map['savings_fund_id'] = 'savings_funds'
    
    df = df.rename(rename_map)
    df = safe_with_column(df, 'savings_funds', None, pl.Utf8)
    
    df = df.with_columns([
        pl.col('category_type').fill_null(''),
        pl.col('category_name').fill_null('Unknown Category'),
        pl.col('spending_type').fill_null(''),
        pl.col('amount').cast(pl.Float64).fill_null(0.0)
    ])
    
    df = df.with_columns([
        pl.col('date').str.to_date().alias('date_parsed'),
        net_amount().alias('net_amount')
    ])
    
    df = df.with_columns([
        pl.col('date_parsed').dt.strftime('%b').alias('month_name')
    ])

    return cast(pl.DataFrame, df)


def _apply_currency_conversion(df: pl.DataFrame, base_currency: str) -> pl.DataFrame:
    """Multiply amount and net_amount by exchange rates so all values are in base_currency."""
    if df.is_empty() or 'currency' not in df.columns:
        return df
    from ..exchange_rates import get_rate
    currencies = df['currency'].fill_null(base_currency).to_list()
    rates = pl.Series('_rate', [get_rate(c, base_currency) for c in currencies], dtype=pl.Float64)
    return df.with_columns([
        (pl.col('amount') * rates).alias('amount'),
        (pl.col('net_amount') * rates).alias('net_amount'),
    ])


def _initialize_monthly_data() -> dict[str, MonthlyDataPoint]:
    """Initialize the monthly data structure for all 12 months."""
    monthly_data = {}
    for month in range(1, 13):
        month_name = calendar.month_abbr[month]
        monthly_data[month_name] = MonthlyDataPoint()
    return monthly_data


def _calculate_monthly_aggregations(df: pl.DataFrame, monthly_data: dict[str, MonthlyDataPoint]) -> dict[str, MonthlyDataPoint]:
    """Calculate monthly aggregations from the transactions DataFrame."""
    if df.is_empty():
        return monthly_data

    # Group by month and category type
    monthly_groups = (
        df.group_by(['month_name', 'category_type'])
          .agg([
              pl.col('amount').sum().alias('amount'),
              pl.col('net_amount').sum().alias('net_amount')
          ])
    )
    
    # 1. Income (total)
    income_rows = monthly_groups.filter(pl.col('category_type') == 'income')
    for row in income_rows.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].income = row['amount']
    
    # 2. Income wo savings funds
    income_wo_savings = (
        df.filter(pl.col('category_type') == 'income')
          .group_by('month_name')
          .agg([
              (pl.col('amount').sum() - 
               pl.col('amount').filter(pl.col('category_name') == FUND_WITHDRAWAL_CATEGORY).sum().fill_null(0.0)
              ).alias('income_wo_savings_funds')
          ])
    )
    for row in income_wo_savings.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].income_wo_savings_funds = row['income_wo_savings_funds']
            
    # 3. Expenses
    expense_rows = monthly_groups.filter(pl.col('category_type') == 'expense')
    for row in expense_rows.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].expense = row['net_amount']
            
    # 4. Savings
    saving_rows = monthly_groups.filter(pl.col('category_type') == 'saving')
    for row in saving_rows.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].saving = row['net_amount']
            
    # 5. Withdrawals
    savings_withdrawals = (
        df.filter((pl.col('category_type') == 'income') & (pl.col('category_name') == FUND_WITHDRAWAL_CATEGORY))
          .group_by('month_name')
          .agg(pl.col('amount').sum().alias('amount'))
    )
    withdrawals_map = {row['month_name']: row['amount'] for row in savings_withdrawals.iter_rows(named=True)}
    for month in monthly_data.keys():
        monthly_data[month].savings_w_withdrawals = monthly_data[month].saving - withdrawals_map.get(month, 0.0)
        
    # 6. Investment
    investment_rows = monthly_groups.filter(pl.col('category_type') == 'investment')
    for row in investment_rows.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].investment = row['net_amount']
            
    # 7. Core/Necessary/Fun
    expense_details = (
        df.filter(pl.col('category_type') == 'expense')
          .group_by(['month_name', 'spending_type'])
          .agg(pl.col('net_amount').sum())
    )
    for row in expense_details.iter_rows(named=True):
        m = row['month_name']
        if m in monthly_data:
            if row['spending_type'] == 'Core':
                monthly_data[m].core_expense = row['net_amount']
            elif row['spending_type'] == 'Necessary':
                monthly_data[m].necessary_expense = row['net_amount']
            elif row['spending_type'] == 'Fun':
                monthly_data[m].fun_expense = row['net_amount']
                
    # 8. Future: net savings, investments and expenses of that type. A month that took more out of
    # savings than it put in has put nothing aside.
    future_rows = (
        df.filter((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Future'))
          .group_by('month_name')
          .agg(pl.col('net_amount').sum())
    )
    for row in future_rows.iter_rows(named=True):
        if row['month_name'] in monthly_data:
            monthly_data[row['month_name']].future_expense = row['net_amount']
    for data in monthly_data.values():
        data.future_expense = max(0.0, data.future_expense + data.savings_w_withdrawals + data.investment)

    return monthly_data


def _calculate_yearly_totals(df: pl.DataFrame) -> YearlyTotals:
    """Calculate yearly totals from the transactions DataFrame."""
    if df.is_empty():
        return YearlyTotals()

    def get_sum(cond, col='net_amount'):
        res = df.filter(cond).select(pl.col(col).sum()).item()
        return res if res else 0.0

    total_income = get_sum(pl.col('category_type') == 'income')
    savings_fund_income = get_sum((pl.col('category_type') == 'income') & (pl.col('category_name') == FUND_WITHDRAWAL_CATEGORY))
    total_income_wo_savings_funds = total_income - savings_fund_income
    
    total_expense = get_sum(pl.col('category_type') == 'expense')
    total_saving = get_sum(pl.col('category_type') == 'saving')
    total_savings_w_withdrawals = total_saving - savings_fund_income
    total_investment = get_sum(pl.col('category_type') == 'investment')
    
    total_core_expense = get_sum((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Core'))
    total_necessary_expense = get_sum((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Necessary'))
    total_fun_expense = get_sum((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Fun'))
    total_future_expense = total_savings_w_withdrawals + total_investment + get_sum(
        (pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Future')
    )

    profit = total_income_wo_savings_funds - total_expense - total_investment
    
    # Net Cash Flow = Clean Income - Expenses - Investments - Net Savings
    net_cash_flow = total_income_wo_savings_funds - total_expense - total_investment - total_savings_w_withdrawals
    
    if total_income_wo_savings_funds > 0:
        savings_rate = (total_savings_w_withdrawals / total_income_wo_savings_funds * 100)
        investment_rate = (total_investment / total_income_wo_savings_funds * 100)
    else:
        savings_rate = 0.0
        investment_rate = 0.0

    return YearlyTotals(
        income=round(total_income_wo_savings_funds, 2),
        expense=round(total_expense, 2),
        saving=round(total_savings_w_withdrawals, 2),
        investment=round(total_investment, 2),
        core_expense=round(total_core_expense, 2),
        necessary_expense=round(total_necessary_expense, 2),
        fun_expense=round(total_fun_expense, 2),
        future_expense=round(total_future_expense, 2),
        profit=round(profit, 2),
        net_cash_flow=round(net_cash_flow, 2),
        savings_rate=round(savings_rate, 2),
        investment_rate=round(investment_rate, 2)
    )

def _calculate_category_breakdowns(df: pl.DataFrame) -> CategoryBreakdowns:
    """Calculate category breakdowns."""
    if df.is_empty():
        return CategoryBreakdowns()

    def group_to_dict(cond, col='amount'):
        res_df = df.filter(cond).group_by('category_name').agg(pl.col(col).sum())
        return {row['category_name']: round(row[col], 2) for row in res_df.iter_rows(named=True)}

    by_category = group_to_dict(pl.lit(True), 'amount')
    core_categories = group_to_dict((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Core'), 'net_amount')
    income_by_category = group_to_dict(pl.col('category_type') == 'income', 'amount')
    expense_by_category = group_to_dict(pl.col('category_type') == 'expense', 'net_amount')
    saving_by_category = group_to_dict(pl.col('category_type') == 'saving', 'net_amount')
    investment_by_category = group_to_dict(pl.col('category_type') == 'investment', 'net_amount')

    return CategoryBreakdowns(
        by_category=by_category,
        core_categories=core_categories,
        income_by_category=income_by_category,
        expense_by_category=expense_by_category,
        saving_by_category=saving_by_category,
        investment_by_category=investment_by_category
    )

def _prepare_monthly_arrays(monthly_data: dict[str, MonthlyDataPoint]) -> dict:
    """Prepare monthly data arrays for chart visualization."""
    months = list(monthly_data.keys())
    
    return {
        'months': months,
        'monthly_income': [round(monthly_data[month].income_wo_savings_funds, 2) for month in months],
        'monthly_expense': [round(monthly_data[month].expense, 2) for month in months],
        'monthly_saving': [round(monthly_data[month].savings_w_withdrawals, 2) for month in months],
        'monthly_investment': [round(monthly_data[month].investment, 2) for month in months],
        'monthly_core_expense': [round(monthly_data[month].core_expense, 2) for month in months],
        'monthly_necessary_expense': [round(monthly_data[month].necessary_expense, 2) for month in months],
        'monthly_fun_expense': [round(monthly_data[month].fun_expense, 2) for month in months],
        'monthly_future_expense': [round(monthly_data[month].future_expense, 2) for month in months],
        'monthly_savings_rate': [
            round((monthly_data[month].savings_w_withdrawals / monthly_data[month].income_wo_savings_funds * 100) 
                  if monthly_data[month].income_wo_savings_funds > 0 else 0, 2) 
            for month in months
        ],
        'monthly_investment_rate': [
            round((monthly_data[month].investment / monthly_data[month].income_wo_savings_funds * 100) 
                  if monthly_data[month].income_wo_savings_funds > 0 else 0, 2) 
            for month in months
        ]
    }

def _calculate_highlights(monthly_data: dict[str, MonthlyDataPoint]) -> YearlyHighlights:
    """Calculate best/worst months highlights."""
    
    best_cashflow = MonthMetric(month="N/A", value=0.0)
    highest_expenses = MonthMetric(month="N/A", value=0.0)
    best_savings_rate = MonthMetric(month="N/A", value=0.0)
    most_saved = MonthMetric(month="N/A", value=0.0)

    max_cf = -float('inf')
    max_exp = -float('inf')
    max_sr = -float('inf')
    
    for month, data in monthly_data.items():
        if not (data.income or data.expense or data.saving or data.investment):
            continue  # nothing happened, or it is still to come
        if most_saved.month == "N/A" or data.savings_w_withdrawals > most_saved.value:
            most_saved = MonthMetric(month=month, value=round(data.savings_w_withdrawals, 2))

        # Cashflow: Income - Expense - Invest - Saving (roughly)
        # Using pre-calculated components for simplicity.
        # Cashflow = Income (net) - Expenses - Investments - Savings (net)
        cf = data.income_wo_savings_funds - data.expense - data.investment - data.savings_w_withdrawals
        if cf > max_cf:
            max_cf = cf
            best_cashflow = MonthMetric(month=month, value=round(cf, 2))
            
        if data.expense > max_exp:
            max_exp = data.expense
            highest_expenses = MonthMetric(month=month, value=round(data.expense, 2))
            
        sr = 0.0
        if data.income_wo_savings_funds > 0:
            sr = (data.savings_w_withdrawals / data.income_wo_savings_funds) * 100
        if sr > max_sr:
            max_sr = sr
            best_savings_rate = MonthMetric(month=month, value=round(sr, 1))
            
    return YearlyHighlights(
        highest_cashflow_month=best_cashflow,
        highest_expense_month=highest_expenses,
        highest_savings_rate_month=best_savings_rate,
        most_saved_month=most_saved,
    )

def _calculate_trend_directions(monthly_metrics: dict) -> TrendDirectionMetrics:
    """Calculate trend direction for income, savings rate, and core expenses.
    
    Uses linear regression slope over active months to determine if each metric
    is growing, stable, or declining.
    """
    
    def compute_trend(data: list[float]) -> TrendDirectionItem:
        """Compute trend for a single metric array."""
        # Filter to only active months (non-zero values)
        active = [(i, v) for i, v in enumerate(data) if v != 0]
        
        if len(active) < 3:
            return TrendDirectionItem(direction='stable', avg_monthly_change_pct=0.0)
        
        xs = [p[0] for p in active]
        ys = [p[1] for p in active]
        n = len(xs)
        
        # Simple linear regression: slope = (n*Σxy - Σx*Σy) / (n*Σx² - (Σx)²)
        sum_x = sum(xs)
        sum_y = sum(ys)
        sum_xy = sum(x * y for x, y in zip(xs, ys, strict=True))
        sum_x2 = sum(x * x for x in xs)
        
        denom = n * sum_x2 - sum_x * sum_x
        if denom == 0:
            return TrendDirectionItem(direction='stable', avg_monthly_change_pct=0.0)
        
        slope = (n * sum_xy - sum_x * sum_y) / denom
        
        # Normalize slope as % of mean
        mean_val = sum_y / n
        if mean_val == 0:
            return TrendDirectionItem(direction='stable', avg_monthly_change_pct=0.0)
        
        pct_change = round((slope / abs(mean_val)) * 100, 1)
        
        # Classify: ±2% threshold
        if pct_change > 2.0:
            direction = 'growing'
        elif pct_change < -2.0:
            direction = 'declining'
        else:
            direction = 'stable'
        
        return TrendDirectionItem(direction=direction, avg_monthly_change_pct=pct_change)
    
    return TrendDirectionMetrics(
        income_trend=compute_trend(monthly_metrics['monthly_income']),
        savings_rate_trend=compute_trend(monthly_metrics['monthly_savings_rate']),
        core_expense_trend=compute_trend(monthly_metrics['monthly_core_expense'])
    )

def _calculate_spending_balance(totals: YearlyTotals) -> YearlySpendingBalance:
    """Calculate share of Core, Necessary, Fun, Future spending."""
    future = max(0.0, totals.future_expense)
    total = totals.core_expense + totals.necessary_expense + totals.fun_expense + future
    
    if total == 0:
        return YearlySpendingBalance(core_share_pct=0.0, necessary_share_pct=0.0, fun_share_pct=0.0, future_share_pct=0.0)
        
    return YearlySpendingBalance(
        core_share_pct=round((totals.core_expense / total) * 100, 1),
        necessary_share_pct=round((totals.necessary_expense / total) * 100, 1),
        fun_share_pct=round((totals.fun_expense / total) * 100, 1),
        future_share_pct=round((future / total) * 100, 1)
    )

# ================================================================================================
#                                   Main Analytics Functions
# ================================================================================================

def _yearly_analytics(
    access_token: str,
    year: int,
    base_currency: str = 'CZK',
    include_one_offs: bool = False,
    today: date | None = None,
) -> YearlyAnalyticsData:
    """
    Calculate comprehensive yearly analytics for a specific year, and how it compares with the one
    before. Transactions marked as one-offs are left out everywhere unless include_one_offs.
    """
    start_date, end_date = _get_year_date_range(year)
    transactions = _fetch_yearly_transactions(access_token, start_date.replace(year=year - 1), end_date)
    this_year = [t for t in transactions if t[TRANSACTIONS_COLUMNS.DATE.value] >= start_date.isoformat()]
    one_off = TRANSACTIONS_COLUMNS.IS_ONE_OFF.value
    one_off_count = sum(bool(t.get(one_off)) for t in this_year)
    tags, top_merchants = tag_and_merchant_totals(
        [t for t in this_year if include_one_offs or not t.get(one_off)], base_currency
    )

    all_df = _prepare_transactions_dataframe([
        {k: v for k, v in t.items() if k not in (TRANSACTIONS_COLUMNS.MERCHANT.value, _TAGS_EMBED)} for t in transactions
    ])
    all_df = _apply_currency_conversion(all_df, base_currency)
    if not include_one_offs:
        all_df = regular_rows(all_df)
    df = all_df.filter(pl.col('date_parsed') >= start_date)
    previous_df = all_df.filter(pl.col('date_parsed') < start_date)
    window = comparison_window(
        year, today or date.today(), min((t[TRANSACTIONS_COLUMNS.DATE.value] for t in transactions), default=None)
    )

    monthly_data = _initialize_monthly_data()
    monthly_data = _calculate_monthly_aggregations(df, monthly_data)
    
    totals = _calculate_yearly_totals(df)
    breakdowns = _calculate_category_breakdowns(df)
    monthly_arrays = _prepare_monthly_arrays(monthly_data)
    
    # New Calculations
    highlights = _calculate_highlights(monthly_data)
    trend_directions = _calculate_trend_directions(monthly_arrays)
    balance = _calculate_spending_balance(totals)
    comparison = None
    if window:
        df_to_date = df.filter(pl.col('date_parsed') <= window.until)
        previous_df = previous_df.filter(pl.col('date_parsed') <= window.previous_until)
        comparison = compare_totals(
            window, _calculate_yearly_totals(df_to_date).model_dump(), _calculate_yearly_totals(previous_df).model_dump()
        )
        categories = compare_categories(df_to_date, previous_df)
    else:
        categories = compare_categories(df, None)

    return YearlyAnalyticsData(
        year=year,
        total_income=totals.income,
        total_expense=totals.expense,
        total_saving=totals.saving,
        total_investment=totals.investment,
        total_core_expense=totals.core_expense,
        total_necessary_expense=totals.necessary_expense,
        total_fun_expense=totals.fun_expense,
        total_future_expense=totals.future_expense,
        profit=totals.profit,
        net_cash_flow=totals.net_cash_flow,
        savings_rate=totals.savings_rate,
        investment_rate=totals.investment_rate,
        
        # New Fields
        highlights=highlights,
        trend_directions=trend_directions,
        spending_balance=balance,
        includes_one_offs=include_one_offs,
        one_off_count=one_off_count,
        comparison=comparison,
        categories=categories,
        tags=tags,
        top_merchants=top_merchants,
        
        months=monthly_arrays['months'],
        monthly_income=monthly_arrays['monthly_income'],
        monthly_expense=monthly_arrays['monthly_expense'],
        monthly_saving=monthly_arrays['monthly_saving'],
        monthly_investment=monthly_arrays['monthly_investment'],
        monthly_core_expense=monthly_arrays['monthly_core_expense'],
        monthly_necessary_expense=monthly_arrays['monthly_necessary_expense'],
        monthly_fun_expense=monthly_arrays['monthly_fun_expense'],
        monthly_future_expense=monthly_arrays['monthly_future_expense'],
        monthly_savings_rate=monthly_arrays['monthly_savings_rate'],
        monthly_investment_rate=monthly_arrays['monthly_investment_rate'],
        by_category=breakdowns.by_category,
        core_categories=breakdowns.core_categories,
        income_by_category=breakdowns.income_by_category,
        expense_by_category=breakdowns.expense_by_category,
        saving_by_category=breakdowns.saving_by_category,
        investment_by_category=breakdowns.investment_by_category
    )


# ================================================================================================
#                                   Emergency Fund Analysis
# ================================================================================================

def _fetch_emergency_fund_transactions(access_token: str, start_date: date, end_date: date) -> list[dict]:
    """Fetch transactions for emergency fund analysis."""
    try:
        user_supabase_client = get_db_client(access_token)
        emergency_fields = ",".join([
            TRANSACTIONS_COLUMNS.ID.value,
            TRANSACTIONS_COLUMNS.USER_ID.value,
            TRANSACTIONS_COLUMNS.ACCOUNT_ID.value,
            TRANSACTIONS_COLUMNS.CATEGORY_ID.value,
            COUNTED_AMOUNT_AS_AMOUNT,
            TRANSACTIONS_COLUMNS.DATE.value,
            TRANSACTIONS_COLUMNS.NOTES.value,
            TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value,
            TRANSACTIONS_COLUMNS.IS_ONE_OFF.value,
        ])
        query = user_supabase_client.table('fct_transactions').select(
            f"{emergency_fields}, dim_categories_users(type, category_name, spending_type), dim_savings_funds(fund_name), dim_accounts(currency)"
        )
        query = query.gte(TRANSACTIONS_COLUMNS.DATE.value, start_date.isoformat())
        query = query.lte(TRANSACTIONS_COLUMNS.DATE.value, end_date.isoformat())
        query = query.order(TRANSACTIONS_COLUMNS.DATE.value, desc=False).order(TRANSACTIONS_COLUMNS.ID.value)
        return fetch_all_pages(query)
    except Exception as e:
        logger.error(f'Database query failed for emergency fund analysis: {str(e)}')
        logger.info(f'Query parameters - start_date: {start_date}, end_date: {end_date}')
        raise ConnectionError('Failed to fetch transactions from database.')


def _prepare_emergency_fund_dataframe(transactions: list[dict]) -> pl.DataFrame:
    """Prepare DataFrame for emergency fund analysis."""
    if not transactions:
        return pl.DataFrame({
            'amount': pl.Series(dtype=pl.Float64),
            'date': pl.Series(dtype=pl.Utf8),
            'category_type': pl.Series(dtype=pl.Utf8),
            'category_name': pl.Series(dtype=pl.Utf8),
            'spending_type': pl.Series(dtype=pl.Utf8),
            'savings_funds': pl.Series(dtype=pl.Utf8),
            'date_parsed': pl.Series(dtype=pl.Date),
            'month_key': pl.Series(dtype=pl.Utf8),
            'net_amount': pl.Series(dtype=pl.Float64),
            'currency': pl.Series(dtype=pl.Utf8),
        })

    df = pl.from_dicts(transactions)
    
    cat_struct_col = 'dim_categories_users' if 'dim_categories_users' in df.columns else ('dim_categories' if 'dim_categories' in df.columns else None)
    if cat_struct_col:
        existing_cols = set(df.columns)
        struct_dtype = df.schema[cat_struct_col]
        field_names = []
        if hasattr(struct_dtype, 'fields'):
             field_names = [f.name for f in struct_dtype.fields]
        elif hasattr(struct_dtype, 'to_schema'):
             field_names = list(struct_dtype.to_schema().keys())
             
        if field_names:
            new_names = [f"{cat_struct_col}_{x}" if x in existing_cols else x for x in field_names]
            df = df.with_columns(
                pl.col(cat_struct_col).struct.rename_fields(new_names)
            )
        df = df.unnest(cat_struct_col)
    
    if 'dim_savings_funds' in df.columns:
        existing_cols = set(df.columns)
        struct_dtype = df.schema['dim_savings_funds']
        field_names = []
        if hasattr(struct_dtype, 'fields'):
             field_names = [f.name for f in struct_dtype.fields]
        elif hasattr(struct_dtype, 'to_schema'):
             field_names = list(struct_dtype.to_schema().keys())

        if field_names:
            new_names = [f"dim_savings_funds_{x}" if x in existing_cols else x for x in field_names]
            df = df.with_columns(
                pl.col('dim_savings_funds').struct.rename_fields(new_names)
            )
        df = df.unnest('dim_savings_funds')

    if 'dim_accounts' in df.columns:
        df = df.with_columns(
            pl.col('dim_accounts').struct.field('currency').alias('currency')
        ).drop('dim_accounts')

    def safe_with_column(df, name, default, dtype):
        if name not in df.columns:
            return df.with_columns(pl.lit(default).cast(dtype).alias(name))
        return df

    df = safe_with_column(df, 'amount', 0.0, pl.Float64)
    df = safe_with_column(df, 'date', None, pl.Utf8)
    df = safe_with_column(df, 'type', '', pl.Utf8)
    df = safe_with_column(df, 'category_name', 'Unknown Category', pl.Utf8)
    df = safe_with_column(df, 'spending_type', '', pl.Utf8)
    df = safe_with_column(df, 'currency', None, pl.Utf8)

    rename_map = {}
    if 'type' in df.columns and 'category_type' not in df.columns:
        rename_map['type'] = 'category_type'
    if 'fund_name' in df.columns:
        rename_map['fund_name'] = 'savings_funds'
    
    df = df.rename(rename_map)
    df = safe_with_column(df, 'savings_funds', None, pl.Utf8)
    
    df = df.with_columns([
        pl.col('category_type').fill_null(''),
        pl.col('category_name').fill_null('Unknown Category'),
        pl.col('spending_type').fill_null(''),
        pl.col('amount').cast(pl.Float64).fill_null(0.0)
    ])
    
    df = df.with_columns([
        pl.col('date').str.to_date().alias('date_parsed'),
        net_amount().alias('net_amount')
    ])
    
    df = df.with_columns([
        pl.col('date_parsed').dt.strftime('%Y-%m').alias('month_key')
    ])

    return cast(pl.DataFrame, df)


def _calculate_core_expenses(df: pl.DataFrame) -> tuple[dict[str, float], dict[str, float]]:
    """Calculate core expenses by month and category."""
    if df.is_empty():
        return {}, {}

    core_expenses_df = df.filter((pl.col('category_type') == 'expense') & (pl.col('spending_type') == 'Core'))
    
    if core_expenses_df.is_empty():
        return {}, {}

    monthly_agg = core_expenses_df.group_by('month_key').agg(pl.col('net_amount').sum())
    monthly_core_expenses = {row['month_key']: row['net_amount'] for row in monthly_agg.iter_rows(named=True)}
    
    category_agg = core_expenses_df.group_by('category_name').agg(pl.col('net_amount').sum())
    core_category_breakdown = {row['category_name']: row['net_amount'] for row in category_agg.iter_rows(named=True)}

    return monthly_core_expenses, core_category_breakdown


def _fetch_savings_funds_balance(access_token: str) -> float:
    """
    Fetch current total balance of proper emergency funds.
    Criteria:
    1. Fund name must contain "emergency fund" (case-insensitive, space-insensitive).
    2. Sum of all transactions linked to matching funds.
    """
    try:
        user_supabase_client = get_db_client(access_token)
        
        # 1. Get all savings funds to check names in Python (for better fuzzy matching)
        # or use ILIKE if simple enough. User asked for "space insensitive" which implies regex or normalization.
        # Let's fetch all and filter in python to be safe and precise with the logic requested.
        funds_response = user_supabase_client.table('dim_savings_funds').select('savings_funds_id_pk, fund_name').execute()
        
        if not funds_response.data:
            return 0.0
            
        matching_fund_ids = []
        for fund in funds_response.data:
            name = fund.get('fund_name', '').lower()
            # Normalize spaces: remove all spaces to check for "emergencyfund" sequence?
            # User said: "check for case and space insensitive match for Emergency fund"
            # "accept anything after" -> substring match
            # Let's normalize: reduce multiple spaces to one, then check "emergency fund"?
            # Or remove all spaces and check "emergencyfund"? 
            # "space insensitive" usually can mean "EmergencyFund" == "Emergency Fund".
            normalized_name = name.replace(" ", "")
            if "emergencyfund" in normalized_name:
                matching_fund_ids.append(fund['savings_funds_id_pk'])
                
        if not matching_fund_ids:
            return 0.0

        # 2. Fetch transactions for these specific funds
        query = user_supabase_client.table('fct_transactions')\
            .select('amount')\
            .in_('savings_fund_id_fk', matching_fund_ids)
        
        response = query.execute()
        
        if not response.data:
            return 0.0
            
        # Savings are stored as negative values (money leaving account to fund)
        total_balance = abs(sum(item.get('amount', 0.0) for item in response.data))
        return float(total_balance)
    except Exception as e:
        logger.error(f'Database query failed for emergency funds filters: {str(e)}')
        return 0.0


def _calculate_expense_stats(df: pl.DataFrame, spending_types: list[str]) -> tuple[float, float]:
    """Calculate average monthly and total expenses for given spending types."""
    if df.is_empty():
        return 0.0, 0.0

    target_expenses = df.filter(
        (pl.col('category_type') == 'expense') & 
        (pl.col('spending_type').is_in(spending_types))
    )
    
    if target_expenses.is_empty():
        return 0.0, 0.0

    monthly_agg = target_expenses.group_by('month_key').agg(pl.col('net_amount').sum())
    
    total_expenses = monthly_agg.select(pl.col('net_amount').sum()).item()
    months_with_data = monthly_agg.height
    
    average_monthly = total_expenses / months_with_data if months_with_data > 0 else 0.0
    
    return average_monthly, total_expenses


def _yearly_heatmap(access_token: str, year: int, base_currency: str = 'CZK') -> list:
    """Return daily spending totals for every day in year that has expense transactions."""
    from ...schemas.base import DailySpendingData
    start_date, end_date = _get_year_date_range(year)
    transactions = _fetch_emergency_fund_transactions(access_token, start_date, end_date)
    df = _prepare_emergency_fund_dataframe(transactions)
    df = _apply_currency_conversion(df, base_currency)

    if df.is_empty():
        return []

    daily = (
        df.filter(pl.col('category_type') == 'expense')
          .group_by('date_parsed')
          .agg(pl.col('net_amount').sum())
          .sort('date_parsed')
    )

    result = []
    for row in daily.iter_rows(named=True):
        if row['date_parsed']:
            result.append(DailySpendingData(
                day=row['date_parsed'].isoformat(),
                amount=round(row['net_amount'], 2),
            ))
    return result


def _emergency_fund_months(year: int, today: date) -> tuple[date, date]:
    """
    The days whose spending counts. A past year counts whole. The current one uses the last twelve
    finished months, so the page doesn't start from nothing every January.
    """
    if year != today.year:
        return _get_year_date_range(year)
    this_month = today.replace(day=1)
    return this_month.replace(year=year - 1), this_month - timedelta(days=1)


def _emergency_fund_analysis(
    access_token: str, year: int, base_currency: str = 'CZK', today: date | None = None
) -> EmergencyFundData:
    """Calculate emergency fund requirements based on core expenses, one-offs left out."""
    today = today or date.today()

    def expenses_between(start_date: date, end_date: date) -> pl.DataFrame:
        transactions = _fetch_emergency_fund_transactions(access_token, start_date, end_date)
        rows = regular_rows(_apply_currency_conversion(_prepare_emergency_fund_dataframe(transactions), base_currency))
        return rows.filter(pl.col('category_type') == 'expense')

    df = expenses_between(*_emergency_fund_months(year, today))
    if df.is_empty() and year == today.year:
        # Somebody who started this month has no finished one yet.
        df = expenses_between(today.replace(day=1), today)

    # 1. Fetch Current Savings
    current_savings = _fetch_savings_funds_balance(access_token)
    
    # 2. Calculate Core Stats
    monthly_core_expenses, core_category_breakdown = _calculate_core_expenses(df)
    if monthly_core_expenses:
        total_core_expenses = sum(monthly_core_expenses.values())
        months_with_data = len(monthly_core_expenses)
        average_monthly_core = total_core_expenses / months_with_data if months_with_data > 0 else 0
    else:
        average_monthly_core = 0
        total_core_expenses = 0
        months_with_data = 0
        
    # 3. Calculate Core + Necessary Stats
    avg_core_nec, total_core_nec = _calculate_expense_stats(df, ['Core', 'Necessary'])
    
    # 4. Calculate All Expenses (Core + Necessary + Fun) Stats
    avg_all, total_all = _calculate_expense_stats(df, ['Core', 'Necessary', 'Fun'])

    return EmergencyFundData(
        year=year,
        
        # Core
        average_monthly_core_expenses=round(average_monthly_core, 2),
        total_core_expenses=round(total_core_expenses, 2),
        three_month_core_target=round(average_monthly_core * 3, 2),
        six_month_core_target=round(average_monthly_core * 6, 2),
        core_category_breakdown={k: round(v, 2) for k, v in core_category_breakdown.items()},
        
        # Core + Necessary
        average_monthly_core_necessary=round(avg_core_nec, 2),
        total_core_necessary=round(total_core_nec, 2),
        three_month_core_necessary_target=round(avg_core_nec * 3, 2),
        six_month_core_necessary_target=round(avg_core_nec * 6, 2),
        
        # All
        average_monthly_all_expenses=round(avg_all, 2),
        total_all_expenses=round(total_all, 2),
        three_month_all_target=round(avg_all * 3, 2),
        six_month_all_target=round(avg_all * 6, 2),
        
        # Current
        current_savings_amount=round(current_savings, 2),
        months_analyzed=months_with_data
    )