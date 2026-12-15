"""
Tests for the OAuth consent proxy (routers/oauth_consent.py): what the consent page gets back,
and that Supabase Auth is called with the user's own token. Supabase is faked at the HTTP level.
"""

import os
import sys
from typing import Any

import httpx
import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend import backend_server  # noqa: E402
from backend.auth.auth import api_key_auth, get_current_user  # noqa: E402
from backend.helper.rate_limiter import limiter  # noqa: E402
from backend.routers import oauth_consent  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

USER = {"user_id": "user-123", "email": "a@example.com", "access_token": "user-jwt"}


class FakeSupabase:
    """Records the requests the router makes and answers with a canned response."""

    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.status = 200
        self.body: Any = {}

    def client(self, *args, **kwargs):
        fake = self

        class _Client:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *exc):
                return False

            async def _send(self, method, url, **kw):
                fake.calls.append({"method": method, "url": url, **kw})
                return httpx.Response(fake.status, json=fake.body, request=httpx.Request(method, url))

            async def get(self, url, **kw):
                return await self._send("GET", url, **kw)

            async def post(self, url, **kw):
                return await self._send("POST", url, **kw)

        return _Client()


@pytest.fixture
def supabase(monkeypatch):
    fake = FakeSupabase()
    monkeypatch.setattr(oauth_consent.httpx, "AsyncClient", fake.client)
    monkeypatch.setattr(oauth_consent.env, "PROJECT_URL", "https://ref.supabase.co")
    monkeypatch.setattr(oauth_consent.env, "ANON_KEY", "anon")
    monkeypatch.setattr(limiter, "enabled", False)
    app = backend_server.app
    app.dependency_overrides[api_key_auth] = lambda: "key"
    app.dependency_overrides[get_current_user] = lambda: USER
    yield fake
    app.dependency_overrides.clear()


@pytest.fixture
def client():
    return TestClient(backend_server.app)


def test_details_are_flattened_for_the_consent_page(supabase, client):
    supabase.body = {
        "authorization_id": "auth_1",
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "client": {"id": "c1", "name": "Claude", "uri": "https://claude.ai", "logo_uri": ""},
        "user": {"id": "user-123", "email": "a@example.com"},
        "scope": "openid email",
    }
    response = client.get("/oauth/authorizations/auth_1")
    assert response.status_code == 200
    assert response.json() == {
        "redirect_url": None,
        "authorization_id": "auth_1",
        "client_name": "Claude",
        "client_uri": "https://claude.ai",
        "client_logo_uri": None,
        "redirect_uri": "https://claude.ai/api/mcp/auth_callback",
        "scopes": ["openid", "email"],
    }
    call = supabase.calls[0]
    assert call["url"] == "https://ref.supabase.co/auth/v1/oauth/authorizations/auth_1"
    assert call["headers"] == {"apikey": "anon", "Authorization": "Bearer user-jwt"}


def test_already_consented_returns_only_the_redirect(supabase, client):
    supabase.body = {"redirect_url": "https://claude.ai/cb?code=xyz"}
    body = client.get("/oauth/authorizations/auth_1").json()
    assert body["redirect_url"] == "https://claude.ai/cb?code=xyz"
    assert body["authorization_id"] is None


@pytest.mark.parametrize("action", ["approve", "deny"])
def test_consent_is_forwarded_and_redirect_returned(supabase, client, action):
    supabase.body = {"redirect_url": f"https://claude.ai/cb?{action}"}
    response = client.post("/oauth/authorizations/auth_1/consent", json={"action": action})
    assert response.status_code == 200
    assert response.json() == {"redirect_url": f"https://claude.ai/cb?{action}"}
    call = supabase.calls[0]
    assert call["url"] == "https://ref.supabase.co/auth/v1/oauth/authorizations/auth_1/consent"
    assert call["json"] == {"action": action}


def test_unknown_action_is_rejected_before_calling_supabase(supabase, client):
    response = client.post("/oauth/authorizations/auth_1/consent", json={"action": "maybe"})
    assert response.status_code == 422
    assert supabase.calls == []


def test_id_cannot_add_path_segments(supabase, client):
    response = client.get("/oauth/authorizations/..%2F..%2Fadmin")
    assert response.status_code in (404, 422)
    assert supabase.calls == []


@pytest.mark.parametrize(("upstream", "expected"), [(404, 404), (400, 404), (403, 403), (500, 502)])
def test_upstream_errors_are_mapped(supabase, client, upstream, expected):
    supabase.status = upstream
    supabase.body = {"msg": "internal detail"}
    response = client.get("/oauth/authorizations/auth_1")
    assert response.status_code == expected
    assert "internal detail" not in response.text
