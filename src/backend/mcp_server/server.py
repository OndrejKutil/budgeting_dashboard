from urllib.parse import urlsplit

from mcp.server.auth.settings import AuthSettings
from mcp.server.mcpserver import MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from starlette.applications import Starlette

from ..helper import environment as env
from .auth import SupabaseTokenVerifier
from .tools import analytics, categories, lookups, recurring, transactions, whoami

# Sent to the client once, at connection time: context that applies to every tool, so it
# doesn't have to be repeated in each tool's description.
INSTRUCTIONS = """\
Read-only access to the user's personal budgeting data (Budgeting Dashboard).

- Amounts on transactions are signed: negative = money out, positive = money in.
- Each account has its own currency. Tools that total or compare amounts take a `currency`
  (default CZK) and convert with daily exchange rates.
- Categories have a type (income, expense, saving, transfer, investment, exclude). Transfers
  and 'exclude' are movements between the user's own accounts, not real spending.
- Filters take IDs: look them up with list_categories, list_accounts, list_savings_funds and
  list_tags first.
- For totals and breakdowns use summarize_transactions or the overview tools; use
  search_transactions only to look at individual transactions.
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


whoami.register(server)
categories.register(server)
lookups.register(server)
transactions.register(server)
analytics.register(server)
recurring.register(server)


@server.tool()
def ping() -> str:
    return "pong"
