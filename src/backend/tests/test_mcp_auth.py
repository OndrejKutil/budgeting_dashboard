"""Tests for MCP tool authentication (mcp_server/auth.py): Bearer token -> verified McpUser."""

import os
import sys
import time

import jwt
import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.auth import auth  # noqa: E402
from backend.mcp_server.auth import McpUser, user_from_headers  # noqa: E402
from mcp.server.mcpserver.exceptions import ToolError  # noqa: E402
from starlette.datastructures import Headers  # noqa: E402

SECRET = "test-jwt-secret-that-is-long-enough-for-hs256"


@pytest.fixture(autouse=True)
def _jwt_secret(monkeypatch):
    monkeypatch.setattr(auth, "SUPABASE_JWT_SECRET", SECRET)


def _token(secret: str = SECRET, expires_in: int = 3600, **claims) -> str:
    payload = {"sub": "user-123", "email": "a@example.com", "exp": int(time.time()) + expires_in}
    payload.update(claims)
    return jwt.encode(payload, secret, algorithm="HS256")


def test_valid_token_returns_user():
    token = _token()
    user = user_from_headers({"authorization": f"Bearer {token}"})
    assert user == McpUser(user_id="user-123", email="a@example.com", access_token=token)


def test_header_lookup_is_case_insensitive_on_real_http_headers():
    # Over HTTP, ctx.headers is Starlette's case-insensitive Headers, as here.
    token = _token()
    user = user_from_headers(Headers({"Authorization": f"Bearer {token}"}))
    assert user.user_id == "user-123"


@pytest.mark.parametrize("headers", [None, {}, {"authorization": ""}])
def test_missing_header_is_rejected(headers):
    with pytest.raises(ToolError, match="Not authenticated"):
        user_from_headers(headers)


def test_expired_token_is_rejected():
    with pytest.raises(ToolError, match="expired"):
        user_from_headers({"authorization": f"Bearer {_token(expires_in=-60)}"})


def test_token_signed_with_other_secret_is_rejected():
    forged = _token(secret="some-other-secret-that-is-long-enough-too")
    with pytest.raises(ToolError, match="Invalid access token"):
        user_from_headers({"authorization": f"Bearer {forged}"})


def test_garbage_token_is_rejected():
    with pytest.raises(ToolError, match="Invalid access token"):
        user_from_headers({"authorization": "Bearer not-a-jwt"})


def test_token_without_subject_is_rejected():
    with pytest.raises(ToolError, match="no subject"):
        user_from_headers({"authorization": f"Bearer {_token(sub='')}"})


# ================================================================================================
#                       Asymmetric (JWT signing keys) tokens, via the JWKS
# ================================================================================================

import asyncio  # noqa: E402

from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402

EC_KEY = ec.generate_private_key(ec.SECP256R1())


class _FakeJwksClient:
    """Stands in for PyJWKClient: hands out our test key's public half, as Supabase's JWKS would."""

    def __init__(self, error: Exception | None = None):
        self.error = error

    def get_signing_key_from_jwt(self, token):
        if self.error:
            raise self.error
        return jwt.PyJWK.from_dict(
            {**jwt.algorithms.ECAlgorithm.to_jwk(EC_KEY.public_key(), as_dict=True), "kid": "k1", "alg": "ES256"}
        )


def _es256_token(expires_in: int = 3600, **claims) -> str:
    payload = {"sub": "user-123", "email": "a@example.com", "exp": int(time.time()) + expires_in}
    payload.update(claims)
    return jwt.encode(payload, EC_KEY, algorithm="ES256", headers={"kid": "k1"})


@pytest.fixture
def jwks(monkeypatch):
    fake = _FakeJwksClient()
    monkeypatch.setattr(auth, "_get_jwks_client", lambda: fake)
    return fake


def test_es256_token_verifies_against_jwks(jwks):
    token = _es256_token()
    assert user_from_headers({"authorization": f"Bearer {token}"}).user_id == "user-123"


def test_hs256_still_verifies_after_rotation(jwks):
    # Tokens issued before the switch to signing keys stay valid until they expire.
    assert user_from_headers({"authorization": f"Bearer {_token()}"}).user_id == "user-123"


def test_es256_token_signed_with_other_key_is_rejected(jwks):
    other = ec.generate_private_key(ec.SECP256R1())
    forged = jwt.encode({"sub": "user-123", "exp": int(time.time()) + 60}, other, algorithm="ES256")
    with pytest.raises(ToolError, match="Invalid access token"):
        user_from_headers({"authorization": f"Bearer {forged}"})


def test_unsigned_token_is_rejected(jwks):
    unsigned = jwt.encode({"sub": "user-123", "exp": int(time.time()) + 60}, None, algorithm="none")  # type: ignore[arg-type]
    with pytest.raises(ToolError, match="Invalid access token"):
        user_from_headers({"authorization": f"Bearer {unsigned}"})


