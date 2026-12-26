"""The figures on one merchant's page."""

from __future__ import annotations

import datetime
from collections import Counter, defaultdict
from collections.abc import Callable
from typing import Any

# Not money the user earned or spent: moves between their own accounts, starting balances.
_IGNORED = frozenset({"exclude", "transfer"})
_INVESTED = frozenset({"investment", "saving"})
KINDS = ("spent", "received", "invested")


def kind_of(row: dict[str, Any]) -> str | None:
    """What a transaction is to the user: money spent, money received, or money put into investing or saving."""
    category_type = (row.get("dim_categories_users") or {}).get("type")
    if category_type in _IGNORED:
        return None
    if category_type == "income":
        return "received"
    if category_type in _INVESTED:
        return "invested"
    return "spent"


def is_counted_event(row: dict[str, Any]) -> bool:
    """One purchase, payment or transfer, as opposed to a refund or a withdrawal that only lowers a total."""
    kind = kind_of(row)
    if kind is None:
        return False
    amount = float(row["amount"])
    return amount > 0 if kind == "received" else amount < 0


def merchant_figures(
    rows: list[dict[str, Any]],
    *,
    today: datetime.date,
    base_currency: str,
    get_rate: Callable[[str | None, str | None], float],
) -> dict[str, Any]:
    """
    rows: all of the merchant's transactions, {date, amount, counted_amount, dim_accounts:
    {currency}, dim_categories_users: {type, category_name}}.

    Each transaction is spent (expense categories), received (income categories) or invested
    (investment and saving categories); the kinds are never added together. A refund lowers
    `spent`, it is not a purchase. `year` is the current year, or the last earlier one with
    activity, so a merchant from two years ago doesn't open on zeros. `kinds` holds, for each kind
    the merchant has in `year`: total, count, per month, average, last year's average and the part
    of the total that counts toward the share of all such money.
    """
    by_month: dict[str, defaultdict[tuple[int, int], float]] = {k: defaultdict(float) for k in KINDS}
    in_share_by_year: dict[str, defaultdict[int, float]] = {k: defaultdict(float) for k in KINDS}
    events: dict[str, Counter[int]] = {k: Counter() for k in KINDS}
    seen: dict[str, Counter[int]] = {k: Counter() for k in KINDS}
    categories: Counter[str] = Counter()
    for row in rows:
        kind = kind_of(row)
        if kind is None:
            continue
        category = row.get("dim_categories_users") or {}
        day = datetime.date.fromisoformat(str(row["date"])[:10])
        currency = (row.get("dim_accounts") or {}).get("currency") or base_currency
        amount = float(row["counted_amount"]) * get_rate(currency, base_currency)
        value = amount if kind == "received" else -amount
        by_month[kind][(day.year, day.month)] += value
        seen[kind][day.year] += 1
        if kind != "spent" or category.get("type") == "expense":
            in_share_by_year[kind][day.year] += value
        if is_counted_event(row):
            events[kind][day.year] += 1
            if kind == "spent" and category.get("category_name"):
                categories[category["category_name"]] += 1

    active_years = [y for k in KINDS for y in seen[k] if y <= today.year]
    year = max(active_years, default=today.year)
    last_month = today.month if year == today.year else 12
    # Something dated later this year (paid ahead) needs its bar too.
    last_month = max([last_month, *(m for k in KINDS for (y, m) in by_month[k] if y == year)])

    def total(kind: str, of: int) -> float:
        return sum(amount for (y, _), amount in by_month[kind].items() if y == of)

    kinds: dict[str, dict[str, Any]] = {}
    for kind in KINDS:
        if not seen[kind][year]:
            continue
        count = events[kind][year]
        previous = events[kind][year - 1]
        kinds[kind] = {
            "total": round(total(kind, year), 2),
            "count": count,
            "per_month": round(count / last_month, 2),
            "average": round(total(kind, year) / count, 2) if count else None,
            "average_last_year": round(total(kind, year - 1) / previous, 2) if previous else None,
            "share_part": in_share_by_year[kind][year],
        }
    return {
        "year": year,
        "usual_category": categories.most_common(1)[0][0] if categories else None,
        "kinds": kinds,
        "net": round(kinds["received"]["total"] - kinds["spent"]["total"], 2) if "received" in kinds and "spent" in kinds else None,
        "months": [
            {"month": month, **{k: round(by_month[k][(year, month)], 2) for k in KINDS}}
            for month in range(1, last_month + 1)
        ],
    }
