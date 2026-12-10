"""
Thin client for the Trading212 public API (live environment only -- see QUESTIONS.md §7).

Only read endpoints are wired up: account summary (for currency + total value), open
positions, the instrument catalogue and the transaction list (deposits/withdrawals). No order-placement endpoint is called anywhere in
this module -- deliberately, since a granted key's write scope can't be checked in code (T212
exposes no scope-introspection endpoint; see QUESTIONS.md §2), so the only enforceable
guarantee is that this client never calls one.

Auth is HTTP Basic with the key as username and secret as password (confirmed against
docs.trading212.com/api -- this is a key+secret pair, not a single key; see QUESTIONS.md §1).
Calls are sequenced by the caller, never parallelised -- T212's per-account rate limits are
tight enough (account/portfolio: 1 req/5s; history: 6 req/min) that a burst from this app
alone could exhaust them.
"""

import logging

import httpx

logger = logging.getLogger(__name__)

BASE_URL = "https://live.trading212.com/api/v0"
_TIMEOUT_SECONDS = 15.0


class T212ApiError(Exception):
    """Base class for a failed Trading212 API call."""


class T212AuthError(T212ApiError):
    """The API rejected the key/secret pair (401/403) -- treat the connection as broken."""


class T212RateLimitError(T212ApiError):
    """429 -- back off and abort the run. Never retried in a tight loop."""


class T212NotFoundError(T212ApiError):
    """404 -- the path does not exist (used to fall back between documented endpoint paths)."""


def _auth(api_key: str, api_secret: str) -> httpx.BasicAuth:
    return httpx.BasicAuth(username=api_key, password=api_secret)


def _get(path: str, api_key: str, api_secret: str) -> dict | list:
    url = f"{BASE_URL}{path}"
    try:
        response = httpx.get(url, auth=_auth(api_key, api_secret), timeout=_TIMEOUT_SECONDS)
    except httpx.HTTPError as e:
        logger.error(f"Trading212 request failed: {path}")
        logger.info(f"Trading212 request error: {e}")
        raise T212ApiError(f"Request to Trading212 failed: {e}") from e

    if response.status_code in (401, 403):
        raise T212AuthError("Trading212 rejected the stored credentials.")
    if response.status_code == 429:
        raise T212RateLimitError("Trading212 rate limit hit.")
    if response.status_code == 404:
        raise T212NotFoundError(f"Trading212 has no endpoint {path.split('?')[0]}.")
    if response.status_code >= 400:
        logger.error(f"Trading212 returned {response.status_code} for {path}")
        logger.info(f"Trading212 response body: {response.text[:500]}")
        raise T212ApiError(f"Trading212 returned {response.status_code}.")

    try:
        result: dict | list = response.json()
    except ValueError as e:
        raise T212ApiError("Trading212 returned a non-JSON response.") from e
    return result


def get_account_summary(api_key: str, api_secret: str) -> dict:
    """
    GET /equity/account/summary -- cash, currency, and aggregate investment figures.

    Used both to validate a new connection (POST /connection must confirm the key works
    before anything is stored) and, on every sync, to read the account's currency and total
    value for fct_t212_value_history.
    """
    data = _get("/equity/account/summary", api_key, api_secret)
    return data if isinstance(data, dict) else {}


def get_positions(api_key: str, api_secret: str) -> list[dict]:
    """
    GET /equity/portfolio -- every open position.

    Mind the currencies: `averagePrice` and `currentPrice` are quoted in the *instrument's* own
    currency (a Xetra-listed ETF comes back in EUR no matter what the account is denominated
    in), while `ppl` is in the *account* currency. The payload itself says which is which
    nowhere -- the quote currency has to come from get_instrument_catalogue() below.
    """
    data = _get("/equity/portfolio", api_key, api_secret)
    return data if isinstance(data, list) else []


