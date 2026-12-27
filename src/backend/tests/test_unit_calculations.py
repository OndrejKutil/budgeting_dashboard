"""
Unit tests for backend calculation logic.
These tests do NOT depend on a database or API.
They test the financial math and data transformation logic directly.
"""

import os
import sys
from datetime import date
from decimal import Decimal

import polars as pl
import pytest

# Add 'src' to sys.path to allow importing 'backend' as a package
# This assumes the file structure: src/backend/tests/test_unit_calculations.py
# We want to add 'src' to path.
current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

# Import calculation modules using the full package path.
# These must come after the sys.path insertion above, hence `noqa: E402` throughout.
from backend.helper.calculations.monthly_page_calc import (  # noqa: E402
    _calculate_day_split,
    _calculate_run_rate,
)
from backend.helper.calculations.summary_calc import (  # noqa: E402
    SummaryTotals,
    _calculate_period_comparison,
    _calculate_summary_totals,
)
from backend.helper.calculations.summary_calc import (  # noqa: E402
    _prepare_transactions_dataframe as summary_prepare_df,
)

# ================================================================================================
#                                   Fixtures
# ================================================================================================

@pytest.fixture
def sample_transactions_data():
    """
    Returns a list of raw transaction dictionaries as would come from Supabase.
    """
    return [
        {
            "amount": 5000.0,
            "date": "2026-01-01",
            "dim_categories_users": {"category_type": "income", "category_name": "Salary", "spending_type": "Income"},
            "notes": "Paycheck"
        },
        {
            "amount": -1000.0,
            "date": "2026-01-05",
            "dim_categories_users": {"category_type": "expense", "category_name": "Rent", "spending_type": "Core"},
            "notes": "Rent"
        },
        {
            "amount": -200.0,
            "date": "2026-01-10",
            "dim_categories_users": {"category_type": "expense", "category_name": "Groceries", "spending_type": "Necessary"},
            "notes": "Food"
        },
        {
            "amount": -500.0,
            "date": "2026-01-15",
            "dim_categories_users": {"category_type": "saving", "category_name": "Emergency Fund", "spending_type": "Future"},
            "notes": "Save"
        },
        {
            "amount": -300.0,
            "date": "2026-01-20",
            "dim_categories_users": {"category_type": "investment", "category_name": "Stocks", "spending_type": "Future"},
            "notes": "Invest"
        }
    ]

@pytest.fixture
def sample_dataframe(sample_transactions_data):
    """
    Returns a prepared Polars DataFrame from the sample data.
    """
    return summary_prepare_df(sample_transactions_data)


# ================================================================================================
#                                   DataFrame Preparation Tests
# ================================================================================================

def test_prepare_transactions_dataframe(sample_transactions_data):
    """Test that raw transactions are correctly converted to a DataFrame"""
    df = summary_prepare_df(sample_transactions_data)
    
    assert not df.is_empty()
    assert df.height == 5
    
    # Check column existence
    assert "amount" in df.columns
    assert "net_amount" in df.columns
    assert "category_type" in df.columns
    assert "category_name" in df.columns
    
    # Check data integrity
    # Income
    income_row = df.filter(pl.col("category_type") == "income")
    assert income_row["amount"][0] == 5000.0
    
    # Expense
    expense_row = df.filter(pl.col("category_name") == "Rent")
    assert expense_row["amount"][0] == -1000.0
    assert expense_row["net_amount"][0] == 1000.0  # Money out counts as positive


def test_prepare_dataframe_empty():
    """Test handling of empty transaction list"""
    df = summary_prepare_df([])
    assert df.is_empty()
    assert "amount" in df.columns  # Structure should still exist


# ================================================================================================
#                                   Summary Calculation Tests
# ================================================================================================

