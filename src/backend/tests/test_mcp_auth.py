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
