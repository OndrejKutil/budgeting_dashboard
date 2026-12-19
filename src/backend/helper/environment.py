import os

from dotenv import load_dotenv

load_dotenv()

FRONTEND_URL : list[str] = [url.strip() for url in os.getenv("FRONTEND_URL", "").split(",") if url.strip()]
DEVELOPMENT_MODE : bool = bool(os.getenv("DEVELOPMENT_MODE")) if os.getenv("DEVELOPMENT_MODE") else False
API_KEY : str = str(os.getenv("API_KEY")) if os.getenv("API_KEY") else ""
ADMIN_KEY : str = str(os.getenv("ADMIN_KEY")) if os.getenv("ADMIN_KEY") else ""

SUPABASE_JWT_SECRET : str = str(os.getenv("SUPABASE_JWT_SECRET")) if os.getenv("SUPABASE_JWT_SECRET") else ""
PROJECT_URL : str = str(os.getenv("PROJECT_URL")) if os.getenv("PROJECT_URL") else ""
ANON_KEY : str = str(os.getenv("ANON_KEY")) if os.getenv("ANON_KEY") else ""
SERVICE_ROLE_KEY : str = str(os.getenv("SERVICE_ROLE_KEY")) if os.getenv("SERVICE_ROLE_KEY") else ""

# Public URL of the MCP endpoint, e.g. https://api.example.com/mcp. Setting it turns on OAuth for
# the MCP server (Supabase Auth is the authorization server) and allows that host past the MCP
# transport's Host-header check. Empty = local development: no OAuth, the client sends the app's
# own access token as a Bearer header, and only localhost is accepted.
MCP_SERVER_URL : str = str(os.getenv("MCP_SERVER_URL")).strip().rstrip("/") if os.getenv("MCP_SERVER_URL") else ""

# Inference provider for screenshot import. Provider-agnostic on purpose — no SDK is committed,
# so these are whatever the chosen provider needs (httpx is already a dependency for REST calls).
INFERENCE_API_KEY : str = str(os.getenv("INFERENCE_API_KEY")) if os.getenv("INFERENCE_API_KEY") else ""
INFERENCE_MODEL : str = str(os.getenv("INFERENCE_MODEL")) if os.getenv("INFERENCE_MODEL") else ""
REASONING_MODEL : str = str(os.getenv("REASONING_MODEL")) if os.getenv("REASONING_MODEL") else ""

# Trading212 integration. T212_ENCRYPTION_KEY encrypts a connected user's T212 API key+secret
# at rest (see helper/trading212_crypto.py) — generate with Fernet.generate_key(). Rotating it
# invalidates every stored connection (users would need to reconnect).
# T212_SYNC_JOB_SECRET authenticates the unattended Pi cron jobs (POST /trading212/sync-all and
# POST /recurring/post-due; the name predates the second one), kept separate from ADMIN_KEY so a
# leaked Pi secret can't be replayed against admin endpoints.
T212_ENCRYPTION_KEY : str = str(os.getenv("T212_ENCRYPTION_KEY")) if os.getenv("T212_ENCRYPTION_KEY") else ""
T212_SYNC_JOB_SECRET : str = str(os.getenv("T212_SYNC_JOB_SECRET")) if os.getenv("T212_SYNC_JOB_SECRET") else ""

# ntfy push notifications for operational alerts (e.g. the inference provider retiring a model).
# Empty NTFY_TOPIC_URL disables them. NTFY_TOKEN is only needed for a protected topic.
NTFY_TOPIC_URL : str = str(os.getenv("NTFY_TOPIC_URL")).strip() if os.getenv("NTFY_TOPIC_URL") else ""
NTFY_TOKEN : str = str(os.getenv("NTFY_TOKEN")).strip() if os.getenv("NTFY_TOKEN") else ""

# Where tapping a developer error push should lead (e.g. the Render logs URL). Optional; only
# sets ntfy's Click header, so empty just means the notification isn't tappable.
ERROR_ALERT_LINK : str = str(os.getenv("ERROR_ALERT_LINK")).strip() if os.getenv("ERROR_ALERT_LINK") else ""

# Twelve Data API key for the benchmark ETF prices behind the Trading 212 metrics (free plan is
# enough: six requests a day). Empty = the market-data job skips benchmark prices and the
# benchmark line stays hidden.
TWELVE_DATA_API_KEY : str = str(os.getenv("TWELVE_DATA_API_KEY")).strip() if os.getenv("TWELVE_DATA_API_KEY") else ""
