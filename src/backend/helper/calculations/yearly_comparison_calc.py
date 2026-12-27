"""A year against the one before it, and its spending by tag and by merchant. No database."""

from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date

import polars as pl

from ...schemas.base import YearlyCategory, YearlyChange, YearlyComparison, YearlyMerchant, YearlyTag
from ..columns import TRANSACTIONS_COLUMNS

TOP_MERCHANTS = 6


@dataclass(frozen=True)
class ComparisonWindow:
    """January 1 to `until` against January 1 to `previous_until` of the year before."""
    until: date
    previous_until: date


def _year_before(day: date) -> date:
    return day.replace(year=day.year - 1, day=28) if (day.month, day.day) == (2, 29) else day.replace(year=day.year - 1)


def comparison_window(year: int, today: date, first_day: str | None) -> ComparisonWindow | None:
    """
    The days to compare: the whole year, or up to today for the current one. None for a year still
    to come, and when records of the year before don't begin in January, because half a year
    against a whole one says nothing. `first_day` is the first transaction of the two years.
    """
    if year > today.year or first_day is None or first_day[:7] > f"{year - 1:04d}-01":
        return None
    until = min(today, date(year, 12, 31))
    return ComparisonWindow(until, _year_before(until))


def _change(current: float, previous: float) -> YearlyChange:
    return YearlyChange(
        previous=round(previous, 2),
        change=round(current - previous, 2),
        change_pct=round((current / previous - 1) * 100, 1) if previous > 0 else None,
    )


def compare_totals(window: ComparisonWindow, current: dict[str, float], previous: dict[str, float]) -> YearlyComparison:
    """Both dicts are YearlyTotals."""
    fields = ("income", "expense", "saving", "investment", "profit", "net_cash_flow")
    return YearlyComparison(
        year=window.previous_until.year,
        until=window.previous_until,
        **{name: _change(current[name], previous[name]) for name in fields},
    )


def _category_totals(df: pl.DataFrame) -> dict[str, tuple[int | None, float]]:
    """Name -> (id, total), added up the way the page's Expenses are."""
    if df.is_empty():
        return {}
    grouped = (
        df.filter(pl.col("category_type") == "expense")
        .group_by("category_name")
        .agg(pl.col(TRANSACTIONS_COLUMNS.CATEGORY_ID.value).first().alias("id"), pl.col("abs_amount").sum().alias("total"))
    )
    return {row["category_name"]: (row["id"], row["total"]) for row in grouped.iter_rows(named=True)}


def compare_categories(df: pl.DataFrame, previous_df: pl.DataFrame | None) -> list[YearlyCategory]:
    """Expense categories of either year, the largest this year first."""
    now = _category_totals(df)
    before = _category_totals(previous_df) if previous_df is not None else {}
    rows = [
        YearlyCategory(
            category_id=(now.get(name) or before[name])[0],
            name=name,
            total=round(now[name][1], 2) if name in now else 0.0,
            previous=None if previous_df is None else round(before[name][1], 2) if name in before else 0.0,
        )
        for name in now.keys() | before.keys()
    ]
    return sorted(rows, key=lambda c: (-c.total, -(c.previous or 0.0), c.name))


def tag_and_merchant_totals(rows: Iterable[dict], base_currency: str) -> tuple[list[YearlyTag], list[YearlyMerchant]]:
    """Spending of transaction rows by tag and by merchant; one that only gave money back is left out."""
    from ..exchange_rates import get_rate

    tags: dict[int, YearlyTag] = {}
    merchants: dict[str, YearlyMerchant] = {}
    for row in rows:
        if (row.get("dim_categories_users") or {}).get("type") != "expense":
            continue
        currency = (row.get("dim_accounts") or {}).get("currency") or base_currency
        # Selected as the user's own part (COUNTED_AMOUNT_AS_AMOUNT).
        spent = -float(row[TRANSACTIONS_COLUMNS.AMOUNT.value]) * get_rate(currency, base_currency)
        groups: list[YearlyTag | YearlyMerchant] = []
        for link in row.get("fct_transaction_tags") or []:
            if tag := link.get("dim_tags"):
                groups.append(tags.setdefault(
                    tag["tags_id_pk"], YearlyTag(tag_id=tag["tags_id_pk"], name=tag["tag_name"], total=0, count=0)
                ))
        if name := row.get(TRANSACTIONS_COLUMNS.MERCHANT.value):
            groups.append(merchants.setdefault(name, YearlyMerchant(name=name, total=0, count=0)))
        for group in groups:
            group.total += spent
            group.count += 1

    for group in (*tags.values(), *merchants.values()):
        group.total = round(group.total, 2)
    return (
        sorted((t for t in tags.values() if t.total > 0), key=lambda t: (-t.total, t.name)),
        sorted((m for m in merchants.values() if m.total > 0), key=lambda m: (-m.total, m.name))[:TOP_MERCHANTS],
    )