def test_calculate_summary_totals(sample_dataframe):
    """Test calculation of financial totals (Income, Expense, Profit, etc)"""
    totals = _calculate_summary_totals(sample_dataframe)
    
    # Expected values based on sample_transactions_data
    # Income: 5000
    # Expense: 1000 (Rent) + 200 (Groceries) = 1200
    # Saving: 500
    # Investment: 300
    
    assert totals.income == 5000.0
    assert totals.expense == 1200.0
    assert totals.saving == 500.0
    assert totals.investment == 300.0
    
    # Profit = Income - Expense - Investment
    # 5000 - 1200 - 300 = 3500
    assert totals.profit == 3500.0
    
    # Net Cash Flow = Profit - Saving
    # 3500 - 500 = 3000
    assert totals.net_cash_flow == 3000.0


def test_calculate_period_comparison():
    """Test period comparison logic (deltas and percentages)"""
    current = SummaryTotals(
        income=10000.0, expense=5000.0, saving=2000.0, investment=1000.0, profit=4000.0, net_cash_flow=2000.0
    )
    previous = SummaryTotals(
        income=8000.0, expense=4000.0, saving=1000.0, investment=1000.0, profit=3000.0, net_cash_flow=2000.0
    )
    
    comp = _calculate_period_comparison(current, previous)
    
    # Income: 10000 vs 8000 -> +2000 (+25%)
    assert comp.income_delta == 2000.0
    assert comp.income_delta_pct == 25.0
    
    # Expense: 5000 vs 4000 -> +1000 (+25%)
    assert comp.expense_delta == 1000.0
    assert comp.expense_delta_pct == 25.0
    
    # Saving: 2000 vs 1000 -> +100%
    assert comp.saving_delta_pct == 100.0
    
    # Investment: 1000 vs 1000 -> 0%
    assert comp.investment_delta_pct == 0.0
    
    # Tests zero division safety
    zero_prev = SummaryTotals()
    comp_zero = _calculate_period_comparison(current, zero_prev)
    assert comp_zero.income_delta_pct == 100.0  # Or whatever fallback defined


# ================================================================================================
#                                   Monthly Calculation Tests
# ================================================================================================

def test_calculate_run_rate(sample_dataframe):
    """Test run rate calculation logic"""
    # Note: Run rate depends on "today". We simulate by constructing the DF accordingly.
    # The function _calculate_run_rate uses date.today() internally, so testing "current month" logic
    # is tricky without mocking date.today().
    # However, we can test "past month" logic easily (year=2020) where days_elapsed = total_days.
    
    # Total expenses in sample: 1200
    # Analyzing Jan 2026 (assuming it's in the past relative to the code or fully elapsed logic)
    # If we pass a past date, days_remaining should be 0, projected = actual.
    
    current_year = date.today().year
    past_year = current_year - 1
    
    forecast = _calculate_run_rate(sample_dataframe, year=past_year, month=1)
    
    # For a past month, projection should equal actual expenses
    assert forecast.projected_month_end_expenses == 1200.0
    assert forecast.days_remaining == 0


def test_calculate_day_split(sample_dataframe):
    """Test weekday vs weekend spending split"""
    # Dates in sample:
    # 2026-01-05 (Mon) -> 1000 (Rent)
    # 2026-01-10 (Sat) -> 200 (Groceries)
    
    split = _calculate_day_split(sample_dataframe)
    
    # Weekday average: 1 day (Mon) with 1000 -> 1000
    # Weekend average: 1 day (Sat) with 200 -> 200
    
    assert split.average_weekday_spend == 1000.0
    assert split.average_weekend_spend == 200.0


# ================================================================================================
#                                   Budget Calculation Tests
# ================================================================================================

from backend.helper.calculations.budgets_calc import _calculate_budget_view  # noqa: E402
from backend.schemas.base import BudgetPlanRow  # noqa: E402


@pytest.fixture
def sample_budget_plan_rows():
    """
    Returns a list of BudgetPlanRow objects for testing.
    """
    return [
        BudgetPlanRow(category_id=1, group="Income", name="Salary", amount=Decimal("5000.0"), include_in_total=True),
        BudgetPlanRow(category_id=2, group="Expense", name="Rent", amount=Decimal("1000.0"), include_in_total=True),
        BudgetPlanRow(category_id=3, group="Savings", name="Emergency Fund", amount=Decimal("500.0"), include_in_total=True),
        BudgetPlanRow(category_id=4, group="Investments", name="Stocks", amount=Decimal("300.0"), include_in_total=True),
        BudgetPlanRow(category_id=5, group="Expense", name="Groceries", amount=Decimal("0.0"), include_in_total=True), # Zero planned
        BudgetPlanRow(category_id=6, group="Expense", name="Unused", amount=Decimal("100.0"), include_in_total=True), # No actuals
    ]

