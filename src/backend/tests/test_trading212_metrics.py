"""GET /trading212/metrics' calculation, on hand-made rows (no database)."""

import datetime
import os
import sys

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper.market_data import BENCHMARKS, FxHistory  # noqa: E402
from backend.helper.trading212_metrics import compute_metrics, default_risk_free  # noqa: E402
from backend.routers.investments import SPAN_DAYS  # noqa: E402

D = datetime.date
TODAY = D(2026, 12, 18)  # a Friday


def _fx(series=None, fallback=lambda a, b: 1.0):
    series = series or {}
    return FxHistory({c: (sorted(s), [s[d] for d in sorted(s)]) for c, s in series.items()}, fallback)


def _snap(day: D, value: float, realized: float | None = None, currency: str = "CZK") -> dict:
    return {
        "snapshot_at": f"{day.isoformat()}T20:00:00+00:00",
        "total_value": value,
        "realized_pnl": realized,
        "currency": currency,
    }


def _flow(day: D, kind: str, amount: float, hour: int = 10) -> dict:
    return {"type": kind, "amount": amount, "currency": "CZK", "occurred_at": f"{day.isoformat()}T{hour:02d}:00:00+00:00"}


# The plan doc's TWR example on six consecutive days, 2026-12-13 .. 2026-12-18.
DAYS = [D(2026, 12, 13) + datetime.timedelta(days=i) for i in range(6)]
HISTORY = [_snap(d, v) for d, v in zip(DAYS, [10_000, 10_200, 15_100, 15_400, 14_800, 15_600], strict=True)]
FLOWS = [
    _flow(D(2026, 12, 1), "DEPOSIT", 10_000),
    _flow(DAYS[2], "DEPOSIT", 5_000),
    _flow(D(2026, 12, 5), "INTEREST_ON_FREE_CASH", 12.0),
    _flow(D(2026, 12, 6), "FEE", -3.0),
]


def _run(**overrides):
    args = dict(
        history_rows=HISTORY,
        cash_flow_rows=FLOWS,
        cash_flows_complete=True,
        position_rows=[],
        fx=_fx(),
        currency="CZK",
        span="all",
        span_days=SPAN_DAYS,
        tz="Europe/Prague",
        risk_free=None,
        benchmark=None,
        benchmark_prices=[],
        today=TODAY,
    )
    args.update(overrides)
    return compute_metrics(**args)


def test_twr_and_drawdown_match_the_worked_example():
    m = _run()
    assert m["twr"] == pytest.approx(0.0434, abs=1e-4)
    assert m["max_drawdown"] == pytest.approx(-0.039, abs=1e-3)
    assert [round(p["twr_index"], 2) for p in m["series"]] == [100.0, 102.0, 101.0, 103.01, 98.99, 104.34]
    assert m["start_date"] == "2026-12-13" and m["end_date"] == "2026-12-18"
    assert m["twr_annualized"] is None  # five days


def test_all_time_money_figures():
    m = _run()
    assert m["value"] == 15_600
    assert m["net_deposits"] == 15_000
    assert m["total_gain"] == 600
    assert m["xirr_all_time"] is not None and m["xirr_all_time"] > 0
    assert m["period_gain"] == pytest.approx(15_600 - 10_000 - 5_000)
    assert m["interest_total"] == 12.0 and m["fees_total"] == -3.0
    assert m["income"] == [{"month": "2026-12", "interest": 12.0, "fees": -3.0}]


def test_deposits_unknown_until_backfilled():
    m = _run(cash_flows_complete=False)
    assert m["net_deposits"] is None and m["total_gain"] is None and m["xirr_all_time"] is None
    assert m["gain_split"] is None
    # Without the deposit list the jump on day 3 can't be told apart from a gain.
    assert m["twr"] == pytest.approx(0.56)


def test_risk_uses_weekdays_and_is_flagged_early():
    m = _run()
    # Returns ending Mon 14 .. Fri 18 are weekdays; Sunday 13 is the first point and has none.
    assert m["risk_samples"] == 5
    assert m["risk_reliable"] is False
    assert m["volatility"] == pytest.approx(0.557, abs=1e-3)
    assert m["risk_free_rate"] == default_risk_free("CZK") == 0.04
    assert _run(risk_free=0.01)["risk_free_rate"] == 0.01


def test_span_cuts_the_series():
    m = _run(span="7d")
    assert m["start_date"] == "2026-12-13"
    m = _run(history_rows=[_snap(D(2025, 1, 1), 5_000)] + HISTORY, span="1m")
    assert m["start_date"] == "2026-12-13"
    assert m["tracking_since"] == "2025-01-01"


def test_empty_account():
    m = _run(history_rows=[], cash_flow_rows=[])
    assert m["value"] is None and m["twr"] is None and m["max_drawdown"] is None
    assert m["series"] == [] and m["volatility"] is None and m["xirr_all_time"] is None


