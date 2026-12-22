"""Czech tax on securities: settlement, the three years, FIFO and the yearly limit. Made-up numbers."""

import datetime
from decimal import Decimal

import pytest
from backend.helper.investment_tax import (
    Holding,
    Order,
    build_overview,
    market_of,
    match_orders,
    purchases_known,
    settlement_date,
    tax_free_from,
    tax_year,
    taxed_gain,
)

D = datetime.date


def _order(side, quantity, total, day, *, security="IE0000000001", ticker="AAA", market="EU", hour=12):
    return Order(
        security=security, ticker=ticker, side=side, quantity=Decimal(str(quantity)), total_czk=float(total),
        traded_at=datetime.datetime(day.year, day.month, day.day, hour, tzinfo=datetime.UTC), market=market,
    )


def _holding(quantity, value, *, security="IE0000000001", ticker="AAA", key="t212:AAA"):
    return Holding(key=key, security=security, ticker=ticker, name=ticker, quantity=Decimal(str(quantity)), value_czk=value)


@pytest.mark.parametrize(("traded", "market", "settled"), [
    (D(2023, 2, 8), "EU", D(2023, 2, 10)),
    (D(2025, 5, 15), "EU", D(2025, 5, 19)),   # Thursday, over the weekend
    (D(2025, 5, 17), "EU", D(2025, 5, 20)),   # typed in on a Saturday
    (D(2025, 4, 17), "EU", D(2025, 4, 23)),   # Good Friday and Easter Monday
    (D(2026, 4, 30), "EU", D(2026, 5, 5)),    # 1 May, then a weekend
    (D(2026, 12, 23), "EU", D(2026, 12, 28)),
    (D(2026, 12, 30), "EU", D(2027, 1, 4)),
    (D(2025, 8, 21), "UK", D(2025, 8, 26)),   # August bank holiday
    (D(2024, 5, 23), "US", D(2024, 5, 28)),   # still two days, Memorial Day between
    (D(2024, 5, 28), "US", D(2024, 5, 29)),   # one day from here on
    (D(2025, 11, 26), "US", D(2025, 11, 28)),  # Thanksgiving
    (D(2027, 10, 8), "EU", D(2027, 10, 12)),
    (D(2027, 10, 11), "EU", D(2027, 10, 12)),  # Europe moves to one day
])
def test_settlement_date(traded, market, settled):
    assert settlement_date(traded, market) == settled


def test_market_is_us_only_when_certain():
    assert market_of("US0000000001", "USD") == "US"
    assert market_of("US0000000001", "EUR") == "EU"
    assert market_of("IE0000000001", "USD") == "EU"
    assert market_of(None, "USD") == "EU"
    assert market_of("IE0000000001", "GBX") == "UK"


@pytest.mark.parametrize(("settled", "free"), [
    (D(2023, 2, 10), D(2026, 2, 11)),
    (D(2024, 2, 29), D(2027, 3, 1)),
    (D(2024, 2, 28), D(2027, 3, 1)),
    (D(2025, 3, 1), D(2028, 3, 2)),
])
def test_tax_free_from(settled, free):
    assert tax_free_from(settled) == free


def test_sale_uses_the_oldest_lots_first_and_splits_one():
    ledger = match_orders([
        _order("sell", 15, 3000, D(2026, 6, 1)),
        _order("buy", 10, 1000, D(2025, 1, 6)),
        _order("buy", 10, 1500, D(2025, 2, 3)),
    ])
    (lot,) = ledger.lots["IE0000000001"]
    assert (lot.quantity, lot.unit_cost_czk, lot.bought_on) == (Decimal(5), 150.0, D(2025, 2, 3))
    (sale,) = ledger.sales
    assert sale.proceeds == 3000
    assert sale.taxable_gain == pytest.approx(10 * (200 - 100) + 5 * (200 - 150))
    assert sale.unknown_quantity == 0


def test_only_pieces_held_up_to_three_years_have_a_taxable_gain():
    buys = [_order("buy", 1, 100, D(2023, 2, 8)), _order("buy", 1, 100, D(2025, 2, 10))]
    day_before = match_orders([*buys, _order("sell", 2, 400, D(2026, 2, 10))])
    on_the_day = match_orders([*buys, _order("sell", 2, 400, D(2026, 2, 11))])
    assert day_before.sales[0].taxable_gain == pytest.approx(200)
    assert on_the_day.sales[0].taxable_gain == pytest.approx(100)
    # The exempt piece still counts toward the year's sales.
    assert on_the_day.sales[0].proceeds == 400


def test_losses_reduce_gains_within_the_year_but_never_below_zero():
    assert taxed_gain(100_000, 5_000) == 0
    assert taxed_gain(100_000.01, 5_000) == 5_000
    assert taxed_gain(150_000, -2_000) == 0
    ledger = match_orders([
        _order("buy", 1, 100, D(2026, 1, 5), security="A"), _order("buy", 1, 100, D(2026, 1, 5), security="B"),
        _order("sell", 1, 160, D(2026, 3, 2), security="A"), _order("sell", 1, 60, D(2026, 3, 2), security="B"),
    ])
    assert sum(s.taxable_gain for s in ledger.sales) == pytest.approx(20)


def test_tiny_remainders_are_not_holdings():
    orders = [_order("buy", "0.1", 10, D(2026, 1, 5 + i)) for i in range(3)]
    ledger = match_orders([*orders, _order("sell", "0.3000000001", 30, D(2026, 2, 2))])
    assert ledger.lots["IE0000000001"] == []
    assert ledger.sales[0].unknown_quantity == 0
    ledger = match_orders([*orders, _order("sell", "0.2999999999", 30, D(2026, 2, 2))])
    assert ledger.lots["IE0000000001"] == []