def get_instrument_catalogue(api_key: str, api_secret: str) -> dict[str, dict[str, str | None]]:
    """
    GET /equity/metadata/instruments -> {ticker: {"currency", "name", "short_name"}}.

    The whole tradable catalogue (thousands of instruments, several MB) for a few fields per
    held ticker -- T212 exposes no per-ticker metadata lookup. Rate limited far more tightly than
    the portfolio endpoint, so callers must cache this; see trading212_sync._resolve_instruments.

    Deliberately forgiving about the response shape: accepts `currencyCode` or `currency`, and
    keeps an entry as long as it has a ticker and at least one usable field. A renamed field
    then degrades to "unknown" for that field (rendered as such) rather than taking the whole
    sync down.
    """
    data = _get("/equity/metadata/instruments", api_key, api_secret)
    if not isinstance(data, list):
        return {}

    def text(value: object) -> str | None:
        return value.strip() if isinstance(value, str) and value.strip() else None

    catalogue: dict[str, dict[str, str | None]] = {}
    for item in data:
        if not isinstance(item, dict):
            continue
        ticker = text(item.get("ticker"))
        info = {
            "currency": text(item.get("currencyCode")) or text(item.get("currency")),
            "name": text(item.get("name")),
            "short_name": text(item.get("shortName")),
        }
        if ticker and any(info.values()):
            catalogue[ticker] = info
    return catalogue


def get_instrument_currencies(api_key: str, api_secret: str) -> dict[str, str]:
    """{ticker: quote currency} -- get_instrument_catalogue() narrowed to the currency."""
    return {
        ticker: info["currency"]
        for ticker, info in get_instrument_catalogue(api_key, api_secret).items()
        if info["currency"]
    }


# T212 quotes some venues in a currency's *minor* unit -- LSE lines come back as "GBX" (pence),
# not GBP. There is no FX pair for a minor unit, so a GBX price looked up directly in
# dim_exchange_rates misses, falls back to 1.0 (see exchange_rates.get_rate) and renders 100x
# too large. Map to the major unit plus the divisor instead.
_MINOR_UNITS: dict[str, tuple[str, float]] = {
    "GBX": ("GBP", 100.0),
    "ZAC": ("ZAR", 100.0),
}


# T212's docs disagree on where the transaction list lives: the current reference puts it under
# /equity/history/, older pages and most client libraries under /history/. Try the first, fall
# back on a 404, and remember which one answered for the rest of the process.
_TRANSACTION_PATHS = ("/equity/history/transactions", "/history/transactions")
_transaction_path: str | None = None
TRANSACTIONS_PAGE_SIZE = 50


def _relative_path(next_page_path: str) -> str:
    """nextPagePath comes back absolute ("/api/v0/…"); _get() wants it relative to BASE_URL."""
    prefix = "/api/v0"
    return next_page_path[len(prefix):] if next_page_path.startswith(prefix) else next_page_path


def get_transactions_page(
    api_key: str, api_secret: str, page_path: str | None = None
) -> tuple[list[dict], str | None]:
    """
    One page of the account's transaction list (deposits, withdrawals, fees, transfers),
    newest first -> (items, path of the next page or None).

    page_path is a nextPagePath from an earlier page, to continue from; None starts at the
    newest item. Items are returned as T212 sends them (`type`, `amount`, `dateTime`,
    `reference`), apart from dropping anything that isn't an object -- interpreting them is
    trading212_cash_flows' job. Rate limited to about 6 requests a minute: callers page
    sequentially and stop on T212RateLimitError instead of retrying.
    """
    global _transaction_path

    if page_path:
        data = _get(_relative_path(page_path), api_key, api_secret)
    else:
        candidates = (_transaction_path,) if _transaction_path else _TRANSACTION_PATHS
        data = None
        for index, candidate in enumerate(candidates):
            try:
                data = _get(f"{candidate}?limit={TRANSACTIONS_PAGE_SIZE}", api_key, api_secret)
                _transaction_path = candidate
                break
            except T212NotFoundError:
                if index == len(candidates) - 1:
                    raise

    if isinstance(data, list):  # tolerate an unpaged response
        return [item for item in data if isinstance(item, dict)], None
    if not isinstance(data, dict):
        return [], None
    items = [item for item in (data.get("items") or []) if isinstance(item, dict)]
    next_path = data.get("nextPagePath")
    return items, next_path if isinstance(next_path, str) and next_path else None


def to_major_currency(code: str | None) -> tuple[str | None, float]:
    """
    (major currency code, divisor) for a T212 quote currency.

    Returns the code unchanged with a divisor of 1.0 for everything that is already a major
    unit, which is the overwhelming majority.
    """
    if not code:
        return code, 1.0
    major, divisor = _MINOR_UNITS.get(code.upper(), (code, 1.0))
    return major, divisor


def validate_credentials(api_key: str, api_secret: str) -> dict:
    """
    Confirm a key/secret pair actually authenticates before it's ever written to storage.

    Re-raises T212AuthError/T212RateLimitError/T212ApiError as-is -- the router translates
    these into the right HTTP status for POST /connection.
    """
    return get_account_summary(api_key, api_secret)
