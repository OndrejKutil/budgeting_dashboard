"""Spending forecast: the model, its check against past months, and matching with recurring templates."""

import os
import random
import sys
from datetime import date, timedelta
from decimal import Decimal

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper import recurring_matching as rm  # noqa: E402
from backend.helper.calculations import monthly_forecast_calc as calc  # noqa: E402
from backend.helper.calculations.spending_forecast import (  # noqa: E402
    Payment,
    SpendingHistory,
    backtest,
    forecast_month,
    month_key,
    usual_path,
)
from backend.helper.planned_payments import template_payments  # noqa: E402
from backend.routers.recurring import _advance_date  # noqa: E402

NOW = month_key(date(2026, 12, 1))


def monthly(category: str, day: int, amount: float, months: int = 12, planned: bool = False) -> list[Payment]:
    """The same payment in each of the `months` months before December 2026."""
    out = []
    for i in range(1, months + 1):
        year, month = divmod(NOW - i, 12)
        out.append(Payment(date(year, month + 1, day), category, amount, planned))
    return out


def shops(months: int = 14, seed: int = 1) -> list[Payment]:
    """Irregular shopping on random days of the months before December 2026, and in December."""
    rng = random.Random(seed)
    out = []
    for i in range(months + 1):
        year, month = divmod(NOW - i, 12)
        for _ in range(rng.randint(8, 14)):
            out.append(Payment(date(year, month + 1, rng.randint(1, 28)), "Groceries", rng.uniform(100, 900)))
    return out


def one(payments: list[Payment], day: int, known: list[Payment] | None = None):
    f = forecast_month(SpendingHistory(payments), NOW, day, known or [])
    return f, {c.category: c for c in f.categories}


def test_paid_bill_is_done_even_when_it_came_early():
    _, c = one(monthly("Rent", 10, 18500) + [Payment(date(2026, 12, 3), "Rent", 18500)], 5)
    assert (c["Rent"].kind, c["Rent"].expected, c["Rent"].high) == ("done", 18500, 18500)


def test_late_bill_is_still_expected():
    f, c = one(monthly("Rent", 1, 18500), 20)
    assert (c["Rent"].kind, c["Rent"].spent, c["Rent"].expected) == ("fixed", 0, pytest.approx(18500))
    assert f.path[0] == 0 and f.path[1] == pytest.approx(18500)


def test_nothing_is_added_on_the_last_day():
    f, _ = one(shops(), 31)
    assert f.expected == f.low == f.high == f.spent
    assert len(f.path) == 1


def test_short_month_ends_on_its_last_day():
    february = month_key(date(2026, 2, 1))
    payments = [Payment(date(2025, m, 31), "Rent", 100) for m in (8, 10, 12)] + monthly("Rent", 5, 1)
    f = forecast_month(SpendingHistory(payments), february, 28)
    assert f.expected == f.spent


def test_never_less_than_spent_and_range_contains_the_expected_total():
    payments = shops() + [Payment(date(2026, 12, 2), "Groceries", 50000)]
    for day in (2, 10, 27):
        f, c = one(payments, day)
        assert f.spent <= f.low <= f.expected <= f.high
        assert all(x.spent <= x.low <= x.expected <= x.high for x in c.values())
        assert f.path == sorted(f.path) and f.path_low == sorted(f.path_low) and f.path_high == sorted(f.path_high)
        assert len(f.path) == 31 - day + 1
        assert sum(x.expected for x in c.values()) == pytest.approx(f.expected)


def test_same_data_gives_the_same_range():
    assert one(shops(), 10)[0] == one(list(reversed(shops())), 10)[0]


def test_one_large_purchase_is_not_expected_again():
    big = [Payment(date(2026, 11, 25), "Groceries", 40000)]
    without, with_big = one(shops(), 10)[0], one(shops() + big, 10)[0]
    assert with_big.expected - without.expected < 1000


def test_new_category_shows_its_plain_average():
    recent = [Payment(date(2026, 11, d), "Pets", 300) for d in (2, 9)]
    _, c = one(shops() + recent + [Payment(date(2026, 12, 4), "Pets", 100)], 10)
    assert (c["Pets"].kind, c["Pets"].expected) == ("average", pytest.approx(600))
    _, c = one(shops() + [Payment(date(2026, 12, 4), "Pets", 100)], 10)
    assert (c["Pets"].kind, c["Pets"].expected) == ("average", 100)


def test_known_payment_is_not_counted_twice():
    rent = Payment(date(2026, 12, 28), "Rent", 18500, planned=True)
    _, c = one(monthly("Rent", 28, 18500, planned=True), 10, [rent])
    assert (c["Rent"].kind, c["Rent"].expected) == ("fixed", 18500)
    # An ordinary payment entered ahead of its date uses up what the bill still expects.
    _, c = one(monthly("Rent", 28, 18500), 10, [Payment(date(2026, 12, 30), "Rent", 18400)])
    assert c["Rent"].expected == pytest.approx(18500)


def test_no_history_at_all():
    f = forecast_month(SpendingHistory([]), NOW, 10)
    assert (f.expected, f.low, f.high, f.categories) == (0, 0, 0, [])
    assert usual_path(SpendingHistory([]), NOW) == []
    assert not backtest(SpendingHistory([]), NOW).beats_average


def test_usual_path_ends_at_the_usual_total():
    history = SpendingHistory(shops() + monthly("Rent", 1, 18500))
    path = usual_path(history, NOW)
    assert len(path) == 31
    assert path[-1] == pytest.approx(forecast_month(history, NOW, 10).usual)


