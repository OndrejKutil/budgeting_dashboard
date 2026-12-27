"""
Expected spending by the end of the month, per expense category and in total.

Everything here is pure (no database). What is still to come this month has two parts:

1. Known payments: recurring templates that are due later this month, and payments already
   entered with a later date. The caller finds them (see monthly_forecast_calc.py) and marks
   the past payments of the same templates as `planned`, so they aren't counted a second time
   in part 2.
2. The rest, estimated per category from the same category's past months:
   - A bill (about the same number of payments and the same total every month: rent, electricity)
     is expected in full until it has been paid, however early or late in the month that is.
   - Anything else is expected to spend what it spent after this day of the month in past
     months. Recent months weigh more, and one unusually large purchase is cut down so it isn't
     expected again.
   - A category without enough history shows its plain monthly average.

The range comes from putting together random past months, category by category, with a fixed
seed, so the same data always gives the same numbers.

Backtesting on made-up data also tried weekday patterns, spreading spending evenly over the
month, and scaling by the pace of the month so far. None of them helped enough to keep.
"""

import calendar
import math
import random
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from datetime import date
from itertools import accumulate
from operator import add
from statistics import mean, median
from typing import Literal

# How many past months are looked at, and after how many months a month counts half as much.
WINDOW_MONTHS = 12
HALF_LIFE_MONTHS = 6
# "Usual month" is the same six-month average as everywhere else in the app.
USUAL_MONTHS = 6
# A category needs this many full months since its first payment to be forecast.
MIN_CATEGORY_MONTHS = 3
# Payments above this many times the category's typical payment count as one-offs, unless
# payments that large are common in the category.
ONE_OFF_FACTOR = 5
COMMON_SHARE = 0.9
# What makes a category a bill: this few payments a month, the same number of them in most of
# the last months, and monthly totals this close to each other.
BILL_MAX_PAYMENTS = 3
BILL_MONTHS = 6
BILL_REGULARITY = 0.8
BILL_SPREAD = 0.35

LOW_QUANTILE, HIGH_QUANTILE = 0.1, 0.9
SIMULATIONS = 1000
SEED = 20261222

BACKTEST_DAYS = (5, 10, 15, 20, 25)
BACKTEST_MIDPOINT = 15
BACKTEST_MAX_MONTHS = 12
BACKTEST_SIMULATIONS = 200
MIN_FULL_MONTHS = 4

Kind = Literal["done", "fixed", "range", "average"]


@dataclass(frozen=True)
class Payment:
    """One expense, as a positive amount in the display currency."""
    date: date
    category: str
    amount: float
    # Belongs to an active recurring template, so the estimate for the rest leaves it out.
    planned: bool = False


@dataclass(frozen=True)
class CategoryForecast:
    category: str
    spent: float
    expected: float
    low: float
    high: float
    usual: float
    kind: Kind


@dataclass(frozen=True)
class MonthForecast:
    spent: float
    expected: float
    low: float
    high: float
    usual: float
    categories: list[CategoryForecast]
    # Cumulative values for each day from the forecast day to the end of the month.
    path: list[float]
    path_low: list[float]
    path_high: list[float]


@dataclass(frozen=True)
class DayErrors:
    """Average misses of the month's total when forecasting on this day of the month."""
    day: int
    model: float
    average: float
    run_rate: float
    in_range: float  # share of months whose real total was inside the range


@dataclass(frozen=True)
class Backtest:
    months: int
    days: list[DayErrors] = field(default_factory=list)

    @property
    def beats_average(self) -> bool:
        """Better than the plain average over all checked days, and also in the middle of a month."""
        middle = next((d for d in self.days if d.day == BACKTEST_MIDPOINT), None)
        return (
            middle is not None
            and middle.model < middle.average
            and sum(d.model for d in self.days) < sum(d.average for d in self.days)
        )


def month_key(d: date) -> int:
    """Months as consecutive numbers."""
    return d.year * 12 + d.month - 1


