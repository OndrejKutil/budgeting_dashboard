"""
Shared market data for the portfolio metrics: daily FX rate history and benchmark ETF prices.

Both are public data, identical for every user, stored once in dim_ tables and filled by the
Pi job `market` through POST /market-data/refresh:

  * dim_exchange_rates_history -- ECB reference rates via Frankfurter, stored against EUR
    ("1 EUR = per_eur units"). Any cross rate is per_eur[to] / per_eur[from].
  * dim_benchmark_prices -- daily closes of US-listed ETFs from Twelve Data, adjusted for
    dividends and splits (adjust=all), so the series is a total return. US listings because
    Twelve Data's free plan covers US exchanges only; the index they track is the same, and the
    USD prices are converted with the FX history like everything else.

Each refresh starts from the newest stored date, so the first run is the backfill and a day the
Pi missed fills itself in on the next run. Nothing here raises into the job: a failed source is
logged and reported in the summary, and what was fetched before the failure is kept.

Frankfurter's latency varies wildly (the edge function's comment says so too, and a 7-year range
for six currencies timed out at 60 s while testing this). So the backfill goes one year per
request and stops at the first failure; the next run resumes where it stopped.
"""

import datetime
import logging
import threading
import time
from bisect import bisect_right
from dataclasses import dataclass

import httpx

from . import environment as env
from .transaction_filters import fetch_all_pages

logger = logging.getLogger(__name__)

FX_HISTORY_TABLE = "dim_exchange_rates_history"
BENCHMARK_PRICES_TABLE = "dim_benchmark_prices"

# Same list as supabase/functions/refresh-exchange-rates. EUR is the base and has no rows.
FX_CURRENCIES = ["AUD", "CAD", "CHF", "CZK", "GBP", "PLN", "USD"]
HISTORY_START = datetime.date(2015, 1, 1)

FRANKFURTER_URL = "https://api.frankfurter.dev/v1"
TWELVE_DATA_URL = "https://api.twelvedata.com/time_series"
_FX_TIMEOUT_SECONDS = 60.0
# Stop starting new FX requests after this long, so one job run stays well inside the Pi's HTTP
# timeout. Measured while building this: an uncached year took 33-36 s, a cached one 0.3 s, and
# some attempts timed out -- the backfill from 2015 can take a few runs, and that is fine.
_FX_TIME_BUDGET_SECONDS = 240.0
_PRICES_TIMEOUT_SECONDS = 30.0

# Re-fetch this many days back on every run: the newest bar of the day can be unfinished (Twelve
# Data returns today's bar while the market is open), and ECB rates are occasionally revised.
_OVERLAP_DAYS = 7


@dataclass(frozen=True)
class Benchmark:
    key: str
    name: str
    symbol: str  # US-listed ETF tracking the index
    currency: str


# The first entry is the default. Keys are what the API and the UI use; symbols can change
# without touching the frontend.
BENCHMARKS: list[Benchmark] = [
    Benchmark("all_world", "All-world (FTSE Global All Cap)", "VT", "USD"),
    Benchmark("world", "Developed world (MSCI World)", "URTH", "USD"),
    Benchmark("sp500", "US (S&P 500)", "SPY", "USD"),
    Benchmark("europe", "Europe (FTSE Developed Europe)", "VGK", "USD"),
    Benchmark("emerging", "Emerging markets (FTSE Emerging)", "VWO", "USD"),
    Benchmark("pacific", "Asia-Pacific (FTSE Developed Pacific)", "VPL", "USD"),
]
DEFAULT_BENCHMARK = BENCHMARKS[0].key
_BENCHMARKS_BY_KEY = {b.key: b for b in BENCHMARKS}


def get_benchmark(key: str | None) -> Benchmark | None:
    return _BENCHMARKS_BY_KEY.get(key or "")


# ================================================================================================
#                                   Refresh (job side)
# ================================================================================================

def _latest_stored_date(db_client, table: str, date_column: str, **filters: str) -> datetime.date | None:
    query = db_client.table(table).select(date_column)
    for column, value in filters.items():
        query = query.eq(column, value)
    response = query.order(date_column, desc=True).limit(1).execute()
    if not response.data:
        return None
    return datetime.date.fromisoformat(str(response.data[0][date_column])[:10])


def _upsert_chunked(db_client, table: str, rows: list[dict], on_conflict: str, chunk: int = 1000) -> None:
    for i in range(0, len(rows), chunk):
        db_client.table(table).upsert(rows[i:i + chunk], on_conflict=on_conflict).execute()


