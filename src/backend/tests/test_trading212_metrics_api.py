"""
GET /trading212/metrics, /trading212/history and POST /market-data/refresh through the real
FastAPI app, with auth and the database faked. Checks the wiring the unit tests can't: query
parameters, schemas, and that a database without this PR's migration still answers.
"""

import os
import sys

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend import backend_server  # noqa: E402
from backend.auth import auth  # noqa: E402
from backend.helper import market_data  # noqa: E402
from backend.helper.rate_limiter import limiter  # noqa: E402
from backend.routers import market_data as market_data_router  # noqa: E402
from backend.routers import trading212  # noqa: E402
from backend.tests.fake_postgrest import FakeDb  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

API_KEY = "test-api-key"
HEADERS = {"X-API-KEY": API_KEY, "Authorization": "Bearer t"}


def _db() -> FakeDb:
    db = FakeDb()
    db.tables["fct_t212_connection"] = [{
        "id_pk": "c1", "user_id_fk": "u1", "cash_flows_backfilled_at": "2026-12-10T10:00:00Z",
        "account_currency": "CZK",
    }]
    db.tables["fct_t212_value_history"] = [
        {"id_pk": f"h{i}", "user_id_fk": "u1", "snapshot_at": f"2026-12-{d:02d}T20:00:00+00:00",
         "total_value": v, "cash_value": 0.0, "realized_pnl": None, "currency": "CZK"}
        for i, (d, v) in enumerate([(14, 10_000.0), (15, 10_200.0), (16, 15_100.0), (17, 15_400.0)])
    ]
    db.tables["fct_t212_cash_flows"] = [
        {"id_pk": "f1", "user_id_fk": "u1", "type": "DEPOSIT", "amount": 10_000.0, "currency": "CZK",
         "occurred_at": "2026-12-01T10:00:00+00:00"},
        {"id_pk": "f2", "user_id_fk": "u1", "type": "DEPOSIT", "amount": 5_000.0, "currency": "CZK",
         "occurred_at": "2026-12-16T10:00:00+00:00"},
    ]
    db.tables["fct_t212_positions"] = [{
        "id_pk": "p1", "user_id_fk": "u1", "ticker": "VWCEd_EQ", "quantity": 10.0, "average_price": 100.0,
        "current_price": 120.0, "market_value": 1200.0, "unrealised_pnl": 4000.0, "currency": "CZK",
        "instrument_currency": "EUR", "total_cost": 25_000.0, "fx_impact": -300.0, "synced_at": "x",
    }]
    db.tables["dim_benchmark_prices"] = [
        {"symbol": "VT", "price_date": "2026-12-11", "close": 100.0, "currency": "USD"},
        {"symbol": "VT", "price_date": "2026-12-17", "close": 104.0, "currency": "USD"},
    ]
    return db


@pytest.fixture
def client(monkeypatch):
    db = _db()
    monkeypatch.setattr(auth, "API_KEY", API_KEY)
    monkeypatch.setattr(trading212, "get_db_client", lambda token: db)
    monkeypatch.setattr(trading212, "_require_feature", lambda token: None)
    monkeypatch.setattr(trading212, "get_rate", lambda a, b: 1.0 if a == b else 25.0)
    monkeypatch.setattr(market_data, "_fx_cache", {})
    monkeypatch.setattr(market_data, "_fx_cache_loaded_at", {})
    backend_server.app.dependency_overrides[auth.get_current_user] = lambda: {
        "user_id": "u1", "access_token": "t",
    }
    limiter.reset()
    test_client = TestClient(backend_server.app, raise_server_exceptions=False)
    test_client.db = db  # type: ignore[attr-defined]
    yield test_client
    backend_server.app.dependency_overrides.clear()
    limiter.reset()


def test_metrics_endpoint(client):
    response = client.get("/trading212/metrics?span=all&base_currency=CZK&tz=Europe/Prague", headers=HEADERS)
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["value"] == 15_400.0
    assert data["net_deposits"] == 15_000.0
    assert data["twr"] == pytest.approx((10_200 / 10_000) * (10_100 / 10_200) * (15_400 / 15_100) - 1)
    assert data["benchmark_key"] == "all_world"
    assert [p["benchmark_index"] for p in data["series"]] == pytest.approx([100.0, 100.0, 100.0, 104.0])
    assert data["gain_split"]["fx"] == -300.0
    assert len(data["benchmarks"]) == 6
    assert data["risk_free_rate"] == 0.04


