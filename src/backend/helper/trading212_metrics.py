"""
GET /trading212/metrics, minus the database: turns stored Trading 212 rows into the numbers and
series the Performance, Overview and Income views show.

Kept apart from the router for the same reason as trading212_positions.py: the inputs are plain
lists of rows, so the whole calculation can be tested without Supabase.

Currency: every figure is in the display currency. Daily values and cash flows are converted
at the FX rate of their own day (FxHistory), so a view in another currency than the account's
shows that currency's experience, FX move included. Current-state figures (today's value, the
positions' cost and FX impact) use today's rate.
"""

import bisect
import datetime
from collections import defaultdict
from zoneinfo import ZoneInfo

from . import portfolio_metrics as pm
from .columns import T212_CASH_FLOWS_COLUMNS, T212_POSITIONS_COLUMNS, T212_VALUE_HISTORY_COLUMNS
from .market_data import BENCHMARKS, Benchmark, FxHistory
from .trading212_cash_flows import net_amount

# Default risk-free rates (yearly, fraction) by display currency, used until the user sets their
# own. Central bank policy rates as of December 2026: CNB two-week repo 4.00 % (since
# 2026-11-06), ECB deposit facility 2.50 % (unchanged on 2026-10-29). Update when they move.
DEFAULT_RISK_FREE: dict[str, float] = {"CZK": 0.04, "EUR": 0.025}
FALLBACK_RISK_FREE = 0.025


def default_risk_free(currency: str) -> float:
    return DEFAULT_RISK_FREE.get(currency, FALLBACK_RISK_FREE)


def _parse_ts(value: str) -> datetime.datetime:
    parsed = datetime.datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=datetime.UTC)


def span_year(span: str) -> int | None:
    """The calendar year a span like "2025" names, or None for the rolling spans."""
    return int(span) if len(span) == 4 and span.isdigit() else None


def is_valid_span(span: str, today: datetime.date, span_days: dict[str, int | None]) -> bool:
    year = span_year(span)
    if year is not None:
        return 2000 <= year <= today.year
    return span == "ytd" or span in span_days


def span_start(span: str, today: datetime.date, span_days: dict[str, int | None]) -> datetime.date | None:
    """First local day of the span, or None for all time."""
    year = span_year(span)
    if year is not None:
        return datetime.date(year, 1, 1)
    if span == "ytd":
        return datetime.date(today.year, 1, 1)
    days = span_days.get(span)
    return today - datetime.timedelta(days=days) if days is not None else None


def span_end(span: str) -> datetime.date | None:
    """Last local day of the span, or None when it runs up to today."""
    year = span_year(span)
    return datetime.date(year, 12, 31) if year is not None else None


def last_snapshot_per_day(rows: list[dict], zone: datetime.tzinfo) -> list[tuple[datetime.date, datetime.datetime, dict]]:
    """[(local day, snapshot time, row)] keeping each local day's last snapshot, oldest first."""
    by_day: dict[datetime.date, tuple[datetime.datetime, dict]] = {}
    for row in rows:
        at = _parse_ts(row[T212_VALUE_HISTORY_COLUMNS.SNAPSHOT_AT.value])
        day = at.astimezone(zone).date()
        if day not in by_day or at >= by_day[day][0]:
            by_day[day] = (at, row)
    return [(day, at, row) for day, (at, row) in sorted(by_day.items())]


