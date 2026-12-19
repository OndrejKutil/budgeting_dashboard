"""
Market data: FX history and benchmark prices. HTTP is faked here; the response shapes were
checked against the live APIs while building this (see the PR), and the parsing below uses
those shapes verbatim.
"""

import datetime
import os
import sys

import httpx
import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper import market_data as md  # noqa: E402
from backend.tests.fake_postgrest import FakeDb  # noqa: E402

D = datetime.date


# --- FX ------------------------------------------------------------------------------------------

def test_fx_rows_keeps_known_currencies_only():
    rows = md.fx_rows({"2025-01-02": {"CZK": 25.177, "USD": 1.0321, "XXX": 9.0}})
    assert rows == [
        {"rate_date": "2025-01-02", "currency": "CZK", "per_eur": 25.177},
        {"rate_date": "2025-01-02", "currency": "USD", "per_eur": 1.0321},
    ]


def _fx(series: dict[str, dict[D, float]], fallback=lambda a, b: 99.0) -> md.FxHistory:
    return md.FxHistory(
        {c: (sorted(s), [s[d] for d in sorted(s)]) for c, s in series.items()}, fallback
    )


def test_fx_history_cross_rate_and_weekend_lookup():
    fx = _fx({
        "CZK": {D(2025, 1, 3): 25.0, D(2025, 1, 6): 24.0},  # Friday, Monday
        "USD": {D(2025, 1, 3): 1.25, D(2025, 1, 6): 1.2},
    })
    assert fx.rate("EUR", "CZK", D(2025, 1, 3)) == 25.0
    assert fx.rate("CZK", "EUR", D(2025, 1, 3)) == pytest.approx(0.04)
    assert fx.rate("USD", "CZK", D(2025, 1, 3)) == pytest.approx(20.0)
    # Saturday uses Friday's rate.
    assert fx.rate("USD", "CZK", D(2025, 1, 4)) == pytest.approx(20.0)
    assert fx.rate("USD", "CZK", D(2025, 1, 6)) == pytest.approx(20.0)
    assert fx.rate("CZK", "CZK", D(2025, 1, 6)) == 1.0


def test_fx_history_falls_back_to_current_rate_without_history():
    fx = _fx({"CZK": {D(2025, 1, 3): 25.0}}, fallback=lambda a, b: 7.0)
    assert fx.rate("EUR", "CZK", D(2024, 12, 1)) == 7.0  # before the first stored day
    assert fx.rate("USD", "CZK", D(2025, 1, 3)) == 7.0  # currency not loaded
    assert fx.has_history("CZK") and fx.has_history("EUR") and not fx.has_history("USD")


def test_refresh_fx_history_backfills_year_by_year(monkeypatch):
    calls = []

    def fake_fetch(start, end):
        calls.append((start, end))
        return {end.isoformat(): {"CZK": 25.0, "USD": 1.1}}

    monkeypatch.setattr(md, "fetch_fx_range", fake_fetch)
    monkeypatch.setattr(md, "HISTORY_START", D(2024, 1, 1))
    db = FakeDb()
    result = md.refresh_fx_history(db, today=D(2026, 3, 5))
    assert calls == [
        (D(2024, 1, 1), D(2024, 12, 31)),
        (D(2025, 1, 1), D(2025, 12, 31)),
        (D(2026, 1, 1), D(2026, 3, 5)),
    ]
    assert result == {"rows": 6, "error": None}

    # Next day: starts a week before the newest stored date, one request.
    calls.clear()
    md.refresh_fx_history(db, today=D(2026, 3, 6))
    assert calls == [(D(2026, 2, 26), D(2026, 3, 6))]


def test_refresh_fx_history_stops_at_first_failure_and_keeps_progress(monkeypatch):
    def fake_fetch(start, end):
        if start.year == 2025:
            raise httpx.ReadTimeout("slow")
        return {end.isoformat(): {"CZK": 25.0}}

    monkeypatch.setattr(md, "fetch_fx_range", fake_fetch)
    monkeypatch.setattr(md, "HISTORY_START", D(2024, 1, 1))
    db = FakeDb()
    result = md.refresh_fx_history(db, today=D(2026, 3, 5))
    assert result == {"rows": 1, "error": "stopped at 2025-01-01"}
    assert db.tables[md.FX_HISTORY_TABLE] == [{"rate_date": "2024-12-31", "currency": "CZK", "per_eur": 25.0}]


def test_refresh_fx_history_never_raises_on_db_failure(monkeypatch):
    monkeypatch.setattr(md, "fetch_fx_range", lambda s, e: {e.isoformat(): {"CZK": 25.0}})
    db = FakeDb()
    db.fail_upserts = True
    result = md.refresh_fx_history(db, today=D(2015, 3, 1))
    assert result["rows"] == 0 and result["error"]


def test_refresh_fx_history_respects_time_budget(monkeypatch):
    monkeypatch.setattr(md, "fetch_fx_range", lambda s, e: {e.isoformat(): {"CZK": 25.0}})
    result = md.refresh_fx_history(FakeDb(), today=D(2026, 1, 1), time_budget=-1)
    assert result["rows"] == 0 and "time budget" in result["error"]