@pytest.fixture
def sample_budget_actuals():
    """
    Returns a map of category_id -> total_amount (actuals).
    """
    return {
        1: Decimal("5000.0"),  # Income matched
        2: Decimal("-1200.0"), # Rent overspent (stored as negative in DB for expenses usually, or positive? 
                               # Note: logic in calc expects actuals from DB. In DB expenses are usually negative?
                               # Let's check logic: "if group_key != 'income': actual_val = -actual_val"
                               # This implies expenses come in as Negative values from DB aggregation if they are debits.
                               # Let's assume standard behavior: Income +, Expense -.
        3: Decimal("-500.0"),  # Savings matched
        4: Decimal("-330.0"),  # Investments over contributed
        5: Decimal("-50.0"),   # Groceries spent but 0 planned
    }

def test_calculate_budget_view(sample_budget_plan_rows, sample_budget_actuals):
    """Test full budget view calculation"""
    
    # We pass the sample data
    # Note: month/year arguments are just for the message in response, not logic
    resp = _calculate_budget_view(
        plan_rows=sample_budget_plan_rows,
        actuals_map=sample_budget_actuals,
        month=1,
        year=2026
    )
    
    assert resp.success is True
    
    # Check Summary
    # Income: 5000
    # Expense: 1000 + 0 + 100 = 1100
    # Savings: 500
    # Investment: 300
    # Remaining: 5000 - 1100 - 500 - 300 = 3100
    assert resp.summary.total_income == 5000.0
    assert resp.summary.total_expense == 1100.0
    assert resp.summary.total_savings == 500.0
    assert resp.summary.total_investments == 300.0
    assert resp.summary.remaining_budget == 3100.0
    
    # Check Rows Logic
    
    # Income (Salary)
    # Planned 5000, Actual 5000 -> Diff 0%
    salary = next(r for r in resp.income_rows if r.name == "Salary")
    assert salary.amount == 5000.0
    assert salary.actual_amount == 5000.0
    assert salary.difference_pct == 0.0
    
    # Expense (Rent)
    # Planned 1000, Actual -1200 -> Inverted to 1200 for view
    # Diff: (1200 - 1000) / 1000 = 0.2 -> 20%
    rent = next(r for r in resp.expense_rows if r.name == "Rent")
    assert rent.amount == 1000.0
    assert rent.actual_amount == 1200.0
    assert rent.difference_pct == 20.0
    
    # Expense (Groceries)
    # Planned 0, Actual -50 -> Inverted 50
    # Diff: (50 - 0) / 0 -> Correctly handled as 0 in code to avoid ZeroDivision
    groceries = next(r for r in resp.expense_rows if r.name == "Groceries")
    assert groceries.amount == 0.0
    assert groceries.actual_amount == 50.0
    assert groceries.difference_pct == 0.0
    
    # Expense (Unused)
    # Planned 100, Actual None (0 default) -> Inverted 0
    # Diff: (0 - 100) / 100 = -1.0 -> -100%
    unused = next(r for r in resp.expense_rows if r.name == "Unused")
    assert unused.amount == 100.0
    assert unused.actual_amount == 0.0
    assert unused.difference_pct == -100.0




# ================================================================================================
#                                   Future-dated transactions
# ================================================================================================

from datetime import timedelta  # noqa: E402

from backend.helper.calculations.accounts_calc import calculate_account_metrics  # noqa: E402
from backend.helper.calculations.savings_funds_calc import calculate_fund_metrics  # noqa: E402


