"""
Endpoint-level tests for the developer error alerts: the unhandled-500 handler and POST
/client-errors. ntfy itself is faked; what matters is what gets sent, how often, and that the
HTTP response is unaffected.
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
from backend.helper import notifications  # noqa: E402
from backend.helper.rate_limiter import limiter  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

API_KEY = "test-api-key"
HEADERS = {"X-API-KEY": API_KEY}


@backend_server.app.get("/__test_boom/{item_id}")
async def _boom(item_id: int):
    raise KeyError("amount")


# The MCP app is mounted at "/" as the app's last route and catches every path nothing earlier
# matched, so a route added after import would sit behind it and 404. Move it to the front.
_routes = backend_server.app.router.routes
_routes.insert(0, _routes.pop())


@pytest.fixture
def client(monkeypatch):
    sent: list[tuple[tuple, dict]] = []

    def fake_send(*args, **kwargs) -> bool:
        sent.append((args, kwargs))
        return True

    monkeypatch.setattr(auth, "API_KEY", API_KEY)
    monkeypatch.setattr(notifications, "send_ntfy", fake_send)
    notifications.reset_error_alert_cooldown()
    limiter.reset()
    # raise_server_exceptions=False so the 500 handler's response is what the test sees.
    test_client = TestClient(backend_server.app, raise_server_exceptions=False)
    test_client.sent = sent  # type: ignore[attr-defined]
    yield test_client
    notifications.reset_error_alert_cooldown()
    limiter.reset()


def test_500_sends_alert_with_route_template(client):
    response = client.get("/__test_boom/42?secret=hunter2")
    assert response.status_code == 500
    assert response.json()["error_id"]
    assert len(client.sent) == 1
    message = client.sent[0][0][1]
    assert message.startswith("500 on GET /__test_boom/{item_id}: KeyError: 'amount'")
    assert response.json()["error_id"] in message
    assert "hunter2" not in message and "42" not in message


def test_500_alert_cooldown_ignores_path_ids(client):
    client.get("/__test_boom/1")
    client.get("/__test_boom/2")
    assert len(client.sent) == 1


def test_500_response_unchanged_when_ntfy_fails(client, monkeypatch):
    def boom(*a, **k):
        raise RuntimeError("ntfy down")

    # send_ntfy never raises in production; even if the alert path did, the response is already out.
    monkeypatch.setattr(notifications, "send_ntfy", boom)
    response = client.get("/__test_boom/1")
    assert response.status_code == 500
    assert response.json()["detail"] == "Something went wrong on our end."


def test_client_error_is_forwarded(client):
    response = client.post(
        "/client-errors/",
        json={"message": "Cannot read properties of undefined", "page": "/dashboard?token=abc", "app_version": "1.2.3"},
        headers=HEADERS,
    )
    assert response.status_code == 200
    assert response.json()["success"] is True
    assert len(client.sent) == 1
    message = client.sent[0][0][1]
    assert message == "Cannot read properties of undefined on /dashboard"


def test_client_error_dedupes_same_message(client):
    body = {"message": "Same crash"}
    client.post("/client-errors/", json=body, headers=HEADERS)
    client.post("/client-errors/", json=body, headers=HEADERS)
    assert len(client.sent) == 1


def test_client_error_truncates_long_fields(client):
    response = client.post(
        "/client-errors/", json={"message": "m" * 5000, "stack": "s" * 5000}, headers=HEADERS
    )
    assert response.status_code == 200
    assert len(client.sent[0][0][1]) < 300


def test_client_error_requires_api_key(client):
    assert client.post("/client-errors/", json={"message": "x"}).status_code == 400
    assert client.post("/client-errors/", json={"message": "x"}, headers={"X-API-KEY": "wrong"}).status_code == 401
    assert client.sent == []


def test_client_error_rejects_empty_message(client):
    assert client.post("/client-errors/", json={"message": ""}, headers=HEADERS).status_code == 422


def test_client_error_is_rate_limited(client):
    statuses = [
        client.post("/client-errors/", json={"message": f"m{i}"}, headers=HEADERS).status_code for i in range(12)
    ]
    assert statuses[:10] == [200] * 10
    assert 429 in statuses[10:]