# --- Twelve Data ---------------------------------------------------------------------------------

class _Resp:
    def __init__(self, payload, status=200):
        self._payload, self.status_code = payload, status

    def json(self):
        return self._payload

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("err", request=httpx.Request("GET", "x"), response=httpx.Response(self.status_code))


# Shape as the live API returned it (AAPL with the demo key, 2026-12-18), oldest first via order=asc.
_TD_OK = {
    "meta": {"symbol": "VT", "interval": "1day", "currency": "USD", "exchange_timezone": "America/New_York",
             "exchange": "NYSE", "mic_code": "ARCX", "type": "ETF"},
    "values": [
        {"datetime": "2026-12-16", "open": "1", "high": "1", "low": "1", "close": "326.57001", "volume": "1"},
        {"datetime": "2026-12-17", "open": "1", "high": "1", "low": "1", "close": "328.73001", "volume": "1"},
        {"datetime": "bad", "close": "1"},
        {"datetime": "2026-12-18", "close": "not a number"},
    ],
    "status": "ok",
}


def test_fetch_prices_parses_and_skips_bad_rows(monkeypatch):
    seen = {}

    def fake_get(url, params, timeout):
        seen.update(params)
        return _Resp(_TD_OK)

    monkeypatch.setattr(md.httpx, "get", fake_get)
    assert md.fetch_prices("VT", D(2026, 12, 1), "key") == [("2026-12-16", 326.57001), ("2026-12-17", 328.73001)]
    assert seen["adjust"] == "all" and seen["interval"] == "1day" and seen["start_date"] == "2026-12-01"


def test_fetch_prices_raises_on_api_error(monkeypatch):
    monkeypatch.setattr(md.httpx, "get", lambda url, params, timeout: _Resp({"code": 400, "message": "bad symbol", "status": "error"}))
    with pytest.raises(ValueError, match="bad symbol"):
        md.fetch_prices("XX", D(2026, 1, 1), "key")
    monkeypatch.setattr(md.httpx, "get", lambda url, params, timeout: _Resp({"code": 401, "status": "error"}, status=401))
    with pytest.raises(httpx.HTTPStatusError):
        md.fetch_prices("VT", D(2026, 1, 1), "key")


def test_refresh_benchmark_prices_without_key_is_a_noop():
    assert md.refresh_benchmark_prices(FakeDb(), api_key="") == {"rows": 0, "error": "TWELVE_DATA_API_KEY not set"}


def test_refresh_benchmark_prices_refetches_history_when_adjustment_changes(monkeypatch):
    db = FakeDb()
    db.tables[md.BENCHMARK_PRICES_TABLE] = [
        {"symbol": "VT", "price_date": "2026-12-01", "close": 100.0, "currency": "USD"},
        {"symbol": "VT", "price_date": "2026-12-10", "close": 110.0, "currency": "USD"},
    ]
    monkeypatch.setattr(md, "BENCHMARKS", [md.Benchmark("all_world", "All", "VT", "USD")])
    calls = []

    def fake_fetch(symbol, start, api_key):
        calls.append(start)
        # A dividend rescaled history: 2026-12-03 now reads 2 % lower than before.
        if start == md.HISTORY_START:
            return [("2026-12-01", 98.0), ("2026-12-03", 105.0 * 0.98), ("2026-12-11", 111.0)]
        return [("2026-12-03", 105.0 * 0.98), ("2026-12-11", 111.0)]

    db.tables[md.BENCHMARK_PRICES_TABLE].append({"symbol": "VT", "price_date": "2026-12-03", "close": 105.0, "currency": "USD"})
    monkeypatch.setattr(md, "fetch_prices", fake_fetch)
    result = md.refresh_benchmark_prices(db, api_key="key", pause_seconds=0)
    assert calls == [D(2026, 12, 3), md.HISTORY_START]
    stored = {r["price_date"]: r["close"] for r in db.tables[md.BENCHMARK_PRICES_TABLE]}
    assert stored == {"2026-12-01": 98.0, "2026-12-03": pytest.approx(102.9), "2026-12-10": 110.0, "2026-12-11": 111.0}
    assert result["error"] is None


def test_refresh_benchmark_prices_reports_a_failing_symbol_and_continues(monkeypatch):
    monkeypatch.setattr(md, "BENCHMARKS", [md.Benchmark("a", "A", "AAA", "USD"), md.Benchmark("b", "B", "BBB", "USD")])

    def fake_fetch(symbol, start, api_key):
        if symbol == "AAA":
            raise ValueError("down")
        return [("2026-12-01", 10.0)]

    monkeypatch.setattr(md, "fetch_prices", fake_fetch)
    db = FakeDb()
    result = md.refresh_benchmark_prices(db, api_key="key", pause_seconds=0)
    assert result == {"rows": 1, "error": "failed: AAA"}


def test_benchmarks_have_unique_keys_and_a_default():
    keys = [b.key for b in md.BENCHMARKS]
    assert len(keys) == len(set(keys)) == 6
    assert md.get_benchmark(md.DEFAULT_BENCHMARK) is md.BENCHMARKS[0]
    assert md.get_benchmark("nope") is None and md.get_benchmark(None) is None