def month_length(month: int) -> int:
    return calendar.monthrange(month // 12, month % 12 + 1)[1]


# Payments as (day of month, amount, planned), sorted by day, by category and month.
_Entry = tuple[int, float, bool]


class SpendingHistory:
    """Payments sorted into categories and months."""

    def __init__(self, payments: Iterable[Payment]):
        self.by_category: dict[str, dict[int, list[_Entry]]] = {}
        first: date | None = None
        months: set[int] = set()
        for p in sorted(payments, key=lambda p: (p.date, p.category, p.amount)):
            first = first or p.date
            month = month_key(p.date)
            months.add(month)
            self.by_category.setdefault(p.category, {}).setdefault(month, []).append(
                (p.date.day, p.amount, p.planned)
            )
        # The first month usually starts somewhere in the middle, so it only counts when it
        # starts on the 1st. Months without a single expense weren't recorded.
        if first and first.day != 1:
            months.discard(month_key(first))
        self.full_months = sorted(months)

    def before(self, month: int) -> list[int]:
        return [m for m in self.full_months if m < month]


def _total(entries: Iterable[_Entry]) -> float:
    return sum(amount for _, amount, _ in entries)


def _weights(count: int) -> list[float]:
    return [0.5 ** ((count - 1 - i) / HALF_LIFE_MONTHS) for i in range(count)]


def _widening(months: int) -> float:
    """
    How much wider than the past months themselves the range has to be. The fewer months there
    are, the less they say about the next one; this is the usual prediction interval (with the
    quantile of Student's t approximated).
    """
    freedom = max(1, months - 1)
    return (1 + 0.66 / freedom) * math.sqrt((months + 1) / freedom)


def _quantile(ordered: Sequence[float], q: float) -> float:
    position = q * (len(ordered) - 1)
    below = int(position)
    above = min(below + 1, len(ordered) - 1)
    return ordered[below] + (ordered[above] - ordered[below]) * (position - below)


def _likely_range(values: Iterable[float], expected: float, floor: float, widening: float) -> tuple[float, float]:
    ordered = sorted(values)
    low = expected - widening * max(0.0, expected - _quantile(ordered, LOW_QUANTILE))
    high = expected + widening * max(0.0, _quantile(ordered, HIGH_QUANTILE) - expected)
    # Refunds can bring the expected total below what is already spent.
    return max(min(floor, expected), low), high


def _cumulative(entries: Iterable[tuple[int, float]], day: int, last: int) -> list[float]:
    """Running totals for the days after `day`; index 0 is `day` itself (always 0)."""
    daily = [0.0] * (last - day + 1)
    for d, amount in entries:
        daily[min(max(d, day + 1), last) - day] += amount
    return list(accumulate(daily))


@dataclass
class _Outlook:
    """What a category may still spend: one running total per past month, and the expected one."""
    expected: list[float]
    samples: list[list[float]]
    weights: list[float]

    def without(self, entered: list[float]) -> "_Outlook":
        def rest(path: list[float]) -> list[float]:
            return [max(0.0, value - known) for value, known in zip(path, entered, strict=True)]

        return _Outlook(rest(self.expected), [rest(s) for s in self.samples], self.weights)


def _bill_outlook(past: list[list[_Entry]], current: list[_Entry], day: int, last: int) -> _Outlook | None:
    """The outlook of a category that is a bill, or None when it isn't one."""
    recent = past[-BILL_MONTHS:]
    if len(recent) < MIN_CATEGORY_MONTHS:
        return None
    count = round(median(len(m) for m in recent))
    regular = [m for m in recent if len(m) == count]
    if not 1 <= count <= BILL_MAX_PAYMENTS or len(regular) < BILL_REGULARITY * len(recent):
        return None
    typical = median(_total(m) for m in regular)
    if any(abs(_total(m) - typical) > BILL_SPREAD * typical for m in regular):
        return None

    spent = _total(current)
    samples = []
    for month in regular:
        to_come = month[len(current):]
        left = max(0.0, _total(month) - spent)
        share = left / _total(to_come) if to_come and _total(to_come) else 0.0
        samples.append(_cumulative(((d, amount * share) for d, amount, _ in to_come), day, last))
    weights = _weights(len(samples))
    return _Outlook(_weighted_mean(samples, weights), samples, weights)


def _weighted_mean(samples: list[list[float]], weights: list[float]) -> list[float]:
    total = sum(weights)
    return [sum(w * v for w, v in zip(weights, values, strict=True)) / total for values in zip(*samples, strict=True)]


def _irregular_outlook(past: list[list[_Entry]], day: int, last: int) -> _Outlook:
    amounts = sorted(amount for m in past for _, amount, _ in m)
    cap = max(ONE_OFF_FACTOR * median(amounts), _quantile(amounts, COMMON_SHARE)) if amounts else 0.0

    def rest(limit: float) -> list[list[float]]:
        return [
            _cumulative(((d, min(amount, limit)) for d, amount, _ in m if min(d, last) > day), day, last)
            for m in past
        ]

    weights = _weights(len(past))
    # The range keeps the large purchases at their real size: they are rare, not impossible.
    return _Outlook(_weighted_mean(rest(cap), weights), rest(float("inf")), weights)


def forecast_month(
    history: SpendingHistory,
    month: int,
    day: int,
    known: Sequence[Payment] = (),
    simulations: int = SIMULATIONS,
) -> MonthForecast:
    """
    Forecast `month` standing at the end of `day`. Payments of the month after `day` are ignored;
    ones that are certain to come belong in `known`. Those that aren't `planned` (an ordinary
    payment entered ahead of its date) use up the estimate for their category.
    """
    last = month_length(month)
    past_months = history.before(month)[-WINDOW_MONTHS:]
    widening = _widening(max(1, len(past_months)))
    steps = last - day + 1
    rng = random.Random(SEED)
    total_path = [0.0] * steps
    total_certain = [0.0] * steps
    totals = [[0.0] * simulations for _ in range(steps)]
    categories: list[CategoryForecast] = []

    known_by_category: dict[str, list[_Entry]] = {}
    for p in known:
        known_by_category.setdefault(p.category, []).append((p.date.day, p.amount, p.planned))

    for name in sorted(history.by_category.keys() | known_by_category.keys()):
        entries = history.by_category.get(name, {})
        current = [e for e in entries.get(month, []) if e[0] <= day]
        spent = _total(current)
        usual_months = past_months[-USUAL_MONTHS:]
        usual = sum(_total(entries.get(m, [])) for m in usual_months) / len(usual_months) if usual_months else 0.0
        known_here = known_by_category.get(name, [])
        certain = _cumulative(((d, amount) for d, amount, _ in known_here), day, last)

        first = min(entries, default=month)
        since_first = [m for m in past_months if m >= first]
        free = [[e for e in entries.get(m, []) if not e[2]] for m in since_first]
        outlook: _Outlook | None = None
        kind: Kind = "range"
        if any(free) and day < last:
            if len(since_first) < MIN_CATEGORY_MONTHS:
                kind = "average"
                left = max(0.0, mean(_total(m) for m in free) - _total(e for e in current if not e[2]))
                even = [left * i / (steps - 1) for i in range(steps)]
                outlook = _Outlook(even, [even], [1.0])
            else:
                outlook = (
                    _bill_outlook(free, [e for e in current if not e[2]], day, last)
                    or _irregular_outlook(free, day, last)
                )

            entered = _cumulative(((d, amount) for d, amount, planned in known_here if not planned), day, last)
            if entered[-1]:
                outlook = outlook.without(entered)
        elif (
            day < last
            and len(since_first) < MIN_CATEGORY_MONTHS
            and not known_here
            and not any(e[2] for m in entries.values() for e in m)
        ):
            kind = "average"

        path = list(map(add, certain, outlook.expected)) if outlook else certain
        expected = spent + path[-1]
        low = high = expected
        if outlook:
            drawn = rng.choices(outlook.samples, outlook.weights, k=simulations)
            for i in range(steps):
                base = certain[i]
                totals[i] = [t + base + s[i] for t, s in zip(totals[i], drawn, strict=True)]
            if kind == "range":
                floor = spent + certain[-1]
                low, high = _likely_range((floor + s[-1] for s in drawn), expected, floor, widening)
        else:
            totals = [[t + base for t in row] for row, base in zip(totals, certain, strict=True)]
        total_path = list(map(add, total_path, path))
        total_certain = list(map(add, total_certain, certain))

        if kind == "range":
            if high - spent < 0.5:
                kind = "done"
            elif high - low < max(0.5, 0.01 * expected):
                kind = "fixed"
        if expected >= 0.5 or usual >= 0.5:
            categories.append(CategoryForecast(name, spent, expected, low, high, usual, kind))

    spent_total = sum(c.spent for c in categories)
    categories.sort(key=lambda c: (-c.expected, c.category))
    ranges = [
        _likely_range(row, expected, floor, widening)
        for row, expected, floor in zip(totals, total_path, total_certain, strict=True)
    ]
    # Money already spent stays spent, so neither edge may go down.
    path_low = list(accumulate((spent_total + low for low, _ in ranges), max))
    path_high = list(accumulate((spent_total + high for _, high in ranges), max))
    return MonthForecast(
        spent=spent_total,
        expected=spent_total + total_path[-1],
        low=path_low[-1],
        high=path_high[-1],
        usual=sum(c.usual for c in categories),
        categories=categories,
        path=[spent_total + v for v in total_path],
        path_low=path_low,
        path_high=path_high,
    )


def usual_path(history: SpendingHistory, month: int) -> list[float]:
    """Running total of an average month (the last six full ones), for each day of `month`."""
    last = month_length(month)
    months = history.before(month)[-USUAL_MONTHS:]
    if not months:
        return []
    entries = ((d, amount) for by_month in history.by_category.values() for m in months
               for d, amount, _ in by_month.get(m, []))
    return [v / len(months) for v in _cumulative(entries, 0, last)[1:]]


def backtest(history: SpendingHistory, before_month: int) -> Backtest:
    """
    Forecast past months as if standing on several of their days, knowing only what was entered
    for earlier days, and compare the misses with two simple guesses: the average month (or what
    was already spent, when that is more), and the spending so far continued in a straight line.

    Recurring templates only describe the present, so past months are forecast without them.
    """
    usable = history.before(before_month)
    tested = [m for m in usable[MIN_FULL_MONTHS - 1:]][-BACKTEST_MAX_MONTHS:]
    if not tested:
        return Backtest(months=0)

    days = []
    for day in BACKTEST_DAYS:
        model, average, run_rate, hits = [], [], [], 0
        for month in tested:
            months = [by_month.get(month, []) for by_month in history.by_category.values()]
            actual = sum(_total(m) for m in months)
            f = forecast_month(history, month, day, simulations=BACKTEST_SIMULATIONS)
            model.append(abs(f.expected - actual))
            average.append(abs(max(f.usual, f.spent) - actual))
            run_rate.append(abs(f.spent / day * month_length(month) - actual))
            hits += f.low - 0.5 <= actual <= f.high + 0.5
        days.append(DayErrors(day, mean(model), mean(average), mean(run_rate), hits / len(tested)))
    return Backtest(months=len(tested), days=days)
