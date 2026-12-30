"""
Portfolio return and risk metrics: pure functions over plain numbers and dates.

No database, no HTTP, no currency lookups -- the router prepares converted series and passes
them in, so every function here can be tested with a handful of hand-made numbers (see
tests/test_portfolio_metrics.py, which uses the same worked examples as the plan doc).

Conventions:
  * Returns are fractions (0.05 = 5 %), never percentages.
  * Cash flows are seen from the investor: money put in is negative, money taken out (and a
    final "what it is worth now") is positive. That is the XIRR convention.
  * Nothing here raises on thin data: too few points gives None, and the caller shows a dash.
"""

import datetime
import math
import statistics
from collections.abc import Sequence

# Trading days in a year, the usual factor for annualising daily volatility.
TRADING_DAYS_PER_YEAR = 252

# Below this many daily returns, volatility and Sharpe are too noisy to show as facts. The
# endpoint still returns them, flagged, so the UI can mark them as early.
MIN_RELIABLE_RISK_SAMPLES = 120


# ================================================================================================
#                                   Money-weighted return (XIRR)
# ================================================================================================

def xnpv(rate: float, flows: Sequence[tuple[datetime.date, float]]) -> float:
    """Sum of the flows discounted to the first flow's date at `rate` a year (365-day years)."""
    d0 = flows[0][0]
    return float(sum(amount / (1.0 + rate) ** ((day - d0).days / 365.0) for day, amount in flows))


def xirr(
    flows: Sequence[tuple[datetime.date, float]],
    low: float = -0.9999,
    high: float = 100.0,
    tolerance: float = 1e-9,
) -> float | None:
    """
    The yearly rate at which the flows' net present value is zero, by bisection.

    Bisection rather than Newton: it cannot jump out of range or divide by a zero derivative,
    and 200 halvings of [-99.99 %, +10,000 %] is far below a cent's precision. None when there
    is no sign change in that range -- for example only deposits and a zero end value -- or
    when the flows span less than a day, where a yearly rate means nothing.
    """
    flows = sorted((day, float(amount)) for day, amount in flows if amount)
    if len(flows) < 2 or (flows[-1][0] - flows[0][0]).days < 1:
        return None
    if not any(amount < 0 for _, amount in flows) or not any(amount > 0 for _, amount in flows):
        return None

    try:
        f_low = xnpv(low, flows)
        f_high = xnpv(high, flows)
    except (OverflowError, ZeroDivisionError):
        return None
    if f_low == 0:
        return low
    if f_low * f_high > 0:
        return None

    mid = (low + high) / 2
    for _ in range(200):
        mid = (low + high) / 2
        f_mid = xnpv(mid, flows)
        if abs(f_mid) < tolerance or (high - low) < 1e-12:
            break
        if f_low * f_mid < 0:
            high = mid
        else:
            low, f_low = mid, f_mid
    return mid


# ================================================================================================
#                                   Time-weighted return (TWR)
# ================================================================================================

def daily_returns(values: Sequence[float], flows: Sequence[float]) -> list[float | None]:
    """
    Return of each period between two snapshots, with deposits taken out:

        r_i = (V_i - F_i) / V_{i-1} - 1

    values[i] is the portfolio value at snapshot i, flows[i] the net amount deposited since
    snapshot i-1 (flows[0] is ignored). The deposit is assumed to arrive just before snapshot
    i, which is exact enough with one snapshot a day. A period that starts at zero value has no
    return (None) -- the first deposit into an empty account is not a gain.
    """
    returns: list[float | None] = []
    for i in range(1, len(values)):
        previous = values[i - 1]
        if previous <= 0:
            returns.append(None)
            continue
        returns.append((values[i] - flows[i]) / previous - 1.0)
    return returns


def twr_index(values: Sequence[float], flows: Sequence[float], start: float = 100.0) -> list[float]:
    """
    The growth of `start` invested at the first snapshot, chained through daily_returns().
    Same length as values; a period with no return (None) leaves the index flat.
    """
    if not values:
        return []
    index = [start]
    for r in daily_returns(values, flows):
        index.append(index[-1] * (1.0 + r) if r is not None else index[-1])
    return index


