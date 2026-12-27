"""
Transactions marked as one-offs: kept in totals, left out of averages, rates and comparisons.
Also the yearly comparison, tag and merchant totals and what the user owned over a year.
"""

import datetime
import uuid
from types import SimpleNamespace

import pytest
from backend.helper.calculations import monthly_forecast_calc, monthly_page_calc, yearly_page_calc
from backend.helper.calculations.summary_calc import (
    _calculate_enriched_summary,
    _prepare_transactions_dataframe,
)
from backend.helper.calculations.yearly_comparison_calc import comparison_window
from backend.helper.calculations.yearly_worth_calc import investment_values
from backend.helper.manual_holdings import ManualHolding, ManualPortfolio
from backend.helper.market_data import FxHistory
from backend.helper.transaction_filters import apply_common_filters
from backend.routers import transactions as router
from backend.schemas.requests import TransactionRequest
from pydantic import ValidationError

D = datetime.date


def tx(day: str, amount: float, ctype: str, name: str = "Food", one_off: bool = False, spending: str = "Core",
       merchant: str | None = None, tags: tuple[str, ...] = ()) -> dict:
    """A row as _fetch_yearly_transactions selects it."""
    return {
        "id_pk": str(uuid.uuid4()), "amount": amount, "date": day, "notes": None, "savings_fund_id_fk": None,
        "category_id_fk": sum(map(ord, name)), "is_one_off": one_off, "merchant": merchant,
        "dim_categories_users": {"type": ctype, "category_name": name, "spending_type": spending},
        "dim_accounts": {"currency": "CZK"},
        "fct_transaction_tags": [{"dim_tags": {"tags_id_pk": len(t), "tag_name": t}} for t in tags],
    }


# ================================================================================================
#                                   Monthly and Overview
# ================================================================================================

MONTHS = [
    tx("2026-02-05", 1000, "income", "Salary"), tx("2026-02-06", -400, "expense"),
    tx("2026-02-07", -5000, "expense", "Technology", one_off=True),
    tx("2026-03-05", 1000, "income", "Salary"), tx("2026-03-06", -500, "expense"), tx("2026-03-07", -200, "saving", "Fund"),
    tx("2026-03-08", 9000, "income", "Payout", one_off=True), tx("2026-03-08", -9000, "saving", "Fund", one_off=True),
]


def test_month_keeps_totals_and_leaves_one_offs_out_of_the_rest(monkeypatch):
    monkeypatch.setattr(monthly_page_calc, "_fetch_summary_transactions", lambda *a: MONTHS)
    monkeypatch.setattr(monthly_page_calc, "_fetch_first_transaction_date", lambda token: D(2026, 2, 1))
    data = monthly_page_calc._monthly_analytics("t", 2026, 3)

    assert (data.income, data.savings) == (10000, 9200)
    assert data.savings_rate == 20
    assert data.comparison.expenses_delta == 100
    assert data.six_month_average and data.six_month_average.expenses == 400
    assert data.without_one_offs and (data.without_one_offs.income, data.without_one_offs.saving) == (1000, 200)


def test_refunds_come_off_spending(monkeypatch):
    rows = [
        tx("2026-03-01", 1000, "income", "Salary"), tx("2026-03-02", -300, "expense"), tx("2026-03-04", 100, "expense"),
        tx("2026-03-05", -500, "saving", "Fund"), tx("2026-03-06", 200, "saving", "Fund"),
    ]
    monkeypatch.setattr(monthly_page_calc, "_fetch_summary_transactions", lambda *a: rows)
    monkeypatch.setattr(monthly_page_calc, "_fetch_first_transaction_date", lambda token: D(2026, 3, 1))
    month = monthly_page_calc._monthly_analytics("t", 2026, 3)
    assert (month.expenses, month.savings, month.profit, month.cashflow) == (200, 300, 800, 500)
    assert [(c.category, c.total) for c in month.expenses_breakdown] == [("Food", 200)]
    assert [(s.type, s.amount) for s in month.spending_type_breakdown if s.amount] == [("Core", 200)]

    df = _prepare_transactions_dataframe(rows)
    overview = _calculate_enriched_summary(df, df.clear())
    assert (overview.total_expense, overview.total_saving, overview.profit) == (200, 300, 800)


