from urllib.parse import urlsplit

from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette

from ..helper import environment as env
from . import prompts
from .auth import SupabaseTokenVerifier
from .guide import GuideTopic, guide_text
from .tools import (
    analytics,
    categories,
    edit_transactions,
    imports,
    investments,
    lookups,
    merchants,
    planning,
    recurring,
    setup,
    shared_costs,
    transactions,
)
from .tools._common import READ_ONLY

# Sent to the client once, at connection time: context that applies to every tool, so it
# doesn't have to be repeated in each tool's description.
INSTRUCTIONS = """\
Access to the user's personal budgeting data (Budgeting Dashboard): read it, answer questions
about it, and -- when the user asks -- record changes: transactions, accounts, categories,
savings funds, tags, merchants, recurring payments, budgets, shared costs (what friends owe the
user and what the user owes) and investments, and imports of bank statements.

- Amounts are signed: negative = money out, positive = money in, in the account's currency.
  Tools that total amounts take a `currency` (default CZK) and convert with daily rates.
- Category types decide where money counts; exclude-type rows (moves between own accounts,
  starting balances) are neither income nor spending.
- Tools take IDs: look them up with list_categories, list_accounts, list_savings_funds,
  list_tags, list_recurring and search_transactions.
- For totals use summarize_transactions or the overview tools; search_transactions is for
  looking at individual transactions.
- A transaction has a merchant (who was paid: one short name like "Billa", reuse names from
  list_merchants) and a note. Keep notes to a few words or leave them empty; never write
  sentences, and never repeat the merchant, category, amount or date. get_guide('merchants').
- Totals count the user's own part of shared costs, as the app does; balances use the full amount.
- Before creating, changing or deleting anything, say exactly what will change (before and
  after, or the list of what goes) and wait for the user's yes. Never delete to "clean up" on
  your own. A bank statement goes through the import tools (get_guide('import')), not
  create_transactions. get_guide explains merchants, funds, transfers, balances, budgets, shared costs and investments.
"""



def _auth_settings() -> AuthSettings | None:
    """
    OAuth settings when deployed (`MCP_SERVER_URL` set), else None (header mode, see auth.py).

    This server is only the *resource server*. Supabase Auth is the authorization server: it
    registers clients, shows our consent page (/oauth/consent in the frontend) and issues the
    tokens. The SDK uses these settings to
    - serve /.well-known/oauth-protected-resource/mcp, naming Supabase as the authorization server,
    - answer unauthenticated requests with 401 + `WWW-Authenticate: Bearer resource_metadata=...`.
    """
    if not env.MCP_SERVER_URL:
        return None
    return AuthSettings(
        issuer_url=f"{env.PROJECT_URL.rstrip('/')}/auth/v1",  # type: ignore[arg-type]  # pydantic parses str
        resource_server_url=env.MCP_SERVER_URL,  # type: ignore[arg-type]
        # Supabase doesn't bind tokens to a resource (RFC 8707): its tokens carry
        # aud=authenticated, like the app's own. Checking it would reject every token.
        validate_token_resource=False,
    )


AUTH_SETTINGS = _auth_settings()

server = MCPServer(
    "Budgeting Dashboard",
    instructions=INSTRUCTIONS,
    auth=AUTH_SETTINGS,
    token_verifier=SupabaseTokenVerifier() if AUTH_SETTINGS else None,
)


def _transport_security() -> TransportSecuritySettings:
    """
    DNS-rebinding protection: only accept requests whose Host is ours.

    The SDK turns this on by default for localhost only, so a deployed server would answer every
    request with 421 "Invalid Host header". Allow the public host from MCP_SERVER_URL as well.
    """
    allowed_hosts = ["127.0.0.1:*", "localhost:*", "[::1]:*"]
    allowed_origins = ["http://127.0.0.1:*", "http://localhost:*", "http://[::1]:*"]
    if env.MCP_SERVER_URL:
        public = urlsplit(env.MCP_SERVER_URL)
        allowed_hosts.append(public.netloc)
        allowed_origins.append(f"{public.scheme}://{public.netloc}")
    return TransportSecuritySettings(
        enable_dns_rebinding_protection=True,
        allowed_hosts=allowed_hosts,
        allowed_origins=allowed_origins,
    )


def http_app() -> Starlette:
    """
    The ASGI app serving the MCP endpoint at /mcp, to mount on the FastAPI app at "/".

    - stateless: no server-side sessions, every request stands alone. Render can restart or
      put the instance to sleep without breaking connected clients, and all tools are plain
      request/response anyway.
    - json_response: reply with a JSON body instead of an SSE stream; nothing here streams.
    """
    return server.streamable_http_app(
        stateless_http=True,
        json_response=True,
        transport_security=_transport_security(),
    )


categories.register(server)
lookups.register(server)
transactions.register(server)
analytics.register(server)
recurring.register(server)
setup.register(server)
edit_transactions.register(server)
planning.register(server)
merchants.register(server)
shared_costs.register(server)
investments.register(server)
imports.register(server)
prompts.register(server)


@server.tool(annotations=READ_ONLY)
def get_guide(topic: GuideTopic) -> str:
    """
    How Budgeting Dashboard works, for one topic: overview, categories (types and matching),
    merchants (how to fill merchant and notes), funds (savings goals), transfers (between own
    accounts), balances (starting balances), budgets, shared_costs (what others owe), investments,
    import (the steps for importing a statement). Read before recording data.
    """
    return guide_text(topic)

