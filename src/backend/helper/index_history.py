"""
Past prices of the six benchmark indexes in the user's currency, for the forecast and what-if tabs.

Pure calculations: month-end levels, and how far each index fell in three known crashes. The router
loads the daily prices (USD, dividends included) and the daily FX rates.
"""

import datetime
import math
from collections.abc import Callable
from dataclasses import dataclass

Series = list[tuple[datetime.date, float]]
DAYS_PER_MONTH = 365.25 / 12


@dataclass(frozen=True)
class Crash:
    key: str
    start: datetime.date
    end: datetime.date


# The peak and the bottom are both looked for inside the window. 2022 runs until the last US rate
# rise (26 July 2023), because in some currencies the bottom came only after the dollar weakened.
CRASHES = [
    Crash("2020", datetime.date(2020, 1, 1), datetime.date(2020, 6, 30)),
    Crash("2022", datetime.date(2021, 11, 1), datetime.date(2023, 7, 31)),
]

# 2008 can't be calculated: stored prices and FX rates start in 2015 (market_data.HISTORY_START).
# (fall, months from the peak back to it), both in USD with dividends.
#
# Falls: "Maximum drawdown" in the MSCI factsheets of 30 Nov 2026, daily, peak October/November 2007:
#   ACWI 58.38 %, World 57.46 %, USA 54.91 % (stands in for the S&P 500), Europe 62.99 %,
#   Emerging Markets 65.25 %, Pacific 54.88 %. They stand in for the FTSE indexes some of
#   our ETFs track; the markets covered are nearly the same.
# Months: Europe 78, emerging 120 and Pacific 80 from lazyportfolioetf.com (VGK, VWO, VPL, month
#   ends); the S&P 500 regained its peak with dividends in early April 2012 (54); ACWI and World
#   worked out from MSCI's calendar-year returns 2008-2013, which put it in the third quarter of 2013.
CRASH_2008_USD: dict[str, tuple[float, int]] = {
    "all_world": (0.5838, 70),
    "world": (0.5746, 70),
    "sp500": (0.5491, 54),
    "europe": (0.6299, 78),
    "emerging": (0.6525, 120),
    "pacific": (0.5488, 80),
}

# Stored prices may start a few days into a window (holidays) and still cover it.
_WINDOW_SLACK = datetime.timedelta(days=7)


def convert_series(prices: Series, rate: Callable[[datetime.date], float]) -> Series:
    """Prices times the rate of each day. Days without a rate (NaN) are left out."""
    converted = [(day, price * rate(day)) for day, price in prices]
    return [(day, value) for day, value in converted if math.isfinite(value) and value > 0]


def month_end_levels(series_by_key: dict[str, Series]) -> tuple[list[str], dict[str, list[float | None]]]:
    """
    (["2015-01", ...], {key: last level of each month}). Every index is on the same months, without
    gaps in between; a month an index has no price in is None. The last month may still be running.
    """
    last: dict[str, dict[tuple[int, int], float]] = {
        key: {(day.year, day.month): value for day, value in sorted(series)} for key, series in series_by_key.items()
    }
    present = {month for levels in last.values() for month in levels}
    if not present:
        return [], {key: [] for key in series_by_key}
    months = []
    year, month = min(present)
    while (year, month) <= max(present):
        months.append((year, month))
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return (
        [f"{y}-{m:02d}" for y, m in months],
        {key: [_round(levels.get(month)) for month in months] for key, levels in last.items()},
    )


def _round(value: float | None) -> float | None:
    return None if value is None else float(f"{value:.7g}")


def crash_fall(series: Series, crash: Crash) -> tuple[float, float | None] | None:
    """
    (largest fall from a peak inside the window, months from that peak until it was reached again).
    Months are None when it hasn't been reached yet. The whole result is None when the prices don't
    cover the window.
    """
    if not series or series[0][0] > crash.start + _WINDOW_SLACK or series[-1][0] < crash.end:
        return None
    peak_day, peak = None, 0.0
    fall, fall_day, fall_peak_day, fall_peak = 0.0, None, None, 0.0
    for day, value in series:
        if not crash.start <= day <= crash.end:
            continue
        if value > peak:
            peak_day, peak = day, value
        if 1 - value / peak > fall:
            fall, fall_day, fall_peak_day, fall_peak = 1 - value / peak, day, peak_day, peak
    if fall_day is None or fall_peak_day is None:
        return 0.0, 0.0
    recovered = next((day for day, value in series if day > fall_day and value >= fall_peak), None)
    months = (recovered - fall_peak_day).days / DAYS_PER_MONTH if recovered else None
    return fall, months


def build_index_history(currency: str, series_by_key: dict[str, Series]) -> dict:
    """Everything GET /investments/index-history returns, from daily levels in the display currency."""
    months, levels = month_end_levels(series_by_key)
    crashes: list[dict] = [{
        "key": "2008",
        "currency": "USD",
        "falls": {key: {"fall": fall, "months_to_recover": recovery} for key, (fall, recovery) in CRASH_2008_USD.items()},
    }]
    for crash in CRASHES:
        falls: dict[str, dict | None] = {}
        for key, series in series_by_key.items():
            result = crash_fall(series, crash)
            falls[key] = None if result is None else {
                "fall": round(result[0], 4),
                "months_to_recover": None if result[1] is None else round(result[1], 1),
            }
        crashes.append({"key": crash.key, "currency": currency, "falls": falls})
    return {"currency": currency, "months": months, "levels": levels, "crashes": crashes}
