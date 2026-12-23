"""Pieces shared by the MCP tools: annotations, the currency parameter, and error handling."""

import logging
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Annotated

import fastapi
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations
from pydantic import Field

from ...helper.exchange_rates import known_currencies
from ..auth import McpUser

logger = logging.getLogger(__name__)

# Hints for the client (readOnlyHint etc. on the wire). openWorldHint=False everywhere: tools touch
# only the user's own data, not the open internet. Clients use them to decide when to ask the user
# before running a tool: read-only tools may run freely, the others ask first.
READ_ONLY = ToolAnnotations(read_only_hint=True, open_world_hint=False)
# Adds data without changing or removing anything that exists.
WRITE = ToolAnnotations(read_only_hint=False, destructive_hint=False, idempotent_hint=False, open_world_hint=False)
# Changes data that exists (editing a transaction, renaming a category). destructiveHint is true
# because the old values are gone, so clients ask first.
EDIT = ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False)
# Removes data (deleting, undoing an import).
DESTRUCTIVE = ToolAnnotations(read_only_hint=False, destructive_hint=True, idempotent_hint=True, open_world_hint=False)

DEFAULT_CURRENCY = "CZK"

Currency = Annotated[
    str,
    Field(
        description="ISO currency code to convert amounts into (e.g. CZK, EUR, USD). "
        "Accounts can hold different currencies; converted totals use daily exchange rates.",
        pattern="^[A-Za-z]{3}$",
    ),
]


def check_currency(currency: str) -> str:
    """
    Upper-case `currency` and reject one with no exchange rates.

    `get_rate` silently falls back to 1.0 for an unknown pair, so a typo like "EUT" would
    otherwise return plausible-looking but wrong totals.
    """
    code = currency.upper()
    known = known_currencies()
    if known and code not in known:
        raise ToolError(f"Unknown currency '{currency}'. Supported: {', '.join(sorted(known))}.")
    return code


@contextmanager
def db_errors(action: str, user: McpUser) -> Iterator[None]:
    """
    Turn an unexpected failure (Supabase down, bad response) into a readable ToolError.

    Without this the model only sees "Error executing tool <name>". The real error is logged
    server-side, never sent to the client. ToolErrors raised inside pass through unchanged.
    """
    try:
        yield
    except ToolError:
        raise
    except Exception as e:
        logger.error(f"MCP tool failed to {action} for user_id: {user.user_id}")
        logger.info(f"Error details: {e}")
        raise ToolError(f"Could not {action} right now; try again shortly.") from e


@contextmanager
def http_errors() -> Iterator[None]:
    """
    Show the user's mistake from shared app code as the tool's error.

    The helpers behind the app's pages refuse bad input with an HTTPException ("The parts add up
    to more than the expense."); its detail is written for the user, so the model gets it as is.
    Put this inside `db_errors`, which would otherwise hide it behind "try again shortly".
    """
    try:
        yield
    except fastapi.HTTPException as e:
        raise ToolError(str(e.detail)) from e
