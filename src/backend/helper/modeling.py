"""
The Modeling tab: what a basket of stocks would be worth today had it been bought some years ago,
next to the same money in an all-world index and in a savings account.

Pure calculations on month-end prices already in the display currency. Nothing is rebalanced:
what is bought is held. Before tax and fees.
"""

from dataclasses import dataclass

Month = tuple[int, int]
Levels = dict[Month, float]


class NotEnoughHistory(Exception):
    """The holdings have less than two months of prices in common."""


@dataclass(frozen=True)
class Outcome:
    values: list[float]  # one per month of the period
    paid: float  # all money put in
    yearly_return: float | None  # fraction; None for periods under a year
    worst_fall: float  # fraction, 0.21 = fell 21 % from a peak


@dataclass(frozen=True)
class Period:
    months: list[Month]
    # The symbol whose first price made the period shorter than asked for, if any.
    limited_by: str | None


def _next(month: Month) -> Month:
    year, number = month
    return (year + 1, 1) if number == 12 else (year, number + 1)


def common_period(levels: dict[str, Levels], years: int) -> Period:
    """The last `years` years, cut to the months every series has started and not yet ended in."""
    if not levels or not all(levels.values()):
        raise NotEnoughHistory()
    end = min(max(series) for series in levels.values())
    wanted = (end[0] - years, end[1])
    latest_start_key, first = max(((key, min(series)) for key, series in levels.items()), key=lambda item: item[1])
    month = max(wanted, first)
    months = []
    while month <= end:
        months.append(month)
        month = _next(month)
    if len(months) < 2:
        raise NotEnoughHistory()
    return Period(months, latest_start_key if first > wanted else None)


def _filled(series: Levels, months: list[Month]) -> list[float]:
    """The price in every month of the period; a month without one keeps the last price."""
    last = series[max(month for month in series if month <= months[0])]
    filled = []
    for month in months:
        last = series.get(month, last)
        filled.append(last)
    return filled


def _yearly_monthly_deposits(final: float, deposit: float, count: int) -> float:
    """The steady yearly return that turns the same deposits into the same final value."""
    low, high = -0.5, 0.5  # per month
    for _ in range(100):
        rate = (low + high) / 2
        value = 0.0
        for _month in range(count):
            value = (value + deposit) * (1 + rate)
        low, high = (rate, high) if value < final else (low, rate)
    return float((1 + low) ** 12 - 1)


def simulate(amounts: list[tuple[float, Levels]], months: list[Month], monthly: bool) -> Outcome:
    """
    Buy each (amount, prices) holding, either all in the first month or in equal parts at every
    month but the last, and value it at every month.
    """
    steps = len(months) - 1
    prices = [(amount, _filled(series, months)) for amount, series in amounts]
    total = sum(amount for amount, _ in prices)
    units = [0.0 if monthly else amount / series[0] for amount, series in prices]
    values = []
    for i in range(len(months)):
        if monthly and i < steps:
            units = [held + amount / steps / series[i] for held, (amount, series) in zip(units, prices, strict=True)]
        values.append(sum(held * series[i] for held, (_, series) in zip(units, prices, strict=True)))

    # The fall of what is held, measured as if bought at the start, so new deposits don't hide it.
    peak = worst = 0.0
    for i in range(len(months)):
        worth = sum(amount * series[i] / series[0] for amount, series in prices)
        peak = max(peak, worth)
        worst = max(worst, 1 - worth / peak if peak else 0.0)

    yearly: float | None = None
    if steps >= 12 and total > 0:
        yearly = (
            _yearly_monthly_deposits(values[-1], total / steps, steps) if monthly
            else (values[-1] / total) ** (12 / steps) - 1
        )
    return Outcome(values, total, yearly, worst)


def savings_levels(months: list[Month], yearly_rate: float) -> Levels:
    """A savings account as a price that only grows, so it is bought like anything else."""
    return {month: (1 + yearly_rate) ** (i / 12) for i, month in enumerate(months)}