def fetch_fx_range(start: datetime.date, end: datetime.date) -> dict[str, dict[str, float]]:
    """{iso date: {currency: per_eur}} from Frankfurter for [start, end]. Raises on failure."""
    url = f"{FRANKFURTER_URL}/{start.isoformat()}..{end.isoformat()}"
    response = httpx.get(
        url, params={"base": "EUR", "symbols": ",".join(FX_CURRENCIES)}, timeout=_FX_TIMEOUT_SECONDS
    )
    response.raise_for_status()
    data = response.json()
    rates = data.get("rates") if isinstance(data, dict) else None
    if not isinstance(rates, dict):
        raise ValueError("Frankfurter returned no rates")
    return {
        day: {code: float(value) for code, value in per_day.items() if isinstance(value, (int, float))}
        for day, per_day in rates.items()
        if isinstance(per_day, dict)
    }


def fx_rows(rates: dict[str, dict[str, float]]) -> list[dict]:
    return [
        {"rate_date": day, "currency": code, "per_eur": value}
        for day, per_day in sorted(rates.items())
        for code, value in per_day.items()
        if code in FX_CURRENCIES and value > 0
    ]


def refresh_fx_history(
    db_client, today: datetime.date | None = None, time_budget: float = _FX_TIME_BUDGET_SECONDS
) -> dict:
    """Fill dim_exchange_rates_history up to today, one year per request. Never raises."""
    today = today or datetime.date.today()
    started = time.monotonic()
    try:
        latest = _latest_stored_date(db_client, FX_HISTORY_TABLE, "rate_date")
    except Exception as e:
        logger.warning(f"FX history: could not read the newest stored date: {e}")
        return {"rows": 0, "error": "read_failed"}

    start = max(HISTORY_START, latest - datetime.timedelta(days=_OVERLAP_DAYS)) if latest else HISTORY_START
    written = 0
    while start <= today:
        if time.monotonic() - started > time_budget:
            return {"rows": written, "error": f"time budget used, resumes at {start.isoformat()}"}
        end = min(datetime.date(start.year, 12, 31), today)
        try:
            rows = fx_rows(fetch_fx_range(start, end))
            if rows:
                _upsert_chunked(db_client, FX_HISTORY_TABLE, rows, on_conflict="rate_date,currency")
                written += len(rows)
        except Exception as e:
            logger.warning(f"FX history: {start}..{end} failed, resuming next run: {e}")
            return {"rows": written, "error": f"stopped at {start.isoformat()}"}
        start = end + datetime.timedelta(days=1)
    return {"rows": written, "error": None}


def fetch_prices(symbol: str, start: datetime.date, api_key: str) -> list[tuple[str, float]]:
    """[(iso date, adjusted close)] oldest first from Twelve Data. Raises on failure."""
    response = httpx.get(
        TWELVE_DATA_URL,
        params={
            "symbol": symbol,
            "interval": "1day",
            "start_date": start.isoformat(),
            "outputsize": 5000,
            "adjust": "all",
            "order": "asc",
            "apikey": api_key,
        },
        timeout=_PRICES_TIMEOUT_SECONDS,
    )
    response.raise_for_status()
    data = response.json()
    # Twelve Data reports errors with HTTP 200 and {"status": "error", "code": ..., "message": ...}.
    if not isinstance(data, dict) or data.get("status") != "ok":
        message = data.get("message") if isinstance(data, dict) else None
        raise ValueError(f"Twelve Data error: {message or 'unexpected response'}")
    prices: list[tuple[str, float]] = []
    for item in data.get("values") or []:
        try:
            day = str(item["datetime"])[:10]
            datetime.date.fromisoformat(day)
            close = float(item["close"])
        except (KeyError, TypeError, ValueError):
            continue
        if close > 0:
            prices.append((day, close))
    prices.sort()
    return prices


def _stored_closes(db_client, symbol: str, since: datetime.date) -> dict[str, float]:
    query = (
        db_client.table(BENCHMARK_PRICES_TABLE)
        .select("price_date,close")
        .eq("symbol", symbol)
        .gte("price_date", since.isoformat())
        .order("price_date")
    )
    return {str(row["price_date"])[:10]: float(row["close"]) for row in fetch_all_pages(query)}