def total_return(index: Sequence[float]) -> float | None:
    """Return from the first to the last point of an index series."""
    if len(index) < 2 or index[0] <= 0:
        return None
    return index[-1] / index[0] - 1.0


def annualize(period_return: float | None, days: int, min_days: int = 365) -> float | None:
    """
    A period return as a yearly rate. None under `min_days`: 2 % in one month annualises to
    27 %, which reads as a promise nobody made.
    """
    if period_return is None or days < min_days or period_return <= -1.0:
        return None
    growth: float = (1.0 + period_return) ** (365.0 / days)
    return growth - 1.0


# ================================================================================================
#                                   Risk
# ================================================================================================

def max_drawdown(index: Sequence[float]) -> float | None:
    """The largest fall from a running peak to a later low, as a negative fraction (0 = none)."""
    if not index:
        return None
    peak = index[0]
    worst = 0.0
    for value in index:
        peak = max(peak, value)
        if peak > 0:
            worst = min(worst, value / peak - 1.0)
    return worst


def volatility(returns: Sequence[float]) -> float | None:
    """Annualised standard deviation of daily returns. None under two returns."""
    if len(returns) < 2:
        return None
    return statistics.stdev(returns) * math.sqrt(TRADING_DAYS_PER_YEAR)


def sharpe(returns: Sequence[float], risk_free_year: float) -> float | None:
    """
    Annualised Sharpe ratio from daily returns and a yearly risk-free rate (a fraction).
    None under two returns or when the returns never move.
    """
    if len(returns) < 2:
        return None
    deviation = statistics.stdev(returns)
    if deviation == 0:
        return None
    daily_risk_free = risk_free_year / TRADING_DAYS_PER_YEAR
    excess = statistics.mean(returns) - daily_risk_free
    return excess / deviation * math.sqrt(TRADING_DAYS_PER_YEAR)


# ================================================================================================
#                                   Helpers for the endpoint
# ================================================================================================

def bucket_flows(
    snapshot_times: Sequence[datetime.datetime],
    flow_times_amounts: Sequence[tuple[datetime.datetime, float]],
) -> list[float]:
    """
    Net flows per snapshot: flows[i] = sum of flows after snapshot i-1 and at or before
    snapshot i. Flows before the first snapshot are not counted (they are already inside the
    first value); flows after the last snapshot wait for the next one.
    """
    result = [0.0] * len(snapshot_times)
    if not snapshot_times:
        return result
    ordered = sorted(flow_times_amounts, key=lambda item: item[0])
    i = 1
    for occurred_at, amount in ordered:
        if occurred_at <= snapshot_times[0]:
            continue
        while i < len(snapshot_times) and occurred_at > snapshot_times[i]:
            i += 1
        if i >= len(snapshot_times):
            break
        result[i] += amount
    return result


def weekday_returns(
    days: Sequence[datetime.date], returns: Sequence[float | None]
) -> list[float]:
    """
    One return per trading day. returns[i] is the period ending on days[i + 1].

    A return ending on a Saturday or Sunday is folded into the trading day before it rather than
    dropped: the last snapshot of a Prague Friday is taken while US markets are still open, so
    Saturday's snapshot carries the rest of Friday's session. Dropping it lost real moves (it
    averaged −0.2 % on the real account) and overstated the mean, and with it the Sharpe ratio.
    Keeping weekend days as days of their own would add near-zero returns instead and make the
    portfolio look calmer than it is.
    """
    out: list[float] = []
    carry = 1.0  # weekend returns before the first trading day
    for day, r in zip(days[1:], returns, strict=False):
        if r is None:
            continue
        if day.weekday() >= 5:
            if out:
                out[-1] = (1 + out[-1]) * (1 + r) - 1
            else:
                carry *= 1 + r
            continue
        out.append(carry * (1 + r) - 1)
        carry = 1.0
    return out


def rebase(series: Sequence[float | None], start: float = 100.0) -> list[float | None]:
    """A price series as an index starting at `start` on its first known value."""
    base = next((value for value in series if value), None)
    if not base:
        return [None for _ in series]
    return [value / base * start if value is not None else None for value in series]
