"""
Authentication for MCP tools.

MCP tool calls don't go through FastAPI's dependency injection, so `Depends(get_current_user)`
is not available inside a tool. Instead a tool takes a `ctx: Context` parameter (injected by the
SDK, hidden from the tool's input schema) and calls `get_mcp_user(ctx)` to get the caller.

Two modes, chosen by `MCP_SERVER_URL` (see `server.py`):

- OAuth (deployed): Supabase Auth is the OAuth 2.1 authorization server. The SDK's bearer-auth
  middleware runs `SupabaseTokenVerifier` on every HTTP request and answers 401 + a pointer to
  the protected-resource metadata when the token is missing or invalid; that 401 is what makes
  an MCP client (Claude) start the OAuth flow. By the time a tool runs, the token is verified and
  available from `get_access_token()`.
- Header (local development): no middleware. The client sends the app's own access token as
  `Authorization: Bearer <jwt>` and `get_mcp_user` verifies it itself.

Either way the token is a Supabase JWT, verified with the same code as the REST API, and it's
what the tools pass to `get_db_client` so RLS scopes every query to its user.
"""

import logging
import time
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import anyio
import jwt
from mcp.server.auth.middleware.auth_context import get_access_token
from mcp.server.auth.provider import AccessToken
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError

from ..auth.auth import bearer_token, decode_access_token

logger = logging.getLogger(__name__)

# `client_id` for tokens that weren't issued through the OAuth server: the app's own session
# tokens (header mode, or pasted into a client by hand). OAuth tokens carry the registered
# client's id in their `client_id` claim.
FIRST_PARTY_CLIENT_ID = "budgeting-dashboard"


@dataclass(frozen=True)
class McpUser:
    """The authenticated caller of an MCP tool."""

    user_id: str
    email: str | None
    # The raw JWT, for `get_db_client(user.access_token)` so Supabase RLS scopes every query.
    access_token: str


class SupabaseTokenVerifier:
    """
    `TokenVerifier` for the SDK's bearer-auth middleware (OAuth mode).

    Returning `None` makes the middleware answer 401 with a `WWW-Authenticate` header that points
    at the protected-resource metadata, which tells the client where to get a new token.
    """

    async def verify_token(self, token: str) -> AccessToken | None:
        try:
            # decode_access_token may fetch the JWKS (blocking HTTP): keep it off the event loop.
            claims = await anyio.to_thread.run_sync(decode_access_token, token)
        except jwt.ExpiredSignatureError:
            logger.info("MCP request with expired access token")
            return None
        except jwt.PyJWTError as e:
            # Includes an unreachable JWKS: the client then retries with its token, or re-auths.
            logger.warning(f"MCP request with unverifiable access token: {e}")
            return None

        subject = claims.get("sub")
        if not subject:
            logger.warning("MCP request with access token without subject")
            return None

        scope = claims.get("scope")
        return AccessToken(
            token=token,
            client_id=str(claims.get("client_id") or FIRST_PARTY_CLIENT_ID),
            scopes=scope.split() if isinstance(scope, str) else [],
            expires_at=int(claims["exp"]) if "exp" in claims else None,
            subject=str(subject),
            claims=claims,
        )


def _user_from_claims(claims: Mapping[str, Any], access_token: str) -> McpUser:
    user_id = claims.get("sub")
    if not user_id:
        raise ToolError("Invalid access token: no subject.")
    email = claims.get("email")
    return McpUser(user_id=str(user_id), email=email if isinstance(email, str) else None, access_token=access_token)


def user_from_headers(headers: Mapping[str, str] | None) -> McpUser:
    """
    Verify the Bearer token in `headers` and return the user it belongs to (header mode).

    Raises `ToolError`, which the SDK turns into a tool result with `isError: true` and this
    message — the model sees *why* the call failed instead of a generic internal error.
    """
    authorization = headers.get("authorization") if headers is not None else None
    if not authorization:
        raise ToolError("Not authenticated: send 'Authorization: Bearer <access token>'.")

    access_token = bearer_token(authorization)

    try:
        claims = decode_access_token(access_token)
    except jwt.ExpiredSignatureError:
        logger.info("MCP call with expired access token")
        raise ToolError("Access token expired: get a fresh token and reconnect.")
    except jwt.PyJWKClientConnectionError as e:
        logger.error(f"Could not fetch Supabase JWKS: {e}")
        raise ToolError("Could not verify the access token right now; try again shortly.")
    except jwt.PyJWTError as e:
        logger.warning("MCP call with invalid access token")
        logger.info(f"Error details: {e}")
        raise ToolError("Invalid access token.")

    return _user_from_claims(claims, access_token)


def get_mcp_user(ctx: Context) -> McpUser:
    """Authenticate the caller of the current tool call. Use as `user = get_mcp_user(ctx)`."""
    token = get_access_token()
    if token is not None:
        # OAuth mode: the middleware already verified this request's token. A long-lived
        # session can outlive it, though, so check expiry again before using it for queries.
        if token.expires_at is not None and token.expires_at < time.time():
            raise ToolError("Access token expired: reconnect to get a fresh one.")
        return _user_from_claims(token.claims or {}, token.token)
    return user_from_headers(ctx.headers)