def refresh_benchmark_prices(db_client, api_key: str | None = None, pause_seconds: float = 8.0) -> dict:
    """
    Fill dim_benchmark_prices for every benchmark. Never raises.

    Adjusted closes are rescaled backwards every time an ETF pays a dividend, so a stored older
    close can stop matching a freshly adjusted newer one. Each run therefore fetches the last
    few days again and compares the oldest of them with what is stored: if they disagree, the
    whole history is fetched again (still one request -- up to 5000 days come back per call).
    """
    api_key = api_key if api_key is not None else env.TWELVE_DATA_API_KEY
    if not api_key:
        return {"rows": 0, "error": "TWELVE_DATA_API_KEY not set"}

    written = 0
    failures: list[str] = []
    for benchmark in BENCHMARKS:
        try:
            latest = _latest_stored_date(db_client, BENCHMARK_PRICES_TABLE, "price_date", symbol=benchmark.symbol)
            start = latest - datetime.timedelta(days=_OVERLAP_DAYS) if latest else HISTORY_START
            prices = fetch_prices(benchmark.symbol, start, api_key)
            if latest and prices:
                stored = _stored_closes(db_client, benchmark.symbol, start)
                day, close = prices[0]
                if day in stored and abs(stored[day] / close - 1.0) > 1e-4:
                    logger.info(f"Benchmark {benchmark.symbol}: adjustment changed, fetching full history")
                    prices = fetch_prices(benchmark.symbol, HISTORY_START, api_key)
            rows = [
                {"symbol": benchmark.symbol, "price_date": day, "close": close, "currency": benchmark.currency}
                for day, close in prices
            ]
            if rows:
                _upsert_chunked(db_client, BENCHMARK_PRICES_TABLE, rows, on_conflict="symbol,price_date")
                written += len(rows)
        except Exception as e:
            logger.warning(f"Benchmark {benchmark.symbol}: refresh failed: {e}")
            failures.append(benchmark.symbol)
        # Free plan: 8 requests a minute. Six symbols, at most two requests each, spaced out.
        time.sleep(pause_seconds)
    return {"rows": written, "error": f"failed: {', '.join(failures)}" if failures else None}


# ================================================================================================
#                                   Read side
# ================================================================================================

class FxHistory:
    """
    Daily FX lookups over dim_exchange_rates_history. rate(from, to, day) uses the latest ECB
    rate on or before `day` (weekends and holidays have none). When the table has nothing for a
    currency at or before that day, it returns `fallback(from, to)` -- the current rate the rest
    of the app uses -- so an empty or half-filled table degrades to today's behaviour instead of
    failing.
    """

    def __init__(self, series: dict[str, tuple[list[datetime.date], list[float]]], fallback):
        self._series = series
        self._fallback = fallback

    def _per_eur(self, currency: str, day: datetime.date) -> float | None:
        if currency == "EUR":
            return 1.0
        found = self._series.get(currency)
        if not found:
            return None
        days, values = found
        i = bisect_right(days, day) - 1
        return values[i] if i >= 0 else None

    def rate(self, from_currency: str | None, to_currency: str | None, day: datetime.date) -> float:
        if not from_currency or not to_currency or from_currency == to_currency:
            return 1.0
        source = self._per_eur(from_currency, day)
        target = self._per_eur(to_currency, day)
        if not source or not target:
            return float(self._fallback(from_currency, to_currency))
        return target / source

    def has_history(self, currency: str) -> bool:
        return currency == "EUR" or bool(self._series.get(currency))


_fx_cache: dict[str, tuple[list[datetime.date], list[float]]] = {}
_fx_cache_loaded_at: dict[str, float] = {}
_fx_lock = threading.Lock()
_FX_CACHE_TTL_SECONDS = 3600.0


def load_fx_history(db_client, currencies: set[str], fallback) -> FxHistory:
    """FxHistory for the given currencies, cached per currency for an hour. Never raises."""
    needed = {c for c in currencies if c and c != "EUR"}
    now = time.monotonic()
    with _fx_lock:
        stale = {c for c in needed if c not in _fx_cache_loaded_at or now - _fx_cache_loaded_at[c] > _FX_CACHE_TTL_SECONDS}
    for currency in stale:
        try:
            query = (
                db_client.table(FX_HISTORY_TABLE)
                .select("rate_date,per_eur")
                .eq("currency", currency)
                .order("rate_date")
            )
            rows = fetch_all_pages(query)
            days = [datetime.date.fromisoformat(str(r["rate_date"])[:10]) for r in rows]
            values = [float(r["per_eur"]) for r in rows]
        except Exception as e:
            logger.warning(f"FX history: could not load {currency}, using current rates: {e}")
            days, values = [], []
        with _fx_lock:
            _fx_cache[currency] = (days, values)
            # An empty result is cached briefly only, so a fresh backfill shows up soon.
            _fx_cache_loaded_at[currency] = now if days else now - _FX_CACHE_TTL_SECONDS + 300
    with _fx_lock:
        series = {c: _fx_cache.get(c, ([], [])) for c in needed}
    return FxHistory(series, fallback)


def load_benchmark_prices(db_client, symbol: str, since: datetime.date) -> list[tuple[datetime.date, float]]:
    """[(date, adjusted close)] oldest first from `since` (plus the last close before it)."""
    query = (
        db_client.table(BENCHMARK_PRICES_TABLE)
        .select("price_date,close")
        .eq("symbol", symbol)
        .gte("price_date", (since - datetime.timedelta(days=10)).isoformat())
        .order("price_date")
    )
    return [
        (datetime.date.fromisoformat(str(row["price_date"])[:10]), float(row["close"]))
        for row in fetch_all_pages(query)
    ]
