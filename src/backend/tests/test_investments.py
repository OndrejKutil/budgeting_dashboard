"""The Investments page's calculations: guessed indexes, typed-in holdings, and both sources together."""

import datetime
import os
import sys
from typing import Any

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper.investments import build_overview, merge_settings, targets_add_up  # noqa: E402
from backend.helper.manual_holdings import ManualHolding, ManualPortfolio, build_holdings  # noqa: E402
from backend.helper.market_data import FxHistory  # noqa: E402
from backend.helper.moves_like import guess_moves_like  # noqa: E402
from backend.helper.trading212_metrics import compute_metrics  # noqa: E402
from backend.schemas.base import T212PositionData  # noqa: E402
from backend.schemas.investments import HoldingSetting, InvestmentsT212  # noqa: E402

D = datetime.date
SPANS: dict[str, int | None] = {"1y": 365, "all": None}
FX = FxHistory({}, lambda a, b: 1.0)
TODAY = D(2026, 12, 18)


# ---- guess_moves_like ---------------------------------------------------------------------------

@pytest.mark.parametrize(("name", "ticker", "isin", "expected"), [
    ("Vanguard FTSE All-World (Acc)", "VWCEd_EQ", "IE00BK5BQT80", "all_world"),
    ("iShares MSCI ACWI (Acc)", "XXXXd_EQ", None, "all_world"),
    ("iShares Core MSCI World (Acc)", "XXXXd_EQ", "IE00B4L5Y983", "world"),
    ("Amundi MSCI World ex USA", None, None, "world"),
    ("iShares Core S&P 500 (Acc)", "CSPXl_EQ", "IE00B5BMR087", "sp500"),
    ("Vanguard FTSE Developed Europe", None, None, "europe"),
    ("iShares Core MSCI EM IMI", None, None, "emerging"),
    ("Vanguard FTSE Emerging Markets", None, None, "emerging"),
    ("Vanguard FTSE Japan", None, None, "pacific"),
    ("Apple", "AAPL_US_EQ", "US0378331005", "sp500"),
    ("Apple", "AAPL_US_EQ", None, "sp500"),
    ("SAP", "SAPd_EQ", "DE0007164600", "europe"),
    # A known ticker is enough without a name, and a name typed alone can be one.
    (None, "EUNLd_EQ", None, "world"),
    ("vwce", None, None, "all_world"),
    # Nothing to go by, and a fund whose German ISIN says nothing about what it holds.
    ("Local brewery", None, None, "all_world"),
    ("Xtrackers Physical Gold ETC", "XAD5d_EQ", "DE000A1E0HR8", "all_world"),
    (None, None, None, "all_world"),
])
def test_guess_moves_like(name, ticker, isin, expected):
    assert guess_moves_like(name, ticker, isin) == expected


# ---- typed-in holdings --------------------------------------------------------------------------

def _holding(**changes) -> ManualHolding:
    fields: dict[str, Any] = {
        "id": "h1", "name": "Vanguard FTSE All-World", "ticker": "VWCE", "currency": "CZK",
        "added_on": D(2026, 12, 14),
        "purchases": [(D(2024, 6, 10), 10.0, 2000.0)],
        "prices": [(D(2026, 12, 14), 2500.0)],
    }
    return ManualHolding(**{**fields, **changes})


def test_history_starts_when_the_holding_was_added_with_earlier_purchases_in_it():
    portfolio = ManualPortfolio([_holding()], FX, "CZK")
    assert portfolio.value_on(D(2026, 12, 13)) == 0
    assert portfolio.value_on(D(2026, 12, 14)) == 25_000
    assert portfolio.paid_by(D(2026, 12, 13)) == 0
    assert portfolio.paid_by(D(2026, 12, 14)) == 20_000
    assert portfolio.moved_in(D(2026, 12, 13), D(2026, 12, 14)) == 25_000


def test_the_last_known_price_applies_until_the_next_one():
    portfolio = ManualPortfolio(
        [_holding(prices=[(D(2026, 12, 14), 2500.0), (D(2026, 12, 17), 2600.0)])], FX, "CZK"
    )
    assert portfolio.value_on(D(2026, 12, 16)) == 25_000
    assert portfolio.value_on(D(2026, 12, 17)) == 26_000


def test_a_price_dated_after_the_first_local_day_still_covers_it():
    portfolio = ManualPortfolio([_holding(prices=[(D(2026, 12, 15), 2500.0)])], FX, "CZK")
    assert portfolio.value_on(D(2026, 12, 14)) == 25_000