def test_backtest_beats_the_average_and_is_honest_about_the_future():
    # A purchase of a different size every month is what an average can't know about.
    trips = [Payment(p.date, "Travel", 1500 * (i % 5)) for i, p in enumerate(monthly("Travel", 3, 1, 14))]
    payments = shops() + monthly("Rent", 1, 18500, 14) + trips
    result = backtest(SpendingHistory(payments), NOW)
    assert result.months == 11 and result.beats_average
    # What happens after the day the forecast is made on must not change it.
    november = NOW - 1
    later = [Payment(date(2026, 11, 26), "Groceries", 99999), Payment(date(2026, 12, 2), "New", 5000)]
    assert (forecast_month(SpendingHistory(payments), november, 25).expected
            == forecast_month(SpendingHistory(payments + later), november, 25).expected)


def test_backtest_needs_four_full_months():
    # monthly() starts on the 1st, so all months are full.
    assert backtest(SpendingHistory(monthly("Rent", 1, 100, 3)), NOW).months == 0
    assert backtest(SpendingHistory(monthly("Rent", 1, 100, 4)), NOW).months == 1
    assert backtest(SpendingHistory(monthly("Rent", 2, 100, 4)), NOW).months == 0


def test_no_forecast_when_it_does_not_beat_the_average():
    # The same single payment every month: the average is already exact.
    data = calc.build_forecast(monthly("Rent", 1, 100), [], date(2026, 12, 10))
    assert not data.beats_average and data.forecast is None and data.backtest.months == 9


# ---- Recurring templates -------------------------------------------------------------------------

TODAY = date(2026, 12, 15)


def template(next_date: date, amount: str = "-500", **extra) -> rm.Template:
    return rm.Template(id="t", account_id="a", category_id=1, amount=Decimal(amount), next_date=next_date, **extra)


def tx(day: date, amount: str = "-500", tx_id: str | None = None) -> rm.Tx:
    return rm.Tx(id=tx_id or day.isoformat(), account_id="a", category_id=1, amount=Decimal(amount), date=day)


def payments_of(tpl: rm.Template, txs: list[rm.Tx], cadence: str = "monthly", links: dict[str, str] | None = None):
    return template_payments(tpl, cadence, _advance_date, txs, links or {}, TODAY)


def test_template_due_later_is_upcoming_and_its_past_payments_are_found():
    found = payments_of(template(date(2026, 12, 28)), [
        tx(date(2026, 11, 27)), tx(date(2026, 10, 28), "-460"), tx(date(2026, 10, 5), "-90"),
    ])
    assert [(p.date, p.amount) for p in found.upcoming] == [(date(2026, 12, 28), Decimal("-500"))]
    assert found.transaction_ids == {"2026-11-27", "2026-10-28"}


def test_paid_template_is_not_upcoming():
    assert payments_of(template(date(2026, 12, 28)), [tx(date(2026, 12, 12))]).upcoming == []
    # Already linked: next_date has moved on to January.
    paid = tx(date(2026, 12, 12))
    found = payments_of(template(date(2027, 1, 12)), [paid], links={paid.id: "t"})
    assert found.upcoming == [] and found.transaction_ids == {paid.id}


def test_payment_linked_to_another_template_does_not_count():
    other = tx(date(2026, 12, 12))
    assert len(payments_of(template(date(2026, 12, 28)), [other], links={other.id: "other"}).upcoming) == 1


def test_overdue_is_expected_tomorrow_and_abandoned_is_not_expected():
    assert [p.date for p in payments_of(template(date(2026, 12, 10)), []).upcoming] == [TODAY + timedelta(days=1)]
    assert payments_of(template(date(2026, 8, 10)), []).upcoming == []


def test_weekly_and_quarterly_templates():
    weekly = payments_of(template(date(2026, 12, 16)), [tx(date(2026, 12, 9)), tx(date(2026, 11, 25))], "weekly")
    assert [p.date.day for p in weekly.upcoming] == [16, 23, 30]
    assert "2026-11-25" in weekly.transaction_ids
    quarterly = payments_of(template(date(2026, 12, 20)), [tx(date(2026, 11, 20)), tx(date(2026, 9, 20))], "quarterly")
    assert len(quarterly.upcoming) == 1 and quarterly.transaction_ids == {"2026-09-20"}


def test_split_payments_keeps_the_own_part_and_counts_refunds_like_the_page(monkeypatch):
    monkeypatch.setattr("backend.helper.exchange_rates.get_rate", lambda a, b: 25.0 if (a, b) == ("EUR", "CZK") else 1.0)

    def row(tx_id: str, day: str, amount: float, counted: float, account: str = "a") -> dict:
        return {
            "id_pk": tx_id, "account_id_fk": account, "category_id_fk": 1, "amount": amount, "counted_amount": counted,
            "date": day, "notes": None, "dim_categories_users": {"category_name": "Rent", "type": "expense"},
        }

    rows = [
        row("1", "2026-11-28", -500, -250), row("2", "2026-12-03", 80, 80),
        row("3", "2026-12-04", -2, -2, "eur"), row("4", "2026-12-20", -70, -70),
    ]
    tpl = {
        "recurring_id_pk": "t", "account_id_fk": "a", "category_id_fk": 1, "amount": -500, "cadence": "monthly",
        "next_date": "2026-12-28", "dim_categories_users": {"category_name": "Rent", "type": "expense"},
    }
    past, known = calc._split_payments(rows, [tpl], {}, {"a": "CZK", "eur": "EUR"}, "CZK", TODAY)
    assert [(p.amount, p.planned) for p in past] == [(250, True), (80, False), (50, False)]
    assert [(p.date.day, p.amount, p.planned) for p in known] == [(28, 250, True), (20, 70, False)]