def compute_metrics(
    *,
    history_rows: list[dict],
    cash_flow_rows: list[dict],
    cash_flows_complete: bool,
    position_rows: list[dict],
    fx: FxHistory,
    currency: str,
    span: str,
    span_days: dict[str, int | None],
    tz: str,
    risk_free: float | None,
    benchmark: Benchmark | None,
    benchmark_prices: list[tuple[datetime.date, float]],
    today: datetime.date | None = None,
) -> dict:
    zone = ZoneInfo(tz)
    today = today or datetime.datetime.now(zone).date()
    risk_free_rate = risk_free if risk_free is not None else default_risk_free(currency)

    daily = last_snapshot_per_day(history_rows, zone)

    # --- Cash flows (deposits / withdrawals only), each at its own day's rate ---------------------
    flows: list[tuple[datetime.datetime, float]] = []
    interest_by_month: dict[str, float] = defaultdict(float)
    fees_by_month: dict[str, float] = defaultdict(float)
    interest_total = 0.0
    fees_total = 0.0
    for row in cash_flow_rows:
        at = _parse_ts(row[T212_CASH_FLOWS_COLUMNS.OCCURRED_AT.value])
        kind = (row.get(T212_CASH_FLOWS_COLUMNS.TYPE.value) or "").upper()
        amount = float(row[T212_CASH_FLOWS_COLUMNS.AMOUNT.value])
        rate = fx.rate(row.get(T212_CASH_FLOWS_COLUMNS.CURRENCY.value), currency, at.astimezone(zone).date())
        month = at.astimezone(zone).strftime("%Y-%m")
        moved = net_amount(kind, amount)
        if moved:
            flows.append((at, moved * rate))
        elif kind.startswith("INTEREST"):
            interest_by_month[month] += amount * rate
            interest_total += amount * rate
        elif kind == "FEE":
            fees_by_month[month] += -abs(amount) * rate
            fees_total += -abs(amount) * rate
    flows.sort(key=lambda item: item[0])

    # --- Daily values, each at its own day's rate ----------------------------------------------
    def value_of(day: datetime.date, row: dict) -> float:
        rate = fx.rate(row.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), currency, day)
        return float(row[T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value]) * rate

    latest_value = None
    latest_row = None
    if daily:
        last_day, _, latest_row = daily[-1]
        latest_value = float(latest_row[T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value]) * fx.rate(
            latest_row.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), currency, today
        )

    # --- All-time money figures -----------------------------------------------------------------
    net_deposits = sum(amount for _, amount in flows) if cash_flows_complete else None
    total_gain = latest_value - net_deposits if latest_value is not None and net_deposits is not None else None
    xirr_all_time = None
    if cash_flows_complete and latest_value is not None and flows:
        xirr_flows = [(at.astimezone(zone).date(), -amount) for at, amount in flows]
        xirr_flows.append((today, latest_value))
        xirr_all_time = pm.xirr(xirr_flows)

    # --- Span: TWR, drawdown, risk ---------------------------------------------------------------
    start = span_start(span, today, span_days)
    end = span_end(span)
    in_span = [item for item in daily if (start is None or item[0] >= start) and (end is None or item[0] <= end)]
    days = [day for day, _, _ in in_span]
    times = [at for _, at, _ in in_span]
    values = [value_of(day, row) for day, _, row in in_span]
    span_flows = pm.bucket_flows(times, flows) if cash_flows_complete else [0.0] * len(values)
    index = pm.twr_index(values, span_flows)
    returns = pm.daily_returns(values, span_flows)
    risk_returns = pm.weekday_returns(days, returns)
    twr = pm.total_return(index)
    span_length = (days[-1] - days[0]).days if len(days) >= 2 else 0
    period_gain = (values[-1] - values[0] - sum(span_flows[1:])) if len(values) >= 2 else None

    # --- Benchmark, aligned to the portfolio's days ----------------------------------------------
    benchmark_series: list[float | None] = []
    benchmark_return = None
    if benchmark and benchmark_prices and days:
        price_days = [d for d, _ in benchmark_prices]
        raw: list[float | None] = []
        for day in days:
            i = bisect.bisect_right(price_days, day) - 1
            if i < 0:
                raw.append(None)
                continue
            raw.append(benchmark_prices[i][1] * fx.rate(benchmark.currency, currency, day))
        benchmark_series = pm.rebase(raw)
        known = [x for x in benchmark_series if x is not None]
        # Only a fair comparison when the benchmark covers the span's first day.
        if raw and raw[0] is not None and len(known) >= 2:
            benchmark_return = known[-1] / known[0] - 1.0

    # --- Gain split (current state, all time) ----------------------------------------------------
    gain_split = None
    if total_gain is not None:
        price = 0.0
        fx_part = 0.0
        has_cost = False
        for row in position_rows:
            account_currency = row.get(T212_POSITIONS_COLUMNS.CURRENCY.value)
            rate = fx.rate(account_currency, currency, today)
            pnl = float(row.get(T212_POSITIONS_COLUMNS.UNREALISED_PNL.value) or 0.0) * rate
            fx_impact = row.get(T212_POSITIONS_COLUMNS.FX_IMPACT.value)
            if row.get(T212_POSITIONS_COLUMNS.TOTAL_COST.value) is not None:
                has_cost = True
            fx_value = float(fx_impact) * rate if fx_impact is not None else 0.0
            price += pnl - fx_value
            fx_part += fx_value
        realized = None
        if latest_row is not None and latest_row.get(T212_VALUE_HISTORY_COLUMNS.REALIZED_PNL.value) is not None:
            realized = float(latest_row[T212_VALUE_HISTORY_COLUMNS.REALIZED_PNL.value]) * fx.rate(
                latest_row.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), currency, today
            )
        known_parts = price + fx_part + (realized or 0.0) + interest_total + fees_total
        gain_split = {
            "price": price,
            # Without cost data (legacy sync) the FX part is unknown, not zero.
            "fx": fx_part if has_cost else None,
            "realized": realized,
            "interest": interest_total,
            "fees": fees_total,
            "other": total_gain - known_parts,
            "total": total_gain,
        }

    # --- Series for the chart ---------------------------------------------------------------------
    series = [
        {
            "date": day.isoformat(),
            "value": value,
            "twr_index": idx,
            "benchmark_index": benchmark_series[i] if benchmark_series else None,
        }
        for i, (day, value, idx) in enumerate(zip(days, values, index, strict=False))
    ]

    months = sorted(set(interest_by_month) | set(fees_by_month))
    income = [
        {"month": month, "interest": interest_by_month.get(month, 0.0), "fees": fees_by_month.get(month, 0.0)}
        for month in months
    ]

    return {
        "currency": currency,
        "span": span,
        "start_date": days[0].isoformat() if days else None,
        "end_date": days[-1].isoformat() if days else None,
        "tracking_since": daily[0][0].isoformat() if daily else None,
        # Past calendar years with any value history, newest first: the year picks the UI offers.
        "years": sorted({day.year for day, _, _ in daily if day.year < today.year}, reverse=True),
        "value": latest_value,
        "net_deposits": net_deposits,
        "total_gain": total_gain,
        "xirr_all_time": xirr_all_time,
        "twr": twr,
        "twr_annualized": pm.annualize(twr, span_length),
        "span_days": span_length,
        "period_gain": period_gain,
        "max_drawdown": pm.max_drawdown(index) if len(index) >= 2 else None,
        "volatility": pm.volatility(risk_returns),
        "sharpe": pm.sharpe(risk_returns, risk_free_rate),
        "risk_free_rate": risk_free_rate,
        "risk_samples": len(risk_returns),
        "risk_reliable": len(risk_returns) >= pm.MIN_RELIABLE_RISK_SAMPLES,
        "benchmark_key": benchmark.key if benchmark else None,
        "benchmark_return": benchmark_return,
        "benchmarks": [{"key": b.key, "name": b.name, "symbol": b.symbol} for b in BENCHMARKS],
        "gain_split": gain_split,
        "income": income,
        "interest_total": interest_total,
        "fees_total": fees_total,
        "series": series,
    }