@pytest.fixture
def past_and_future_transactions():
    """One transaction today and one prepaid transaction dated 40 days ahead."""
    today = date.today()
    return pl.DataFrame({
        "account_id_fk": ["acc-1", "acc-1"],
        "savings_fund_id_fk": ["fund-1", "fund-1"],
        "amount": [-100.0, -500.0],
        "date": [today, today + timedelta(days=40)],
    })


def test_account_metrics_future_dated_counts_in_balance_not_flow(past_and_future_transactions):
    metrics = calculate_account_metrics(past_and_future_transactions)["acc-1"]
    assert metrics["current_balance"] == -600.0
    assert metrics["net_flow_mtd"] == -100.0


def test_fund_metrics_future_dated_counts_in_amount_not_flow(past_and_future_transactions):
    metrics = calculate_fund_metrics(past_and_future_transactions)["fund-1"]
    assert metrics["current_amount"] == 600.0
    assert metrics["net_flow_30d"] == 100.0


# ================================================================================================
#                                   Budget: whole-month actuals + "Not in plan"
# ================================================================================================

from backend.helper.calculations.budgets_calc import _apply_month_actuals  # noqa: E402


def _tx(tx_id, cat_id, amount, cat_type, cat_name="Cat"):
    return {
        "id_pk": tx_id,
        "category_id_fk": cat_id,
        "amount": Decimal(str(amount)),
        "dim_categories_users": {"type": cat_type, "category_name": cat_name},
    }


def test_month_actuals_and_unplanned_rows():
    plan = [
        BudgetPlanRow(group="income", name="Salary", amount=Decimal("45000"), category_ids=[1]),
        BudgetPlanRow(group="expense", name="Groceries", amount=Decimal("6000"), category_ids=[2]),
        # Tag row: only claims tagged transactions in category 3
        BudgetPlanRow(group="expense", name="Holiday fuel", amount=Decimal("1000"), category_ids=[3], tags=[7]),
    ]
    txs = [
        _tx("a", 1, 46000, "income", "Salary"),
        _tx("b", 2, -4000, "expense", "Groceries"),
        _tx("c", 3, -800, "expense", "Fuel"),          # tagged -> covered by the tag row
        _tx("d", 3, -500, "expense", "Fuel"),          # untagged -> unplanned
        _tx("e", 4, -1450, "expense", "Gifts"),        # unplanned
        _tx("f", 4, -200, "expense", "Gifts"),         # unplanned
        _tx("g", 5, -300, "expense", "Refunded"),      # purchase ...
        _tx("h", 5, 300, "expense", "Refunded"),       # ... and refund: nets to zero, hidden
        _tx("i", 6, -2000, "saving", "Emergency"),     # unplanned saving
        _tx("j", 8, -9999, "transfer", "Transfer"),    # never counted
        _tx("k", 9, 500, "income", "Side gig"),        # unplanned income
    ]
    tag_map = {"c": {7}}

    view = _calculate_budget_view(plan, {}, 12, 2026)
    _apply_month_actuals(view, plan, txs, tag_map)

    s = view.summary
    assert s.actual_income == Decimal("46500")
    assert s.actual_expense == Decimal("6950")  # 4000 + 800 + 500 + 1650 + 0
    assert s.actual_savings == Decimal("2000")
    assert s.actual_investments == Decimal("0")
    assert s.actual_remaining == Decimal("46500") - Decimal("6950") - Decimal("2000")

    by_cat = {r.category_id: r for r in view.unplanned_rows}
    assert set(by_cat) == {3, 4, 6, 9}
    assert by_cat[3].actual_amount == Decimal("500") and by_cat[3].transaction_count == 1
    assert by_cat[4].actual_amount == Decimal("1650") and by_cat[4].name == "Gifts"
    assert by_cat[6].group == "saving" and by_cat[6].actual_amount == Decimal("2000")
    assert by_cat[9].group == "income" and by_cat[9].actual_amount == Decimal("500")
    # Sorted by group, then biggest first
    expense = [r.category_id for r in view.unplanned_rows if r.group == "expense"]
    assert expense == [4, 3]