def test_single_snapshot():
    m = _run(history_rows=HISTORY[:1])
    assert m["twr"] is None and m["period_gain"] is None and m["max_drawdown"] is None


def test_daily_fx_conversion_into_another_currency():
    # Account in CZK, viewed in EUR. The koruna strengthens from 25 to 24 per euro on day 4.
    fx = _fx({"CZK": {DAYS[0]: 25.0, DAYS[3]: 24.0}})
    history = [_snap(d, 25_000) for d in DAYS]  # flat in CZK
    m = _run(history_rows=history, cash_flow_rows=[], fx=fx, currency="EUR", cash_flows_complete=False)
    assert m["series"][0]["value"] == pytest.approx(1000.0)
    assert m["series"][-1]["value"] == pytest.approx(25_000 / 24)
    assert m["twr"] == pytest.approx(25 / 24 - 1)  # the whole return is the currency move


def test_gain_split_adds_up_and_reports_fx_from_positions():
    positions = [{
        "currency": "CZK", "unrealised_pnl": 500.0, "fx_impact": -110.0, "total_cost": 14_000.0,
    }]
    history = HISTORY[:-1] + [_snap(DAYS[-1], 15_600, realized=50.0)]
    m = _run(history_rows=history, position_rows=positions)
    split = m["gain_split"]
    assert split["price"] == pytest.approx(610.0)
    assert split["fx"] == pytest.approx(-110.0)
    assert split["realized"] == 50.0 and split["interest"] == 12.0 and split["fees"] == -3.0
    parts = split["price"] + split["fx"] + split["realized"] + split["interest"] + split["fees"] + split["other"]
    assert parts == pytest.approx(split["total"]) and split["total"] == 600


def test_gain_split_fx_unknown_before_new_sync():
    m = _run(position_rows=[{"currency": "CZK", "unrealised_pnl": 500.0, "fx_impact": None, "total_cost": None}])
    assert m["gain_split"]["fx"] is None
    assert m["gain_split"]["price"] == 500.0


def test_benchmark_is_aligned_rebased_and_converted():
    vt = BENCHMARKS[0]
    fx = _fx({"USD": {D(2026, 12, 1): 1.0}, "CZK": {D(2026, 12, 1): 25.0}})
    # No price on the weekend: Saturday/Sunday use Friday's close.
    prices = [(D(2026, 12, 11), 100.0), (D(2026, 12, 14), 101.0), (D(2026, 12, 18), 110.0)]
    m = _run(benchmark=vt, benchmark_prices=prices, fx=fx)
    assert [p["benchmark_index"] for p in m["series"]] == pytest.approx([100.0, 101.0, 101.0, 101.0, 101.0, 110.0])
    assert m["benchmark_return"] == pytest.approx(0.10)
    assert m["benchmark_key"] == "all_world"


def test_benchmark_without_coverage_of_the_first_day_has_no_return():
    m = _run(benchmark=BENCHMARKS[0], benchmark_prices=[(D(2026, 12, 16), 100.0), (D(2026, 12, 18), 105.0)])
    assert m["benchmark_return"] is None
    assert m["series"][0]["benchmark_index"] is None


def test_withdrawal_and_transfer_types_count_as_flows():
    flows = [_flow(D(2026, 12, 1), "DEPOSIT", 20_000), _flow(DAYS[3], "WITHDRAW", 5_000)]
    history = [_snap(d, v) for d, v in zip(DAYS, [20_000, 20_000, 20_000, 15_000, 15_000, 15_000], strict=True)]
    m = _run(history_rows=history, cash_flow_rows=flows)
    assert m["twr"] == pytest.approx(0.0)
    assert m["net_deposits"] == 15_000


def test_year_span_covers_only_that_calendar_year():
    history = [_snap(D(2025, 12, 30), 1_000), _snap(D(2025, 12, 31), 1_100), _snap(D(2026, 1, 2), 1_200)] + HISTORY
    m = _run(history_rows=history, cash_flow_rows=[], span="2025")
    assert (m["start_date"], m["end_date"]) == ("2025-12-30", "2025-12-31")
    assert m["twr"] == pytest.approx(0.10)
    assert m["value"] == 15_600  # the current value, whatever the span
    assert m["years"] == [2025]  # only past years; the current one is YTD


def test_span_validation_accepts_past_and_current_years_only():
    from backend.helper.trading212_metrics import is_valid_span

    assert is_valid_span("2025", TODAY, SPAN_DAYS)
    assert is_valid_span("2026", TODAY, SPAN_DAYS)
    assert is_valid_span("ytd", TODAY, SPAN_DAYS)
    assert not is_valid_span("2027", TODAY, SPAN_DAYS)
    assert not is_valid_span("25", TODAY, SPAN_DAYS)
    assert not is_valid_span("2y", TODAY, SPAN_DAYS)