def test_cost_uses_the_rate_of_the_day_bought_and_the_rest_is_a_currency_gain():
    fx = FxHistory({"CZK": ([D(2024, 6, 1), D(2026, 12, 1)], [25.0, 24.0])}, lambda a, b: 1.0)
    holding = _holding(currency="EUR", purchases=[(D(2024, 6, 10), 10.0, 100.0)], prices=[(D(2026, 12, 14), 110.0)])
    now = ManualPortfolio([holding], fx, "CZK").now(holding, TODAY)
    assert now.cost == pytest.approx(25_000)
    assert now.value == pytest.approx(26_400)
    assert now.fx_gain == pytest.approx(-1_000)


def test_build_holdings_takes_the_day_added_in_the_users_timezone():
    from zoneinfo import ZoneInfo
    row = {"holding_id_pk": "h1", "holding_name": "X", "ticker": None, "currency": "CZK",
           "created_at": "2026-12-14T23:30:00+00:00"}
    purchase = {"holding_id_fk": "h1", "quantity": 1, "price": 5, "bought_on": "2026-01-01"}
    price = {"holding_id_fk": "h1", "price": 6, "price_date": "2026-12-14"}
    holding = build_holdings([row], [purchase], [price], ZoneInfo("Europe/Prague"))[0]
    assert holding.added_on == D(2026, 12, 15)
    assert holding.price_on(D(2026, 12, 15)) == 6


# ---- both sources in compute_metrics --------------------------------------------------------------

def _snapshot(day: int, value: float) -> dict:
    return {"snapshot_at": f"2026-12-{day:02d}T20:00:00+00:00", "total_value": value, "cash_value": 0.0,
            "realized_pnl": None, "currency": "CZK"}


def _deposit(day: str, amount: float) -> dict:
    return {"type": "DEPOSIT", "amount": amount, "currency": "CZK", "occurred_at": f"{day}T10:00:00+00:00"}


def _metrics(history=(), flows=(), manual=None, **changes) -> dict:
    arguments: dict[str, Any] = {
        "history_rows": list(history), "cash_flow_rows": list(flows), "cash_flows_complete": True, "position_rows": [],
        "fx": FX, "currency": "CZK", "span": "all", "span_days": SPANS, "tz": "UTC", "risk_free": None,
        "benchmark": None, "benchmark_prices": [], "today": TODAY, "manual": manual,
    }
    result: dict = compute_metrics(**{**arguments, **changes})
    return result


T212_DAYS = [_snapshot(14, 10_000), _snapshot(15, 10_100), _snapshot(16, 10_201), _snapshot(17, 10_201), _snapshot(18, 10_201)]
T212_FLOWS = [_deposit("2025-12-18", 9_000)]


def test_adding_a_holding_is_money_moved_in_not_a_gain():
    alone = _metrics(T212_DAYS, T212_FLOWS)
    manual = ManualPortfolio([_holding(added_on=D(2026, 12, 17), prices=[(D(2026, 12, 17), 2500.0)])], FX, "CZK")
    both = _metrics(T212_DAYS, T212_FLOWS, manual)
    assert both["twr"] == pytest.approx(alone["twr"])
    assert both["max_drawdown"] == pytest.approx(alone["max_drawdown"])
    assert both["period_gain"] == pytest.approx(alone["period_gain"])
    assert [point["value"] for point in both["series"]] == [10_000, 10_100, 10_201, 35_201, 35_201]
    # What was really paid, so the line ends at the page's "paid in".
    assert [point["net_deposits"] for point in both["series"]] == [9_000, 9_000, 9_000, 29_000, 29_000]


def test_value_paid_in_and_gain_combine_both_sources():
    manual = ManualPortfolio([_holding()], FX, "CZK")
    both = _metrics(T212_DAYS, T212_FLOWS, manual)
    assert both["value"] == 35_201
    assert both["net_deposits"] == 29_000
    assert both["total_gain"] == pytest.approx(6_201)
    assert both["gain_split"]["price"] == pytest.approx(5_000)
    assert both["gain_split"]["total"] == pytest.approx(6_201)
    assert 0.05 < both["xirr_all_time"] < 0.2