def test_fund_withdrawals_are_not_income():
    txs = [
        _tx("a", 1, 62000, "income", "Salary"),
        _tx("b", 9, 2500, "income", "Savings Funds Withdrawal"),
        _tx("c", 2, -2500, "expense", "Bike service"),
    ]
    view = _calculate_budget_view([], {}, 12, 2026)
    _apply_month_actuals(view, [], txs, {})

    assert view.summary.actual_income == Decimal("62000")
    assert view.summary.actual_from_funds == Decimal("2500")
    # The withdrawal paid for the expense, so it still counts in what is left.
    assert view.summary.actual_remaining == Decimal("62000")
    assert {r.category_id for r in view.unplanned_rows} == {1, 2}


def test_yearly_split_counts_necessary():
    from backend.helper.calculations.yearly_page_calc import YearlyTotals, _calculate_spending_balance

    balance = _calculate_spending_balance(
        YearlyTotals(core_expense=400, necessary_expense=200, fun_expense=100, future_expense=300)
    )
    assert (balance.core_share_pct, balance.necessary_share_pct) == (40.0, 20.0)
    assert (balance.fun_share_pct, balance.future_share_pct) == (10.0, 30.0)


def test_month_actuals_without_plan_lists_everything():
    view = _calculate_budget_view([], {}, 1, 2027)
    _apply_month_actuals(view, [], [_tx("a", 2, -100, "expense", "Groceries")], {})
    assert [r.category_id for r in view.unplanned_rows] == [2]
    assert view.summary.total_expense == 0
    assert view.summary.actual_expense == Decimal("100")


def _fund_tx(tx_id, fund_id, amount, cat_id=6, cat_name="Monthly saving"):
    return {**_tx(tx_id, cat_id, amount, "saving", cat_name), "savings_fund_id_fk": fund_id}


def test_fund_rows_split_one_saving_category():
    """One "Monthly saving" category split across funds: each row counts only its fund."""
    plan = [
        BudgetPlanRow(group="saving", name="Emergency", amount=Decimal("5000"), category_ids=[6], fund_ids=["f-em"]),
        BudgetPlanRow(group="saving", name="Holiday", amount=Decimal("2000"), category_ids=[6], fund_ids=["f-hol"]),
        # Fund without a category: every transaction of that fund, withdrawals included
        BudgetPlanRow(group="saving", name="House", amount=Decimal("3000"), fund_ids=["f-house"]),
    ]
    txs = [
        _fund_tx("a", "f-em", -5000),
        _fund_tx("b", "f-hol", -1500),
        _fund_tx("c", "f-house", -3000),
        _fund_tx("d", "f-house", 1000, cat_id=7, cat_name="Withdrawal"),
        _fund_tx("e", "f-other", -800),   # a fund no row covers -> "Not in plan"
        _fund_tx("f", None, -200),        # saving without a fund -> "Not in plan"
    ]

    view = _calculate_budget_view(plan, {6: Decimal("-7500")}, 12, 2026, tx_data=txs, tx_tag_map={})
    _apply_month_actuals(view, plan, txs, {})

    by_name = {r.name: r for r in view.savings_rows}
    assert by_name["Emergency"].actual_amount == Decimal("5000")
    assert by_name["Holiday"].actual_amount == Decimal("1500")
    assert by_name["Holiday"].difference_pct == Decimal("-25")
    assert by_name["House"].actual_amount == Decimal("2000")
    assert by_name["Emergency"].fund_ids == ["f-em"]

    assert [(r.category_id, r.actual_amount, r.transaction_count) for r in view.unplanned_rows] == [
        (6, Decimal("1000"), 2)
    ]


def test_fund_and_tag_filters_both_apply():
    plan = [BudgetPlanRow(group="saving", name="Gift", amount=Decimal("500"), fund_ids=["f-hol"], tags=[3])]
    txs = [_fund_tx("a", "f-hol", -400), _fund_tx("b", "f-hol", -100), _fund_tx("c", "f-em", -50)]
    tag_map = {"a": {3}, "c": {3}}
    view = _calculate_budget_view(plan, {}, 12, 2026, tx_data=txs, tx_tag_map=tag_map)
    assert view.savings_rows[0].actual_amount == Decimal("400")


