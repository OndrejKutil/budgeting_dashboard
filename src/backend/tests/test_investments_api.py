"""GET /investments/, /investments/performance and PUT /investments/settings through the real app, with
auth and the database faked: the feature flag, both sources, and the rule for targets."""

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
from backend.routers import investments, trading212  # noqa: E402
from backend.tests.fake_postgrest import FakeDb  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

API_KEY = "test-api-key"
HEADERS = {"X-API-KEY": API_KEY, "Authorization": "Bearer t"}


def _db() -> FakeDb:
    db = FakeDb()
    db.tables["fct_t212_connection"] = [{
        "id_pk": "c1", "user_id_fk": "u1", "cash_flows_backfilled_at": "2026-12-10T10:00:00Z", "account_currency": "CZK",
        "last_synced_at": "2026-12-17T20:00:00Z", "last_sync_status": "ok",
    }]
    db.tables["fct_t212_value_history"] = [
        {"id_pk": f"h{i}", "user_id_fk": "u1", "snapshot_at": f"2026-12-{day:02d}T20:00:00+00:00",
         "total_value": value, "cash_value": 500.0, "realized_pnl": None, "currency": "CZK"}
        for i, (day, value) in enumerate([(14, 30_000.0), (17, 30_500.0)])
    ]
    db.tables["fct_t212_cash_flows"] = [{
        "id_pk": "f1", "user_id_fk": "u1", "type": "DEPOSIT", "amount": 25_000.0, "currency": "CZK",
        "occurred_at": "2026-01-01T10:00:00+00:00",
    }]
    db.tables["fct_t212_positions"] = [{
        "id_pk": "p1", "user_id_fk": "u1", "ticker": "CSPXl_EQ", "quantity": 10.0, "average_price": 2_500.0,
        "current_price": 3_000.0, "market_value": 30_000.0, "unrealised_pnl": 5_000.0, "currency": "CZK",
        "instrument_currency": "CZK", "total_cost": 25_000.0, "fx_impact": 0.0, "synced_at": "x", "isin": "IE00B5BMR087",
    }]
    db.tables["dim_holdings"] = [{
        "holding_id_pk": "m1", "user_id_fk": "u1", "holding_name": "Local brewery", "ticker": None, "currency": "CZK",
        "created_at": "2026-12-15T10:00:00+00:00",
    }]
    db.tables["fct_holding_purchases"] = [{
        "purchase_id_pk": "x1", "holding_id_fk": "m1", "user_id_fk": "u1", "quantity": 10, "price": 900,
        "bought_on": "2025-03-01",
    }]
    db.tables["fct_holding_prices"] = [
        {"holding_id_fk": "m1", "user_id_fk": "u1", "price_date": "2026-12-15", "price": 1_000},
    ]
    return db


@pytest.fixture
def flag():
    return {"on": True}


@pytest.fixture
def db():
    return _db()


@pytest.fixture
def client(monkeypatch, db, flag):
    monkeypatch.setattr(auth, "API_KEY", API_KEY)
    monkeypatch.setattr(investments, "get_db_client", lambda token: db)
    monkeypatch.setattr(investments, "is_feature_enabled", lambda token, key: flag["on"])
    monkeypatch.setattr(trading212, "get_rate", lambda a, b: 1.0)
    monkeypatch.setattr(market_data, "_fx_cache", {})
    monkeypatch.setattr(market_data, "_fx_cache_loaded_at", {})
    backend_server.app.dependency_overrides[auth.get_current_user] = lambda: {"user_id": "u1", "access_token": "t"}
    limiter.reset()
    yield TestClient(backend_server.app, raise_server_exceptions=False)
    backend_server.app.dependency_overrides.clear()
    limiter.reset()


def test_overview_lists_both_sources(client):
    data = client.get("/investments/?currency=CZK", headers=HEADERS).json()["data"]
    assert [holding["key"] for holding in data["holdings"]] == ["t212:CSPXl_EQ", "manual:m1"]
    assert (data["total_value"], data["total_cost"], data["cash"]) == (40_000, 34_000, 500)
    assert data["t212"] == {
        "available": True, "connected": True, "last_synced_at": "2026-12-17T20:00:00Z", "status": "ok",
    }


def test_without_the_feature_only_typed_in_holdings_count(client, flag):
    flag["on"] = False
    data = client.get("/investments/", headers=HEADERS).json()["data"]
    assert [holding["key"] for holding in data["holdings"]] == ["manual:m1"]
    assert data["cash"] == 0
    assert data["t212"]["available"] is False
    assert data["t212"]["connected"] is False
    performance = client.get("/investments/performance?span=all", headers=HEADERS).json()["data"]
    assert performance["value"] == 10_000
    assert performance["net_deposits"] == 9_000


def test_performance_combines_both_sources(client):
    data = client.get("/investments/performance?span=all", headers=HEADERS).json()["data"]
    assert data["net_deposits"] == 34_000
    assert data["total_gain"] == 6_500
    assert data["series"][0] == {
        "date": "2026-12-14", "value": 30_000, "twr_index": 100, "benchmark_index": None, "net_deposits": 25_000, "cash": 500,
    }
    # The typed-in holding came in between the two syncs, so only the 500 is a return.
    assert data["series"][1]["value"] == 40_500
    assert data["series"][1]["twr_index"] == pytest.approx(100 * (1 + 500 / 30_000))


def test_targets_must_add_up_over_everything_held(client, db):
    def save(*items):
        return client.put("/investments/settings", headers=HEADERS, json={"holdings": list(items)})

    assert save({"key": "manual:m1", "target_pct": 40}).status_code == 422
    assert save({"key": "manual:m1", "target_pct": 40}, {"key": "t212:CSPXl_EQ", "target_pct": 60}).status_code == 200
    # "Moves like" alone leaves the targets as they are.
    assert save({"key": "manual:m1", "moves_like": "europe"}).status_code == 200
    saved = {row["holding_key"]: row for row in db.tables["dim_holding_settings"]}
    assert (saved["manual:m1"]["target_pct"], saved["manual:m1"]["moves_like"]) == (40, "europe")
    assert save({"key": "manual:m1", "target_pct": None}).status_code == 422
    assert save({"key": "manual:gone", "target_pct": 100}).status_code == 404


def test_a_database_error_is_a_500_not_an_empty_list(client, db):
    db.missing.add("dim_holdings")
    assert client.get("/investments/", headers=HEADERS).status_code == 500
