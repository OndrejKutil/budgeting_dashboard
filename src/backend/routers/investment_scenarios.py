import logging
import threading
import time

import fastapi
from fastapi import APIRouter, Depends, Query, Request, status

from ..auth.auth import api_key_auth, get_current_user
from ..data.database import get_db_client
from ..helper.index_history import build_index_history, convert_series
from ..helper.market_data import (
    BENCHMARKS,
    FX_CURRENCIES,
    HISTORY_START,
    load_benchmark_prices,
    load_fx_history,
)
from ..helper.rate_limiter import RATE_LIMITS, limiter
from ..schemas.base import IndexHistoryData
from ..schemas.responses import IndexHistoryResponse

logger = logging.getLogger(__name__)

router = APIRouter()

#? prefix - /investments

# The same for every user and new only once a day, but thousands of rows to read.
_CACHE_TTL_SECONDS = 3600.0
_cache: dict[str, tuple[float, IndexHistoryData]] = {}
_cache_lock = threading.Lock()


@router.get("/index-history", response_model=IndexHistoryResponse)
@limiter.limit(RATE_LIMITS["read_only"])
def get_index_history(
    request: Request,
    api_key: str = Depends(api_key_auth),
    user: dict[str, str] = Depends(get_current_user),
    currency: str = Query("CZK", description="Currency the levels and falls are in"),
) -> IndexHistoryResponse:
    """
    Month-end levels of the six benchmark indexes with dividends, each converted with the rate of
    its own day, and how far they fell in 2008, 2020 and 2022.

    A plain `def`: reading all daily prices blocks, so it runs in the thread pool.
    """
    if currency not in {"EUR", *FX_CURRENCIES}:
        raise fastapi.HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown currency.")
    try:
        with _cache_lock:
            cached = _cache.get(currency)
        if cached and time.monotonic() - cached[0] < _CACHE_TTL_SECONDS:
            data = cached[1]
        else:
            db = get_db_client(user["access_token"])
            # Days without a stored rate are left out: today's rate would make up a past that wasn't.
            fx = load_fx_history(db, {currency, *(b.currency for b in BENCHMARKS)}, lambda _from, _to: float("nan"))
            series = {
                b.key: convert_series(
                    load_benchmark_prices(db, b.symbol, HISTORY_START),
                    lambda day, source=b.currency: fx.rate(source, currency, day),  # type: ignore[misc]
                )
                for b in BENCHMARKS
            }
            data = IndexHistoryData(**build_index_history(currency, series))
            if all(series.values()):
                with _cache_lock:
                    _cache[currency] = (time.monotonic(), data)
        return IndexHistoryResponse(data=data, success=True, message="Index history retrieved successfully.")
    except Exception as e:
        logger.error("Failed to load the index history")
        logger.info(f"Error: {str(e)}")
        raise fastapi.HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR, detail="Failed to load past index prices."
        )