def test_old_plan_rows_without_fund_ids_still_load():
    row = BudgetPlanRow(**{"group": "saving", "name": "Old", "amount": 100, "category_ids": [6]})
    assert row.fund_ids is None


# ================================================================================================
#                                   Budget: Fixed (from Recurring)
# ================================================================================================

from datetime import date as _date  # noqa: E402

from backend.helper.calculations.budgets_calc import build_fixed_rows  # noqa: E402


def _tpl(id, amount, next_date, cadence="monthly", ctype="expense", notes=None, active=True, **kw):
    row = {
        "recurring_id_pk": id, "account_id_fk": "a", "category_id_fk": 1, "amount": amount,
        "cadence": cadence, "next_date": next_date, "notes": notes, "is_active": active,
        "amount_mode": "exact", "date_mode": "exact", "date_window_days": None, "match_keyword": None,
        "dim_categories_users": {"category_name": f"Cat {id}", "type": ctype},
        "dim_accounts": {"currency": "CZK"},
    }
    row.update(kw)
    return row


def test_fixed_rows_done_projected_and_grouped():
    start, end, today = _date(2026, 12, 1), _date(2026, 12, 31), _date(2026, 12, 14)
    templates = [
        _tpl("gym", -990, "2027-01-01", notes="Gym"),                   # December's done (linked)
        _tpl("netflix", -329, "2026-12-15", notes="Netflix"),           # ahead
        _tpl("phone", -450, "2026-12-03"),                              # exact, date passed, not posted
        _tpl("salary", 45000, "2026-12-10", ctype="income", notes="Salary",
             amount_mode="approximate", date_mode="month"),             # waiting all month
        _tpl("weekly", -100, "2026-12-07", cadence="weekly", ctype="saving"),
        _tpl("yearly", -1200, "2027-03-01", cadence="yearly"),          # not this month
        _tpl("paused", -50, "2026-12-20", active=False),
        _tpl("move", -5000, "2026-12-20", ctype="transfer"),            # transfers never budget
    ]
    done = [("gym", _date(2026, 12, 1), Decimal("-990"))]
    rows = build_fixed_rows(templates, done, start, end, today, lambda amount, cur: amount)

    by = {(r.recurring_id, r.occurrence_date): r for r in rows}
    gym = by[("gym", _date(2026, 12, 1))]
    assert gym.status == "done" and gym.actual_amount == Decimal("990") and gym.planned_amount == Decimal("990")
    assert by[("netflix", _date(2026, 12, 15))].status == "upcoming"
    assert by[("phone", _date(2026, 12, 3))].status == "due"
    salary = by[("salary", _date(2026, 12, 10))]
    assert salary.group == "income" and salary.status == "upcoming" and salary.approximate
    weekly = [r for r in rows if r.recurring_id == "weekly"]
    assert [r.occurrence_date.day for r in weekly] == [7, 14, 21, 28]
    assert weekly[0].group == "saving" and weekly[0].status == "due" and weekly[2].status == "upcoming"
    assert not any(r.recurring_id in ("yearly", "paused", "move") for r in rows)
    assert rows == sorted(rows, key=lambda r: (r.occurrence_date, r.name))


def test_linked_transactions_leave_plan_rows_and_unplanned():
    plan = [BudgetPlanRow(group="expense", name="Sport", amount=Decimal("1000"), category_ids=[2])]
    txs = [
        _tx("gym-tx", 2, -990, "expense", "Sport"),     # linked to the gym template
        _tx("shoes", 2, -600, "expense", "Sport"),
        _tx("sub", 3, -329, "expense", "Subscriptions"),  # linked, category has no row
    ]
    view = _calculate_budget_view(plan, {2: Decimal("-600")}, 12, 2026)
    _apply_month_actuals(view, plan, txs, {}, {"gym-tx", "sub"})
    assert view.expense_rows[0].actual_amount == Decimal("600")
    assert view.unplanned_rows == []
    # The month's real totals still include everything.
    assert view.summary.actual_expense == Decimal("1919")
