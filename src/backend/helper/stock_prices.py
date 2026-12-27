"""
Stock and ETF search and monthly price history from Yahoo Finance, for the Modeling tab.

Yahoo has no official API: these are the endpoints its own site uses (the ones yfinance calls).
They need no key and cover US and European listings, but can change or refuse cloud servers at
any time, so answers are kept in memory and every failure becomes `PricesUnavailable`.
Only the search text and ticker symbols are sent, nothing about the user.
"""

import datetime
import logging
import re
import threading
import time
from dataclasses import dataclass
from typing import Any

import httpx

from .market_data import HISTORY_START

logger = logging.getLogger(__name__)

# The second host serves the same API and often still answers when the first refuses.
_HOSTS = ["https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com"]
_HEADERS = {"User-Agent": "Mozilla/5.0"}
_TIMEOUT_SECONDS = 10.0
_HISTORY_TTL_SECONDS = 6 * 3600.0
_SEARCH_TTL_SECONDS = 3600.0
_CACHE_MAX_ENTRIES = 300
_HALF_DAY = 12 * 3600

# No "/", so a symbol can't reach another path of the price URL.
SYMBOL_PATTERN = r"^[A-Za-z0-9^][A-Za-z0-9.\-=]{0,19}$"
_SYMBOL = re.compile(SYMBOL_PATTERN)


class PricesUnavailable(Exception):
    """Yahoo didn't answer with something usable."""


class UnknownSymbol(Exception):
    """No prices for this symbol."""


@dataclass(frozen=True)
class SearchResult:
    symbol: str
    name: str
    exchange: str
    type: str  # "stock" or "etf"


@dataclass(frozen=True)
class PriceHistory:
    symbol: str
    name: str
    currency: str
    # [(day, price with dividends and splits adjusted)], one per month, oldest first. The day is
    # the month's last one (or today), the day whose exchange rate goes with the price.
    prices: list[tuple[datetime.date, float]]


_cache: dict[str, tuple[float, Any]] = {}
_cache_lock = threading.Lock()


def _cached(key: str, ttl: float) -> Any:
    with _cache_lock:
        entry = _cache.get(key)
    return entry[1] if entry and time.monotonic() - entry[0] < ttl else None


def _remember(key: str, value: Any) -> None:
    with _cache_lock:
        _cache.pop(key, None)
        _cache[key] = (time.monotonic(), value)
        while len(_cache) > _CACHE_MAX_ENTRIES:
            _cache.pop(next(iter(_cache)))


def _get_json(path: str, params: dict[str, Any]) -> Any:
    failure = "no answer"
    for host in _HOSTS:
        try:
            response = httpx.get(host + path, params=params, headers=_HEADERS, timeout=_TIMEOUT_SECONDS)
            if response.status_code == 404:
                raise UnknownSymbol()
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, ValueError) as e:
            failure = str(e)
    logger.warning(f"Yahoo request {path} failed: {failure}")
    raise PricesUnavailable()


def search(query: str) -> list[SearchResult]:
    """Stocks and ETFs whose name or ticker matches."""
    key = f"search:{query.strip().lower()}"
    cached: list[SearchResult] | None = _cached(key, _SEARCH_TTL_SECONDS)
    if cached is not None:
        return cached
    data = _get_json("/v1/finance/search", {"q": query.strip(), "quotesCount": 12, "newsCount": 0, "listsCount": 0})
    results = [
        SearchResult(
            symbol=quote["symbol"],
            name=quote.get("longname") or quote.get("shortname") or quote["symbol"],
            exchange=quote.get("exchDisp") or quote.get("exchange") or "",
            type="etf" if quote.get("quoteType") == "ETF" else "stock",
        )
        for quote in (data.get("quotes") or [] if isinstance(data, dict) else [])
        if quote.get("quoteType") in ("EQUITY", "ETF") and _SYMBOL.match(str(quote.get("symbol", "")))
    ]
    _remember(key, results)
    return results


def _month_end(day: datetime.date, today: datetime.date) -> datetime.date:
    following = (day.replace(day=28) + datetime.timedelta(days=4)).replace(day=1)
    return min(following - datetime.timedelta(days=1), today)


def parse_chart(symbol: str, data: Any, today: datetime.date) -> PriceHistory:
    """A PriceHistory from the chart endpoint's answer."""
    try:
        result = data["chart"]["result"][0]
        meta = result["meta"]
        currency = str(meta["currency"])
        indicators = result["indicators"]
        closes = (indicators.get("adjclose") or [{}])[0].get("adjclose") or indicators["quote"][0]["close"]
        stamps = result["timestamp"]
    except (KeyError, IndexError, TypeError) as e:
        raise UnknownSymbol() from e
    # London prices are in pence.
    scale = 0.01 if currency == "GBp" else 1.0
    offset = meta.get("gmtoffset") or 0
    by_month: dict[tuple[int, int], tuple[datetime.date, float]] = {}
    for stamp, close in zip(stamps, closes, strict=False):
        if close is None or close <= 0:
            continue
        # Bars are stamped at midnight on the 1st in the exchange's time, but the offset given is
        # today's: across a clock change it lands an hour short, in the month before.
        day = datetime.datetime.fromtimestamp(stamp + offset + _HALF_DAY, datetime.UTC).date()
        by_month[(day.year, day.month)] = (_month_end(day, today), close * scale)
    if not by_month:
        raise UnknownSymbol()
    return PriceHistory(
        symbol=symbol,
        name=meta.get("longName") or meta.get("shortName") or symbol,
        currency="GBP" if currency == "GBp" else currency,
        prices=[by_month[month] for month in sorted(by_month)],
    )


def history(symbol: str, today: datetime.date | None = None) -> PriceHistory:
    """Monthly prices of one symbol since the start of the stored FX rates."""
    symbol = symbol.upper()
    if not _SYMBOL.match(symbol):
        raise UnknownSymbol()
    key = f"history:{symbol}"
    cached: PriceHistory | None = _cached(key, _HISTORY_TTL_SECONDS)
    if cached is not None:
        return cached
    start = datetime.datetime.combine(HISTORY_START, datetime.time(), datetime.UTC)
    data = _get_json(
        f"/v8/finance/chart/{symbol}",
        {"period1": int(start.timestamp()), "period2": int(time.time()), "interval": "1mo", "events": "div,split"},
    )
    parsed = parse_chart(symbol, data, today or datetime.date.today())
    _remember(key, parsed)
    return parsed