def test_trading212_joining_later_is_not_a_gain_either():
    manual = ManualPortfolio([_holding(added_on=D(2026, 12, 10), prices=[(D(2026, 12, 10), 2500.0)])], FX, "CZK")
    both = _metrics(T212_DAYS[2:4], T212_FLOWS, manual)
    assert both["tracking_since"] == "2026-12-10"
    assert both["twr"] == pytest.approx(0)
    values = [point["value"] for point in both["series"]]
    assert values[5:7] == [25_000, 35_201]
    # The 18th has no sync: Trading 212 stays at its last value instead of dropping out.
    assert both["end_date"] == "2026-12-18"
    assert values[-1] == 35_201


def test_only_typed_in_holdings():
    holding = _holding(
        purchases=[(D(2024, 6, 10), 10.0, 2000.0), (D(2026, 12, 16), 2.0, 2500.0)],
        prices=[(D(2026, 12, 14), 2500.0), (D(2026, 12, 18), 2750.0)],
    )
    data = _metrics(manual=ManualPortfolio([holding], FX, "CZK"))
    assert [point["value"] for point in data["series"]] == [25_000, 25_000, 30_000, 30_000, 33_000]
    assert data["twr"] == pytest.approx(0.10)
    assert data["total_gain"] == pytest.approx(8_000)
    # Prices typed in now and then say nothing about daily swings.
    assert data["volatility"] is None
    assert data["sharpe"] is None
    assert data["risk_samples"] == 0


def test_nothing_held_gives_empty_figures():
    data = _metrics()
    assert data["series"] == []
    assert data["value"] is None
    assert data["xirr_all_time"] is None


def test_deposits_not_read_yet_hide_paid_in_and_gain():
    data = _metrics(T212_DAYS, T212_FLOWS, ManualPortfolio([_holding()], FX, "CZK"), cash_flows_complete=False)
    assert data["net_deposits"] is None
    assert data["total_gain"] is None
    assert all(point["net_deposits"] is None for point in data["series"])


# ---- list and settings ------------------------------------------------------------------------------

def test_build_overview_joins_both_sources_and_settings():
    position = T212PositionData(
        ticker="CSPXl_EQ", display_ticker="CSPX", instrument_name="iShares Core S&P 500", quantity=2, average_price=1,
        current_price=1, market_value=30_000, unrealised_pnl=5_000, unrealised_pnl_pct=20, weight_pct=100, cost_basis=25_000,
    )
    data = build_overview(
        currency="CZK", positions=[position], isins={"CSPXl_EQ": "IE00B5BMR087"},
        manual=ManualPortfolio([_holding(), _holding(id="h2", name="Free shares", ticker=None, purchases=[(D(2026, 1, 1), 1, 0)])], FX, "CZK"),
        settings={
            "manual:h1": {"target_pct": "40", "moves_like": "world"},
            "t212:CSPXl_EQ": {"target_pct": 60, "moves_like": None},
        },
        cash=12.5, t212=InvestmentsT212(available=True, connected=True), today=TODAY,
    )
    assert [holding.key for holding in data.holdings] == ["t212:CSPXl_EQ", "manual:h1", "manual:h2"]
    first, second, third = data.holdings
    assert (first.moves_like, first.target_pct, first.price, first.isin) == ("sp500", 60, 15_000, "IE00B5BMR087")
    assert (second.moves_like, second.target_pct, second.gain, second.gain_pct) == ("world", 40, 5_000, 25)
    # Got for nothing: no percentage. No ticker: the name stands in.
    assert (third.ticker, third.gain_pct, third.target_pct) == ("Free shares", None, None)
    assert data.total_value == 57_500
    assert data.total_cost == 45_000


def test_merge_settings_changes_only_what_was_sent():
    stored = {"a": {"holding_key": "a", "target_pct": 30, "moves_like": "world"}}
    merged = merge_settings(stored, [HoldingSetting(key="a", target_pct=None), HoldingSetting(key="b", moves_like="europe")])
    assert merged["a"] == {"holding_key": "a", "target_pct": None, "moves_like": "world"}
    assert merged["b"] == {"holding_key": "b", "target_pct": None, "moves_like": "europe"}


@pytest.mark.parametrize(("targets", "expected"), [
    ([], True), ([None, None], True), ([60, 40], True), ([33.33, 33.33, 33.34], True),
    ([60, None, 40], True), ([60, 30], False), ([0, 0], False), ([60, 50], False),
])
def test_targets_add_up(targets, expected):
    assert targets_add_up(targets) is expected
