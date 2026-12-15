"""
Authentication for MCP tools.

MCP tool calls don't go through FastAPI's dependency injection, so `Depends(get_current_user)`
is not available inside a tool. Instead a tool takes a `ctx: Context` parameter (injected by the
SDK, hidden from the tool's input schema) and calls `get_mcp_user(ctx)` to get the caller.

Phase 1: the client sends the app's own Supabase access token as `Authorization: Bearer <jwt>`.
The token is *verified* (signature + expiry) with the same code as the REST API — request
headers are client-supplied, so they are never trusted as an identity on their own.
"""

import logging
from collections.abc import Mapping
from dataclasses import dataclass

import jwt
from mcp.server.mcpserver import Context
from mcp.server.mcpserver.exceptions import ToolError

from ..auth.auth import bearer_token, decode_access_token

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class McpUser:
    """The authenticated caller of an MCP tool."""

    user_id: str
    email: str | None
    # The raw JWT, for `get_db_client(user.access_token)` so Supabase RLS scopes every query.
    access_token: str


def user_from_headers(headers: Mapping[str, str] | None) -> McpUser:
    """
    Verify the Bearer token in `headers` and return the user it belongs to.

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
    except jwt.InvalidTokenError as e:
        logger.warning("MCP call with invalid access token")
        logger.info(f"Error details: {e}")
        raise ToolError("Invalid access token.")

    user_id = claims.get("sub")
    if not user_id:
        raise ToolError("Invalid access token: no subject.")

    return McpUser(user_id=user_id, email=claims.get("email"), access_token=access_token)


def get_mcp_user(ctx: Context) -> McpUser:
    """Authenticate the caller of the current tool call. Use as `user = get_mcp_user(ctx)`."""
    return user_from_headers(ctx.headers)