@pytest.mark.parametrize("year, today, expected", [
    (2026, D(2027, 1, 1), (D(2026, 1, 1), D(2026, 12, 31))),
    (2027, D(2027, 1, 1), (D(2026, 1, 1), D(2026, 12, 31))),
    (2026, D(2026, 12, 27), (D(2025, 12, 1), D(2026, 11, 30))),
])
def test_emergency_fund_months(year, today, expected):
    assert yearly_page_calc._emergency_fund_months(year, today) == expected


def test_emergency_fund_is_filled_on_the_first_day_of_the_year(monkeypatch):
    rows = [
        tx("2026-11-05", -400, "expense"), tx("2026-12-05", -700, "expense"), tx("2026-12-09", 100, "expense"),
        tx("2027-01-01", -50, "expense"),
    ]
    monkeypatch.setattr(yearly_page_calc, "_fetch_emergency_fund_transactions",
                        lambda token, start, end: [t for t in rows if start.isoformat() <= t["date"] <= end.isoformat()])
    data = yearly_page_calc._emergency_fund_analysis("t", 2027, today=D(2027, 1, 1))
    assert (data.average_monthly_core_expenses, data.months_analyzed) == (500, 2)

    # Somebody who started this month sees what they have so far.
    del rows[:3]
    data = yearly_page_calc._emergency_fund_analysis("t", 2027, today=D(2027, 1, 1))
    assert (data.average_monthly_core_expenses, data.months_analyzed) == (50, 1)


def test_month_projection_counts_a_one_off_once(monkeypatch):
    class Today(datetime.date):
        @classmethod
        def today(cls):
            return cls(2026, 3, 10)

    monkeypatch.setattr(monthly_page_calc, "date", Today)
    df = monthly_page_calc._prepare_transactions_dataframe([
        tx("2026-03-02", -100, "expense"), tx("2026-03-03", -5000, "expense", one_off=True),
    ])
    run_rate = monthly_page_calc._calculate_run_rate(df, 2026, 3)
    assert (run_rate.average_daily_spend, run_rate.projected_month_end_expenses) == (10, 5100 + 21 * 10)


def test_overview_keeps_totals_and_leaves_one_offs_out_of_the_rest():
    df = _prepare_transactions_dataframe(MONTHS)
    feb, mar = df.filter(df["date"] < "2026-03"), df.filter(df["date"] >= "2026-03")
    data = _calculate_enriched_summary(mar, feb, df, D(2026, 3, 1), D(2026, 2, 1), D(2026, 4, 1))

    assert (data.total_income, data.savings_rate) == (10000, 0.2)
    assert data.comparison.expense_delta == 100
    assert data.six_month_average and data.six_month_average.expense == 400
    assert data.average_daily_cumulative_expense[-1] == 400
    assert data.without_one_offs and data.without_one_offs.income == 1000

    plain = _prepare_transactions_dataframe([t for t in MONTHS if not t["is_one_off"]])
    assert _calculate_enriched_summary(plain, plain).without_one_offs is None


def test_forecast_never_expects_a_past_one_off_again():
    def row(day: str, amount: float, one_off: bool) -> dict:
        return {
            "id_pk": day, "account_id_fk": "a", "category_id_fk": 1, "amount": amount, "counted_amount": amount, "date": day,
            "notes": None, "is_one_off": one_off, "dim_categories_users": {"category_name": "Tech", "type": "expense"},
        }

    rows = [row("2026-02-01", -9000, True), row("2026-02-02", -10, False), row("2026-03-01", -8000, True)]
    past, _ = monthly_forecast_calc._split_payments(rows, [], {}, {"a": "CZK"}, "CZK", D(2026, 3, 5))
    assert [(p.amount, p.planned) for p in past] == [(10, False), (8000, True)]


