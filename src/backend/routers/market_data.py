import logging

from fastapi import APIRouter, Depends, Request

from ..auth.auth import job_secret_auth
from ..data.database import get_service_db_client
from ..helper.market_data import refresh_benchmark_prices, refresh_fx_history
from ..helper.rate_limiter import RATE_LIMITS, limiter

logger = logging.getLogger(__name__)

router = APIRouter()

#? prefix - /market-data


@router.post("/refresh", include_in_schema=False)
@limiter.limit(RATE_LIMITS["health"])
def refresh_market_data(
    request: Request,
    job_secret: str = Depends(job_secret_auth),
) -> dict:
    """
    Cron entry point for the Pi job `market`: daily FX rate history and benchmark ETF prices
    for the Trading 212 metrics. Gated on the job secret like /trading212/sync-all, and uses
    the service-role client because the dim_ tables are writable by nobody else.

    A plain `def`, not `async def`: the work is minutes of blocking HTTP, and FastAPI runs a
    sync endpoint in its thread pool instead of on the event loop that serves everyone else.

    Both steps resume from the newest stored date, so the first run is the backfill, and both
    report rather than raise: a source that is down shows in the summary and is retried on the
    next run.
    """
    service_client = get_service_db_client()
    fx = refresh_fx_history(service_client)
    prices = refresh_benchmark_prices(service_client)
    summary = {"fx_history": fx, "benchmark_prices": prices}
    logger.info(f"Market data refresh: {summary}")
    return summary
