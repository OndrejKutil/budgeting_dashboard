"""Portfolio metrics, checked against the hand-worked examples in the plan doc."""

import datetime
import math
import os
import sys

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper import portfolio_metrics as pm  # noqa: E402

D = datetime.date


# --- XIRR ---------------------------------------------------------------------------------------

def test_xirr_worked_example():
    flows = [
        (D(2025, 1, 19), -10_000),
        (D(2025, 7, 1), -5_000),
        (D(2026, 3, 2), 2_000),
        (D(2026, 12, 18), 16_800),
    ]
    rate = pm.xirr(flows)
    assert rate == pytest.approx(0.14410, abs=1e-4)
    assert pm.xnpv(rate, flows) == pytest.approx(0.0, abs=1e-5)


def test_xirr_one_year_simple_growth():
    # 1000 in, 1100 out exactly 365 days later is 10 % a year.
    assert pm.xirr([(D(2025, 1, 1), -1000), (D(2026, 1, 1), 1100)]) == pytest.approx(0.10, abs=1e-9)


def test_xirr_loss():
    assert pm.xirr([(D(2025, 1, 1), -1000), (D(2026, 1, 1), 800)]) == pytest.approx(-0.20, abs=1e-9)


def test_xirr_unsorted_input_is_sorted():
    flows = [(D(2026, 1, 1), 1100), (D(2025, 1, 1), -1000)]
    assert pm.xirr(flows) == pytest.approx(0.10, abs=1e-9)


@pytest.mark.parametrize(
    "flows",
    [
        [],
        [(D(2025, 1, 1), -1000)],
        [(D(2025, 1, 1), -1000), (D(2026, 1, 1), -500)],  # only money in
        [(D(2025, 1, 1), 1000), (D(2026, 1, 1), 500)],  # only money out
        [(D(2025, 1, 1), -1000), (D(2025, 1, 1), 1100)],  # same day
        [(D(2025, 1, 1), -1000), (D(2026, 1, 1), 0)],  # everything lost: no positive flow
    ],
)
def test_xirr_none_without_a_meaningful_answer(flows):
    assert pm.xirr(flows) is None


def test_xirr_total_loss_close_to_minus_one():
    rate = pm.xirr([(D(2025, 1, 1), -1000), (D(2026, 1, 1), 1.0)])
    assert rate == pytest.approx(-0.999, abs=1e-6)


# --- TWR ----------------------------------------------------------------------------------------

VALUES = [10_000, 10_200, 15_100, 15_400, 14_800, 15_600]
FLOWS = [0, 0, 5_000, 0, 0, 0]


def test_daily_returns_worked_example():
    returns = pm.daily_returns(VALUES, FLOWS)
    assert [round(r * 100, 2) for r in returns] == [2.0, -0.98, 1.99, -3.9, 5.41]


def test_twr_index_worked_example():
    index = pm.twr_index(VALUES, FLOWS)
    assert [round(x, 2) for x in index] == [100.0, 102.0, 101.0, 103.01, 98.99, 104.34]
    assert pm.total_return(index) == pytest.approx(0.0434, abs=1e-4)


def test_twr_ignores_deposits():
    # Holdings flat, a deposit doubles the value: no return.
    index = pm.twr_index([1000, 2000, 2000], [0, 1000, 0])
    assert pm.total_return(index) == pytest.approx(0.0)


def test_twr_withdrawal():
    # 1000 grows to 1100 (+10 %), then 500 is taken out and the rest is flat.
    index = pm.twr_index([1000, 1100, 600], [0, 0, -500])
    assert pm.total_return(index) == pytest.approx(0.10)


def test_twr_starting_from_empty_account():
    index = pm.twr_index([0, 1000, 1100], [0, 1000, 0])
    assert index == pytest.approx([100.0, 100.0, 110.0])


def test_twr_empty():
    assert pm.twr_index([], []) == []
    assert pm.total_return([]) is None
    assert pm.total_return([100.0]) is None


def test_annualize():
    assert pm.annualize(0.21, 730) == pytest.approx(0.1, abs=1e-3)
    assert pm.annualize(0.02, 30) is None
    assert pm.annualize(None, 400) is None
    assert pm.annualize(-1.0, 400) is None


# --- Risk ---------------------------------------------------------------------------------------

def test_max_drawdown_worked_example():
    index = pm.twr_index(VALUES, FLOWS)
    assert pm.max_drawdown(index) == pytest.approx(-0.039, abs=1e-3)


def test_max_drawdown_rising_series_is_zero():
    assert pm.max_drawdown([100, 101, 105]) == 0.0
    assert pm.max_drawdown([]) is None


def test_volatility_worked_example():
    returns = [r for r in pm.daily_returns(VALUES, FLOWS) if r is not None]
    assert pm.volatility(returns) == pytest.approx(0.557, abs=1e-3)


def test_volatility_and_sharpe_need_two_returns():
    assert pm.volatility([0.01]) is None
    assert pm.sharpe([0.01], 0.04) is None


def test_sharpe_flat_returns_is_none():
    assert pm.sharpe([0.001, 0.001, 0.001], 0.04) is None


def test_sharpe_matches_formula():
    returns = [0.01, -0.005, 0.002, 0.007, -0.003]
    expected = (
        (sum(returns) / len(returns) - 0.04 / 252)
        / pm.statistics.stdev(returns)
        * math.sqrt(252)
    )
    assert pm.sharpe(returns, 0.04) == pytest.approx(expected)


# --- Helpers ------------------------------------------------------------------------------------

def _t(day: int, hour: int = 21) -> datetime.datetime:
    return datetime.datetime(2026, 12, day, hour, tzinfo=datetime.UTC)


def test_bucket_flows_assigns_each_flow_to_the_next_snapshot():
    snapshots = [_t(1), _t(2), _t(3)]
    flows = [
        (_t(1, 10), 999.0),  # before the first snapshot: already in the first value
        (_t(2, 9), 100.0),  # between snapshot 1 and 2
        (_t(2, 21), 50.0),  # exactly at snapshot 2 counts there
        (_t(3, 8), -20.0),
        (_t(4, 8), 7.0),  # after the last snapshot: waits for the next sync
    ]
    assert pm.bucket_flows(snapshots, flows) == [0.0, 150.0, -20.0]


def test_bucket_flows_empty():
    assert pm.bucket_flows([], [(_t(1), 5.0)]) == []


def test_weekday_returns_folds_weekend_days_into_the_trading_day_before():
    days = [D(2026, 12, 10), D(2026, 12, 11), D(2026, 12, 12), D(2026, 12, 13), D(2026, 12, 14)]  # Thu..Mon
    # Fri +1 %, Sat −0.5 % (the rest of Friday's US session), Sun 0, Mon +2 %.
    assert pm.weekday_returns(days, [0.01, -0.005, 0.0, 0.02]) == pytest.approx([1.01 * 0.995 - 1, 0.02])
    # A weekend before the first trading day goes into that day.
    assert pm.weekday_returns(days[1:], [-0.005, 0.0, 0.02]) == pytest.approx([0.995 * 1.02 - 1])
    assert pm.weekday_returns(days, [None, None, None, None]) == []


def test_rebase():
    assert pm.rebase([None, 50.0, 55.0]) == [None, 100.0, pytest.approx(110.0)]
    assert pm.rebase([None, None]) == [None, None]
