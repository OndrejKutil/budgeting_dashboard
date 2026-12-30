"""The Modeling tab: the calculations, the Yahoo answer parsing, then the endpoints with fakes."""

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
from backend.helper import market_data, modeling, modeling_service, stock_prices  # noqa: E402
from backend.helper.rate_limiter import limiter  # noqa: E402
from backend.routers import investment_scenarios  # noqa: E402
from backend.schemas.investments import InvestmentHolding, InvestmentsData, InvestmentsT212  # noqa: E402
from backend.tests.fake_postgrest import FakeDb  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

D = datetime.date


def months(count, year=2020):
    return [(year + i // 12, i % 12 + 1) for i in range(count)]


def levels(*prices, year=2020):
    return dict(zip(months(len(prices), year), prices, strict=True))


def test_common_period_is_cut_by_the_youngest_stock():
    old = dict.fromkeys(months(48, 2017), 1.0)
    young = dict.fromkeys(months(12, 2020), 1.0)
    period = modeling.common_period({"OLD": old, "NEW": young}, years=3)
    assert period.months == months(12, 2020)
    assert period.limited_by == "NEW"
    assert modeling.common_period({"OLD": old}, years=1).months == months(48, 2017)[-13:]
    with pytest.raises(modeling.NotEnoughHistory):
        modeling.common_period({"ONE": {(2020, 1): 1.0}}, years=1)


def test_all_at_once_is_held_and_missing_months_keep_the_last_price():
    a = levels(10.0, 20.0, 10.0, 30.0)
    b = {(2020, 1): 5.0, (2020, 4): 5.0}
    out = modeling.simulate([(100.0, a), (100.0, b)], months(4), monthly=False)
    assert out.values == [200.0, 300.0, 200.0, 400.0]
    assert out.paid == 200.0
    assert out.worst_fall == pytest.approx(1 / 3)
    assert out.yearly_return is None


def test_monthly_buys_at_every_month_but_the_last():
    out = modeling.simulate([(300.0, levels(10.0, 5.0, 20.0, 20.0))], months(4), monthly=True)
    # 100 buys 10, then 20, then 5 pieces.
    assert out.values == [100.0, 150.0, 700.0, 700.0]
    assert out.worst_fall == 0.5


@pytest.mark.parametrize("monthly", [False, True])
def test_savings_grow_at_the_given_rate(monthly):
    period = months(25)
    out = modeling.simulate([(2400.0, modeling.savings_levels(period, 0.04))], period, monthly)
    assert out.yearly_return == pytest.approx(0.04, abs=1e-6)
    assert out.worst_fall == 0.0


def chart(currency, rows):
    stamps = [int(datetime.datetime(y, m, 1, tzinfo=datetime.UTC).timestamp()) - 3600 for y, m, _ in rows]
    return {"chart": {"result": [{
        "meta": {"currency": currency, "gmtoffset": 3600, "longName": "Test plc"},
        "timestamp": stamps,
        "indicators": {"adjclose": [{"adjclose": [price for *_, price in rows]}]},
    }]}}


def test_parse_chart_turns_pence_into_pounds_and_dates_months_at_their_end():
    found = stock_prices.parse_chart("X.L", chart("GBp", [(2026, 1, 250.0), (2026, 2, None), (2026, 3, 300.0)]),
                                     today=D(2026, 3, 10))
    assert found.currency == "GBP" and found.name == "Test plc"
    assert found.prices == [(D(2026, 1, 31), 2.5), (D(2026, 3, 10), 3.0)]
    with pytest.raises(stock_prices.UnknownSymbol):
        stock_prices.parse_chart("X", {"chart": {"result": None}}, D(2026, 1, 1))


def holding(key, ticker, value, source="manual"):
    return InvestmentHolding(
        key=key, source=source, name=ticker, ticker=ticker, quantity=1, price=value, value=value, cost=value,
        gain=0, moves_like="all_world",
    )


@pytest.mark.parametrize("key,ticker,source,expected", [
    ("t212:VWCEd_EQ", "VWCE", "t212", ["VWCE.DE"]),
    ("t212:BRK.B_US_EQ", "BRK.B", "t212", ["BRK-B"]),
    ("t212:VUAAl_EQ", "VUAA", "t212", ["VUAA.L"]),
    ("manual:1", "VWCE.DE", "manual", ["VWCE.DE"]),
    ("manual:1", "My pension", "manual", []),
])
def test_price_symbols(key, ticker, source, expected):
    assert modeling_service.price_symbols(holding(key, ticker, 1.0, source)) == expected


def test_parse_chart_keeps_the_month_across_a_clock_change():
    # New York in winter (-5 h): a summer bar's midnight is 04:00 UTC, not 05:00.
    data = chart("USD", [(2026, 7, 10.0), (2026, 8, 11.0)])
    data["chart"]["result"][0]["meta"]["gmtoffset"] = -18000
    data["chart"]["result"][0]["timestamp"] = [
        int(datetime.datetime(2026, month, 1, 4, tzinfo=datetime.UTC).timestamp()) for month in (7, 8)
    ]
    found = stock_prices.parse_chart("X", data, today=D(2026, 9, 1))
    assert [day for day, _ in found.prices] == [D(2026, 7, 31), D(2026, 8, 31)]


HEADERS = {"X-API-KEY": "test", "Authorization": "Bearer test"}


@pytest.fixture
def client(monkeypatch):
    days = [D(2024, 1, 31), D(2025, 1, 31), D(2026, 1, 31)]
    db = FakeDb()
    db.tables = {
        market_data.BENCHMARK_PRICES_TABLE: [
            {"symbol": "VT", "price_date": day.isoformat(), "close": close, "currency": "USD"}
            for day, close in zip(days, [100.0, 110.0, 121.0], strict=True)
        ],
        market_data.FX_HISTORY_TABLE: [
            {"rate_date": "2024-01-02", "currency": "USD", "per_eur": 1.0},
            {"rate_date": "2024-01-02", "currency": "CZK", "per_eur": 25.0},
        ],
    }
    market_data._fx_cache.clear()
    market_data._fx_cache_loaded_at.clear()

    def history(symbol):
        if symbol == "NOPE":
            raise stock_prices.UnknownSymbol()
        currency = "JPY" if symbol == "7203.T" else "USD"
        prices = list(zip(days, [10.0, 10.0, 20.0], strict=True))
        if symbol == "NEW":
            prices = prices[1:]
        if symbol in ("FLAT.DE", "FLAT"):
            if symbol == "FLAT":
                raise stock_prices.UnknownSymbol()
            prices = [(day, 5.0) for day in days]
        return stock_prices.PriceHistory(symbol, symbol, currency, prices)

    owned = [holding("manual:1", "FLAT", 300.0), holding("manual:2", "NEW", 100.0), holding("manual:3", "My pension", 50.0)]
    overview = InvestmentsData(
        currency="CZK", total_value=450, cash=0, total_cost=450, holdings=owned,
        t212=InvestmentsT212(available=False, connected=False),
    )
    monkeypatch.setattr(investment_scenarios, "_load_overview", lambda *_: overview)

    monkeypatch.setattr(stock_prices, "history", history)
    monkeypatch.setattr(investment_scenarios, "get_db_client", lambda _token: db)
    monkeypatch.setattr(investment_scenarios, "is_feature_enabled", lambda _token, _key: True)
    app = backend_server.app
    app.dependency_overrides[auth.api_key_auth] = lambda: "test"
    app.dependency_overrides[auth.get_current_user] = lambda: {"user_id": "u", "access_token": "t"}
    limiter.enabled = False
    yield TestClient(app)
    limiter.enabled = True
    app.dependency_overrides.clear()


def model(client, symbol="AAPL", **extra):
    body = {"items": [{"symbol": symbol, "amount": 1000}], "years": 2, "currency": "CZK", **extra}
    return client.post("/investments/model", json=body, headers=HEADERS)


def test_model_endpoint(client):
    response = model(client, "aapl")
    assert response.status_code == 200, response.text
    data = response.json()["data"]
    assert data["months"][0] == "2024-01" and data["months"][-1] == "2026-01"
    assert data["idea"]["values"][-1] == 2000.0
    # The portfolio is what has prices since the start: the young and the unpriced holding are out.
    assert data["portfolio"]["values"][-1] == 1000.0
    assert data["left_out"] == ["My pension", "NEW"]
    assert data["all_world"]["values"][-1] == 1210.0
    assert data["savings_rate"] == 0.04
    assert data["savings"]["values"][-1] == pytest.approx(1081.6)


def test_model_endpoint_errors(client):
    assert model(client, "NOPE").status_code == 404
    assert model(client, "7203.T").status_code == 422
    assert model(client, "../x").status_code == 422
    assert model(client, years=11).status_code == 422


def test_stock_search_endpoint(client, monkeypatch):
    monkeypatch.setattr(stock_prices, "search", lambda q: [stock_prices.SearchResult("AAPL", "Apple", "NASDAQ", "stock")])
    data = client.get("/investments/stock-search?q=apple", headers=HEADERS).json()["data"]
    assert data == [{"symbol": "AAPL", "name": "Apple", "exchange": "NASDAQ", "type": "stock"}]


def test_market_data_needs_the_feature(client, monkeypatch):
    monkeypatch.setattr(investment_scenarios, "is_feature_enabled", lambda _token, _key: False)
    monkeypatch.setattr(stock_prices, "search", lambda q: pytest.fail("Yahoo must not be asked"))
    assert model(client).status_code == 403
    assert client.get("/investments/stock-search?q=apple", headers=HEADERS).status_code == 403
    assert client.get("/investments/index-history?currency=CZK", headers=HEADERS).status_code == 403