# ================================================================================================
#                                   Yearly
# ================================================================================================

YEARS = [
    tx("2025-01-02", 1000, "income", "Salary"), tx("2025-01-03", -200, "expense"), tx("2025-01-04", -300, "expense", "Car"),
    # After March 10, so not part of the comparison made on March 10, 2026.
    tx("2025-03-11", -7000, "expense"),
    tx("2026-01-02", 1500, "income", "Salary"), tx("2026-01-03", -260, "expense", merchant="Billa", tags=("Alps",)),
    tx("2026-01-04", 60, "expense", merchant="Billa", tags=("Alps",)), tx("2026-02-01", -400, "saving", "Fund"),
    tx("2026-02-02", 100, "income", "Savings Funds Withdrawal", spending="Income"),
    tx("2026-02-03", -50, "investment", "Broker", spending="Future"),
    tx("2026-03-01", 9000, "income", "Payout", one_off=True),
]


@pytest.fixture
def yearly(monkeypatch):
    seen = []

    def fetch(token, start, end):
        seen.append((start, end))
        return [t for t in YEARS if start.isoformat() <= t["date"] <= end.isoformat()]

    monkeypatch.setattr(yearly_page_calc, "_fetch_yearly_transactions", fetch)
    return seen


def test_year_is_compared_with_the_same_days_of_the_year_before(yearly):
    data = yearly_page_calc._yearly_analytics("t", 2026, today=D(2026, 3, 10))
    assert yearly == [(D(2025, 1, 1), D(2026, 12, 31))]
    assert (data.total_income, data.one_off_count, data.includes_one_offs) == (1500, 1, False)

    assert data.comparison and data.comparison.until == D(2025, 3, 10)
    assert (data.comparison.income.change, data.comparison.income.change_pct) == (500, 50)
    # Nothing was saved the year before, so there is no percentage.
    assert (data.comparison.saving.change, data.comparison.saving.change_pct) == (300, None)
    # The refund comes off, in the page's Expenses too.
    assert (data.total_expense, data.expense_by_category, data.monthly_expense[0]) == (200, {"Food": 200}, 200)
    assert [(c.name, c.total, c.previous) for c in data.categories] == [("Food", 200, 200), ("Car", 0, 300)]
    assert data.categories[1].category_id == sum(map(ord, "Car"))


def test_one_offs_count_when_asked_for(yearly):
    data = yearly_page_calc._yearly_analytics("t", 2026, include_one_offs=True, today=D(2026, 3, 10))
    assert (data.total_income, data.one_off_count, data.includes_one_offs) == (10500, 1, True)
    assert data.comparison and data.comparison.income.change == 9500


def test_first_recorded_year_has_no_comparison(yearly):
    data = yearly_page_calc._yearly_analytics("t", 2025, today=D(2026, 3, 10))
    assert data.comparison is None
    assert [(c.name, c.previous) for c in data.categories] == [("Food", None), ("Car", None)]


def test_tags_and_merchants_take_refunds_off(yearly):
    data = yearly_page_calc._yearly_analytics("t", 2026, today=D(2026, 3, 10))
    assert [(t.name, t.total, t.count) for t in data.tags] == [("Alps", 200, 2)]
    assert [(m.name, m.total, m.count) for m in data.top_merchants] == [("Billa", 200, 2)]


def test_future_is_what_was_really_put_aside(yearly):
    data = yearly_page_calc._yearly_analytics("t", 2026, today=D(2026, 3, 10))
    assert data.total_future_expense == 350  # saved 400, took 100 back, invested 50
    assert data.monthly_future_expense[1] == 350
    assert (data.highlights.most_saved_month.month, data.highlights.most_saved_month.value) == ("Feb", 300)