def test_many_tiny_purchases_add_up_exactly():
    pieces = "0.0123456789"
    ledger = match_orders([_order("buy", pieces, 1, D(2026, 1, 5), hour=h) for h in range(20)])
    assert ledger.quantity("IE0000000001") == 20 * Decimal(pieces)


def test_selling_more_than_was_bought_is_reported_not_guessed():
    ledger = match_orders([_order("buy", 4, 400, D(2026, 1, 5)), _order("sell", 10, 2000, D(2026, 3, 2))])
    (sale,) = ledger.sales
    assert sale.unknown_quantity == 6
    assert sale.taxable_gain == pytest.approx(4 * 100)
    overview = build_overview([], [
        _order("buy", 4, 400, D(2026, 1, 5)), _order("sell", 10, 2000, D(2026, 3, 2)),
    ], D(2026, 6, 1), check_closed=True)
    assert overview["purchases"] == "incomplete"
    assert overview["sold"] == 2000


def test_split_keeps_dates_and_cost_and_is_not_a_sale():
    ledger = match_orders([
        _order("buy", 2, 1000, D(2024, 1, 8)),
        _order("split_out", 2, 1000, D(2025, 6, 2)),
        _order("split_in", 20, 1000, D(2025, 6, 2)),
        _order("sell", 5, 400, D(2025, 7, 1)),
    ])
    (lot,) = ledger.lots["IE0000000001"]
    assert (lot.quantity, lot.unit_cost_czk, lot.bought_on) == (Decimal(15), 50.0, D(2024, 1, 8))
    assert len(ledger.sales) == 1
    assert ledger.sales[0].taxable_gain == pytest.approx(5 * (80 - 50))


def test_split_given_only_as_extra_pieces():
    ledger = match_orders([
        _order("buy", 1, 300, D(2024, 1, 8)), _order("buy", 1, 600, D(2024, 2, 5)),
        _order("split_in", 4, 0, D(2025, 6, 2)),
    ])
    assert [(lot.quantity, lot.unit_cost_czk) for lot in ledger.lots["IE0000000001"]] == [(3, 100.0), (3, 200.0)]


def test_reverse_split_moves_the_purchase_to_the_new_isin():
    ledger = match_orders([
        _order("buy", 100, 1000, D(2024, 1, 8), security="US0000000001"),
        _order("split_out", 100, 1000, D(2025, 6, 2), security="US0000000001"),
        _order("split_in", 10, 1000, D(2025, 6, 2), security="US0000000002"),
    ])
    assert ledger.quantity("US0000000001") == 0
    (lot,) = ledger.lots["US0000000002"]
    assert (lot.quantity, lot.unit_cost_czk, lot.bought_on) == (Decimal(10), 100.0, D(2024, 1, 8))


def test_purchases_known():
    assert purchases_known(Decimal(5), Decimal(0)) == "none"
    assert purchases_known(Decimal(5), Decimal(3)) == "incomplete"
    assert purchases_known(Decimal(5), Decimal(7)) == "incomplete"
    assert purchases_known(Decimal("5"), Decimal("5.0000000001")) == "complete"


def test_sale_belongs_to_the_year_it_settles_in():
    assert tax_year(D(2026, 12, 29)) == 2026
    assert tax_year(D(2026, 12, 30)) == 2027
    orders = [_order("buy", 2, 200, D(2026, 1, 5)), _order("sell", 1, 150, D(2026, 12, 30))]
    assert build_overview([], orders, D(2026, 12, 29), check_closed=False)["sold"] == 0
    assert build_overview([], orders, D(2027, 1, 5), check_closed=False)["sold"] == 150


def test_overview():
    orders = [
        _order("buy", 12, 23_400, D(2023, 2, 8)), _order("buy", 10, 22_000, D(2023, 11, 6)),
        _order("buy", 12, 29_400, D(2024, 6, 10)), _order("buy", 8, 22_220, D(2025, 5, 12)),
        _order("buy", 5, 34_300, D(2026, 1, 12), security="B", ticker="BBB"),
        _order("sell", 5, 38_400, D(2026, 5, 11), security="B", ticker="BBB"),
    ]
    overview = build_overview([_holding(42, 111_510)], orders, D(2026, 10, 16), check_closed=True)
    assert overview["year"] == 2026
    assert overview["sold"] == 38_400
    assert overview["gain"] == pytest.approx(4_100)
    assert overview["taxed_gain"] == 0
    assert overview["purchases"] == "complete"
    (holding,) = overview["holdings"]
    assert holding["price"] == pytest.approx(2655)
    assert [lot["tax_free_from"] for lot in holding["lots"]] == [
        D(2026, 2, 11), D(2026, 11, 9), D(2027, 6, 13), D(2028, 5, 15),
    ]
    assert [lot["tax_free"] for lot in holding["lots"]] == [True, False, False, False]
    assert [(n["date"], n["quantity"], round(n["value"])) for n in overview["next_tax_free"]] == [
        (D(2026, 11, 9), 10, 26_550), (D(2027, 6, 13), 12, 31_860), (D(2028, 5, 15), 8, 21_240),
    ]


def test_overview_status():
    today = D(2026, 10, 16)
    buy = _order("buy", 5, 500, D(2026, 1, 5))
    def status(holdings, orders, check_closed=True):
        return build_overview(holdings, orders, today, check_closed=check_closed)["purchases"]

    assert status([], []) == "none"
    assert status([_holding(5, 600)], []) == "none"
    assert status([_holding(5, 600)], [buy]) == "complete"
    assert status([_holding(6, 700)], [buy]) == "incomplete"
    # Bought but no longer held: the sale is missing. Without a broker list it can't be told.
    assert status([], [buy]) == "incomplete"
    assert status([], [buy], check_closed=False) == "complete"
