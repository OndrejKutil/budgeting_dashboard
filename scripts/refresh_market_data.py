"""
Refresh the shared market data behind the Trading 212 metrics -- daily FX rate history and
benchmark ETF prices -- via the backend's cron-only endpoint.

The first runs backfill history from 2015, a year of FX rates per request; the FX source is
slow when a range isn't cached, so the backend stops after about four minutes and the next run
carries on. Running it by hand a few times after the first deploy fills it faster.

Runs once and exits; scheduled on the Pi by scripts/pi/jobs.conf (job `market`).
Env: BACKEND_URL, BACKEND_API_KEY, JOB_SECRET.
"""

from _common import env, logger, post


def main() -> None:
    base = env("BACKEND_URL").rstrip("/")

    logger.info("Refreshing market data...")
    data = post(
        f"{base}/market-data/refresh",
        headers={"X-API-KEY": env("BACKEND_API_KEY"), "X-Job-Secret": env("JOB_SECRET")},
        timeout=420,  # FX backfill stops itself after ~4 min; benchmark prices take ~1 min
    )
    logger.info(f"Done — {data}")


if __name__ == "__main__":
    main()