def test_comparison_window():
    whole = comparison_window(2025, D(2026, 3, 10), "2024-01-31")
    assert whole and (whole.until, whole.previous_until) == (D(2025, 12, 31), D(2024, 12, 31))
    leap = comparison_window(2028, D(2028, 2, 29), "2027-01-01")
    assert leap and leap.previous_until == D(2027, 2, 28)
    assert comparison_window(2026, D(2026, 3, 10), "2025-02-01") is None
    assert comparison_window(2027, D(2026, 3, 10), "2025-01-01") is None
    assert comparison_window(2026, D(2026, 3, 10), None) is None


# ================================================================================================
#                                   What you own
# ================================================================================================

def _snapshot(day: str, value: float) -> dict:
    return {"snapshot_at": f"{day}T12:00:00+00:00", "total_value": value, "currency": "CZK"}


def _owned(snapshots: list[dict], holdings: list[ManualHolding]):
    fx = FxHistory({}, lambda a, b: 1.0)
    days = [D(2025, 12, 31) + datetime.timedelta(days=i) for i in range(4)]
    return investment_values(days, snapshots, ManualPortfolio(holdings, fx, "CZK"), fx, "CZK")


def test_investments_carry_the_last_known_value():
    assert _owned([_snapshot("2025-12-20", 100), _snapshot("2026-01-02", 150)], []) == ([100, 100, 150, 150], True)


def test_investments_before_the_first_value_are_unknown():
    assert _owned([_snapshot("2026-01-02", 150)], []) == ([None, None, 150, 150], False)
    # Bought before the year but added to the app later: its value on the first day isn't known.
    old = ManualHolding("h", "Fund", None, "CZK", D(2026, 1, 2), [(D(2024, 5, 1), 2, 10)], [(D(2026, 1, 2), 12)])
    assert _owned([], [old]) == ([None, None, 24, 24], False)
    # Bought during the year: nothing is missing at its start.
    new = ManualHolding("h", "Fund", None, "CZK", D(2026, 1, 2), [(D(2026, 1, 2), 2, 10)], [(D(2026, 1, 2), 12)])
    assert _owned([], [new]) == ([None, None, 24, 24], True)


# ================================================================================================
#                                   Requests and filters
# ================================================================================================

class Recorder:
    def __init__(self):
        self.calls: list[tuple] = []

    def eq(self, column, value):
        self.calls.append((column, value))
        return self


def test_one_off_filter():
    for value in (True, False):
        query = Recorder()
        apply_common_filters(query, one_off=value)
        assert query.calls == [("is_one_off", value)]
    query = Recorder()
    apply_common_filters(query)
    assert query.calls == []


def test_a_client_that_does_not_know_the_mark_sends_none():
    old = TransactionRequest(account_id_fk="a", category_id_fk=1, amount=-5, date="2026-01-01")
    assert "is_one_off" not in old.model_fields_set


@pytest.fixture
def client(monkeypatch):
    from backend.auth.auth import api_key_auth, get_current_user
    from backend.backend_server import app
    from fastapi.testclient import TestClient

    done: list[tuple] = []

    class Table:
        def update(self, values):
            done.append(("update", values))
            return self

        def in_(self, column, values):
            done.append((column, values))
            return self

        def execute(self):
            return SimpleNamespace(data=[])

    monkeypatch.setattr(router, "get_db_client", lambda token: SimpleNamespace(table=lambda name: Table()))
    app.dependency_overrides[api_key_auth] = lambda: "k"
    app.dependency_overrides[get_current_user] = lambda: {"user_id": "u", "access_token": "t"}
    yield TestClient(app), done
    app.dependency_overrides.clear()


def test_marking_several_changes_only_the_mark(client):
    http, done = client
    ids = [str(uuid.uuid4()), str(uuid.uuid4())]
    assert http.put("/transactions/one-off", json={"transaction_ids": ids, "is_one_off": True}).status_code == 200
    assert done == [("update", {"is_one_off": True}), ("id_pk", ids)]
    assert http.put("/transactions/one-off", json={"transaction_ids": ["x"], "is_one_off": True}).status_code == 422
    with pytest.raises(ValidationError):
        router.OneOffRequest(transaction_ids=[], is_one_off=True)
