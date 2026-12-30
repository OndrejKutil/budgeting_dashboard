"""Past index levels and crash falls: the calculations, then the endpoint with a faked database."""

import datetime
import os
import sys

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend import backend_server  # noqa: E402
from backend.auth import auth  # noqa: E402
from backend.helper import index_history as ih  # noqa: E402
from backend.helper import market_data  # noqa: E402
from backend.helper.rate_limiter import limiter  # noqa: E402
from backend.routers import investment_scenarios  # noqa: E402
from backend.tests.fake_postgrest import FakeDb  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

D = datetime.date
WINDOW = ih.Crash("test", D(2020, 1, 1), D(2020, 6, 30))


def test_convert_series_uses_each_days_rate_and_drops_days_without_one():
    rates = {D(2020, 1, 2): float("nan"), D(2020, 1, 3): 20.0, D(2020, 1, 6): 25.0}
    series = ih.convert_series([(day, 10.0) for day in rates], rates.__getitem__)
    assert series == [(D(2020, 1, 3), 200.0), (D(2020, 1, 6), 250.0)]


def test_month_end_levels_share_months_and_mark_gaps():
    months, levels = ih.month_end_levels({
        "a": [(D(2020, 11, 2), 1.0), (D(2020, 11, 30), 2.0), (D(2021, 1, 4), 3.0)],
        "b": [(D(2020, 12, 31), 5.0)],
        "c": [],
    })
    assert months == ["2020-11", "2020-12", "2021-01"]
    assert levels == {"a": [2.0, None, 3.0], "b": [None, 5.0, None], "c": [None, None, None]}
    assert ih.month_end_levels({"a": []}) == ([], {"a": []})


def test_crash_fall_finds_peak_bottom_and_recovery():
    series = [
        (D(2020, 1, 1), 90.0), (D(2020, 2, 19), 100.0), (D(2020, 3, 23), 66.0), (D(2020, 6, 30), 95.0),
        (D(2020, 8, 19), 100.0), (D(2021, 1, 4), 50.0),
    ]
    fall, months = ih.crash_fall(series, WINDOW)
    assert fall == pytest.approx(0.34)
    assert months == pytest.approx(182 / ih.DAYS_PER_MONTH)  # 19 February to 19 August


def test_crash_fall_ignores_a_higher_price_after_the_bottom():
    series = [(D(2020, 1, 1), 100.0), (D(2020, 2, 1), 80.0), (D(2020, 5, 1), 200.0), (D(2020, 6, 30), 190.0)]
    assert ih.crash_fall(series, WINDOW)[0] == pytest.approx(0.2)


def test_crash_fall_not_recovered_not_covered_and_never_fell():
    falling = [(D(2020, 1, 1), 100.0), (D(2020, 6, 30), 60.0)]
    assert ih.crash_fall(falling, WINDOW) == (pytest.approx(0.4), None)
    assert ih.crash_fall([(D(2020, 2, 1), 100.0), (D(2020, 6, 30), 60.0)], WINDOW) is None
    assert ih.crash_fall([(D(2020, 1, 1), 100.0), (D(2020, 6, 1), 60.0)], WINDOW) is None
    assert ih.crash_fall([], WINDOW) is None
    assert ih.crash_fall([(D(2020, 1, 1), 1.0), (D(2020, 6, 30), 2.0)], WINDOW) == (0.0, 0.0)


@pytest.fixture
def client(monkeypatch):
    db = FakeDb()
    days = [D(2020, 1, 2), D(2020, 3, 23), D(2020, 7, 1)]
    db.tables["dim_benchmark_prices"] = [
        {"symbol": b.symbol, "price_date": day.isoformat(), "close": close, "currency": "USD"}
        for b in market_data.BENCHMARKS for day, close in zip(days, [100.0, 60.0, 110.0], strict=True)
    ]
    db.tables["dim_exchange_rates_history"] = [
        {"rate_date": day.isoformat(), "currency": code, "per_eur": rate}
        for day, czk in zip(days, [25.0, 30.0, 25.0], strict=True) for code, rate in (("CZK", czk), ("USD", 1.0))
    ]
    monkeypatch.setattr(auth, "API_KEY", "k")
    monkeypatch.setattr(investment_scenarios, "get_db_client", lambda token: db)
    monkeypatch.setattr(investment_scenarios, "is_feature_enabled", lambda _token, _key: True)
    monkeypatch.setattr(investment_scenarios, "_cache", {})
    monkeypatch.setattr(market_data, "_fx_cache", {})
    monkeypatch.setattr(market_data, "_fx_cache_loaded_at", {})
    backend_server.app.dependency_overrides[auth.get_current_user] = lambda: {"user_id": "u1", "access_token": "t"}
    limiter.reset()
    test_client = TestClient(backend_server.app, raise_server_exceptions=False)
    test_client.db = db  # type: ignore[attr-defined]
    yield test_client
    backend_server.app.dependency_overrides.clear()


def _get(client, currency):
    return client.get(f"/investments/index-history?currency={currency}", headers={"X-API-KEY": "k"})


def test_endpoint_converts_levels_and_falls(client):
    data = _get(client, "CZK").json()["data"]
    assert data["months"][0] == "2020-01" and len(data["months"]) == 7
    assert data["levels"]["all_world"] == [2500.0, None, 1800.0, None, None, None, 2750.0]
    crashes = {c["key"]: c for c in data["crashes"]}
    # 40 % in dollars, but the dollar rose by a fifth: 2500 -> 1800.
    assert crashes["2020"]["falls"]["sp500"]["fall"] == pytest.approx(0.28)
    assert crashes["2020"]["currency"] == "CZK"
    assert crashes["2022"]["falls"]["sp500"] is None
    assert crashes["2008"]["currency"] == "USD" and set(crashes["2008"]["falls"]) == set(data["levels"])
    assert _get(client, "USD").json()["data"]["crashes"][1]["falls"]["sp500"]["fall"] == pytest.approx(0.4)


def test_endpoint_without_fx_history_or_with_a_bad_currency(client):
    assert _get(client, "XXX").status_code == 400
    client.db.tables["dim_exchange_rates_history"] = []
    data = _get(client, "CZK").json()["data"]
    assert data["months"] == [] and data["crashes"][1]["falls"]["europe"] is None