def test_metrics_endpoint_validates_parameters(client):
    assert client.get("/trading212/metrics?span=5y", headers=HEADERS).status_code == 400
    assert client.get("/trading212/metrics?benchmark=nope", headers=HEADERS).status_code == 400
    assert client.get("/trading212/metrics?tz=Mars/Base", headers=HEADERS).status_code == 400
    assert client.get("/trading212/metrics?risk_free_rate=3", headers=HEADERS).status_code == 422
    ok = client.get("/trading212/metrics?risk_free_rate=0.01", headers=HEADERS)
    assert ok.status_code == 200 and ok.json()["data"]["risk_free_rate"] == 0.01


def test_metrics_endpoint_works_before_the_migration_is_pushed(client):
    client.db.missing = {"dim_benchmark_prices", "dim_exchange_rates_history"}
    for row in client.db.tables["fct_t212_positions"]:
        del row["total_cost"], row["fx_impact"]
    response = client.get("/trading212/metrics?span=all&tz=Europe/Prague", headers=HEADERS)
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["benchmark_return"] is None and data["gain_split"]["fx"] is None
    assert client.get("/trading212/history?span=all&tz=Europe/Prague", headers=HEADERS).status_code == 200


def test_metrics_endpoint_converts_with_daily_rates(client):
    client.db.tables["dim_exchange_rates_history"] = [
        {"rate_date": "2026-12-14", "currency": "CZK", "per_eur": 25.0},
        {"rate_date": "2026-12-16", "currency": "CZK", "per_eur": 24.0},
    ]
    data = client.get("/trading212/metrics?span=all&base_currency=EUR&tz=Europe/Prague", headers=HEADERS).json()["data"]
    assert data["series"][0]["value"] == pytest.approx(400.0)  # 10 000 CZK at 25
    assert data["series"][-1]["value"] == pytest.approx(15_400 / 24)
    history = client.get("/trading212/history?span=all&base_currency=EUR&tz=Europe/Prague", headers=HEADERS).json()["data"]
    assert history["points"][0]["total_value"] == pytest.approx(400.0)
    assert history["points"][-1]["total_value"] == pytest.approx(15_400 / 24)


def test_positions_endpoint_reports_cost_and_contribution(client):
    data = client.get("/trading212/positions?base_currency=CZK", headers=HEADERS).json()["data"]
    position = data["positions"][0]
    assert position["cost_basis"] == 25_000.0
    assert position["fx_impact"] == -300.0
    assert position["unrealised_pnl_pct"] == pytest.approx(16.0)
    assert position["contribution_pct"] == pytest.approx(16.0)


def test_market_data_refresh_needs_the_job_secret(client, monkeypatch):
    monkeypatch.setattr(auth, "T212_SYNC_JOB_SECRET", "s3cret")
    monkeypatch.setattr(market_data_router, "get_service_db_client", lambda: FakeDb())
    monkeypatch.setattr(market_data_router, "refresh_fx_history", lambda db: {"rows": 3, "error": None})
    monkeypatch.setattr(market_data_router, "refresh_benchmark_prices", lambda db: {"rows": 0, "error": "TWELVE_DATA_API_KEY not set"})
    assert client.post("/market-data/refresh", headers={"X-API-KEY": API_KEY}).status_code in (400, 401, 422)
    assert client.post("/market-data/refresh", headers={"X-API-KEY": API_KEY, "X-Job-Secret": "nope"}).status_code == 401
    response = client.post("/market-data/refresh", headers={"X-API-KEY": API_KEY, "X-Job-Secret": "s3cret"})
    assert response.status_code == 200
    assert response.json()["fx_history"]["rows"] == 3


def test_profile_request_validates_the_trading212_settings():
    from backend.schemas.requests import UpdateProfileRequest
    from pydantic import ValidationError

    assert UpdateProfileRequest(t212_benchmark="europe").t212_benchmark == "europe"
    with pytest.raises(ValidationError):
        UpdateProfileRequest(t212_benchmark="nasdaq")
    with pytest.raises(ValidationError):
        UpdateProfileRequest(t212_risk_free_rate=0.9)
    cleared = UpdateProfileRequest(t212_risk_free_rate=None)
    assert cleared.t212_risk_free_rate is None and "t212_risk_free_rate" in cleared.model_fields_set
    assert "t212_risk_free_rate" not in UpdateProfileRequest(currency="EUR").model_fields_set