def test_unknown_key_id_is_rejected(monkeypatch):
    fake = _FakeJwksClient(error=jwt.PyJWKClientError("Unable to find a signing key"))
    monkeypatch.setattr(auth, "_get_jwks_client", lambda: fake)
    with pytest.raises(ToolError, match="Invalid access token"):
        user_from_headers({"authorization": f"Bearer {_es256_token()}"})


def test_unreachable_jwks_is_reported_as_outage_not_bad_token(monkeypatch):
    fake = _FakeJwksClient(error=jwt.PyJWKClientConnectionError("timed out"))
    monkeypatch.setattr(auth, "_get_jwks_client", lambda: fake)
    with pytest.raises(ToolError, match="try again shortly"):
        user_from_headers({"authorization": f"Bearer {_es256_token()}"})


def test_rest_api_maps_unreachable_jwks_to_503(monkeypatch):
    from fastapi import HTTPException

    fake = _FakeJwksClient(error=jwt.PyJWKClientConnectionError("timed out"))
    monkeypatch.setattr(auth, "_get_jwks_client", lambda: fake)
    with pytest.raises(HTTPException) as e:
        asyncio.run(auth.get_current_user(f"Bearer {_es256_token()}"))
    assert e.value.status_code == 503


# ================================================================================================
#                       OAuth mode: the SDK's bearer middleware + our verifier
# ================================================================================================

from backend.mcp_server import auth as mcp_auth  # noqa: E402
from backend.mcp_server.auth import SupabaseTokenVerifier  # noqa: E402


def test_verifier_accepts_oauth_token_and_reads_client(jwks):
    token = _es256_token(client_id="claude-client", scope="openid email")
    access = asyncio.run(SupabaseTokenVerifier().verify_token(token))
    assert access is not None
    assert (access.client_id, access.subject, access.scopes) == ("claude-client", "user-123", ["openid", "email"])


def test_verifier_labels_first_party_tokens(jwks):
    access = asyncio.run(SupabaseTokenVerifier().verify_token(_token()))
    assert access is not None and access.client_id == mcp_auth.FIRST_PARTY_CLIENT_ID


@pytest.mark.parametrize("bad", ["not-a-jwt", "expired", "no-subject"])
def test_verifier_returns_none_for_bad_tokens(jwks, bad):
    token = {"not-a-jwt": "not-a-jwt", "expired": _token(expires_in=-60), "no-subject": _token(sub="")}[bad]
    assert asyncio.run(SupabaseTokenVerifier().verify_token(token)) is None


def _oauth_app(monkeypatch, public_url="https://api.example.com/mcp"):
    """A fresh MCP app configured as when deployed (MCP_SERVER_URL set)."""
    from backend.mcp_server import server as server_module
    from mcp.server.mcpserver import Context, MCPServer

    monkeypatch.setattr(server_module.env, "MCP_SERVER_URL", public_url)
    monkeypatch.setattr(server_module.env, "PROJECT_URL", "https://ref.supabase.co")
    settings = server_module._auth_settings()
    app_server = MCPServer("test", auth=settings, token_verifier=SupabaseTokenVerifier())
    monkeypatch.setattr(server_module, "server", app_server)

    @app_server.tool()
    def who(ctx: Context) -> str:
        return str(mcp_auth.get_mcp_user(ctx).user_id)

    return server_module.http_app(), app_server


def _mcp_post(client, token=None, host="api.example.com"):
    headers = {"host": host, "accept": "application/json, text/event-stream", "content-type": "application/json"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "who", "arguments": {}}}
    return client.post("/mcp", json=body, headers=headers)


def test_oauth_mode_end_to_end(monkeypatch, jwks):
    from starlette.testclient import TestClient

    app, app_server = _oauth_app(monkeypatch)
    with TestClient(app, base_url="https://api.example.com") as client:
        # Discovery: the metadata names Supabase Auth as the authorization server.
        meta = client.get("/.well-known/oauth-protected-resource/mcp", headers={"host": "api.example.com"}).json()
        assert meta["resource"] == "https://api.example.com/mcp"
        assert meta["authorization_servers"] == ["https://ref.supabase.co/auth/v1"]

        # No token: 401 pointing at that metadata, which is what starts the client's OAuth flow.
        unauth = _mcp_post(client)
        assert unauth.status_code == 401
        assert "resource_metadata=" in unauth.headers["www-authenticate"]

        # A Supabase OAuth token: the tool runs as that user.
        ok = _mcp_post(client, _es256_token(client_id="claude-client"))
        assert ok.status_code == 200, ok.text
        assert ok.json()["result"]["content"][0]["text"] == "user-123"


def test_public_host_is_allowed_and_others_are_not(monkeypatch, jwks):
    from starlette.testclient import TestClient

    app, _ = _oauth_app(monkeypatch)
    with TestClient(app, base_url="https://api.example.com") as client:
        assert _mcp_post(client, _token(), host="api.example.com").status_code == 200
        assert _mcp_post(client, _token(), host="evil.example.net").status_code == 421


def test_without_public_url_there_is_no_oauth(monkeypatch):
    from backend.mcp_server import server as server_module

    monkeypatch.setattr(server_module.env, "MCP_SERVER_URL", "")
    assert server_module._auth_settings() is None
