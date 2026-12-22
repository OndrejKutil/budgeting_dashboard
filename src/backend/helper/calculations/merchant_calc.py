"""The figures on one merchant's page."""

from __future__ import annotations

import datetime
from collections import Counter, defaultdict
from collections.abc import Callable
from typing import Any

# Not spending: money coming in, and moves between the user's own accounts.
_NOT_SPENDING = frozenset({"income", "exclude", "transfer"})


def is_purchase(row: dict[str, Any]) -> bool:
    """Money out that counts as spending."""
    return float(row["amount"]) < 0 and (row.get("dim_categories_users") or {}).get("type") not in _NOT_SPENDING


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

    A purchase is money out; a refund lowers what was spent but isn't a purchase. `year` is the
    current year, or the last earlier one with a purchase, so a merchant from two years ago doesn't
    open on zeros. `expense` is the part of `spent` in expense categories, to compare with all
    expenses.
    """
    spent_by_month: defaultdict[tuple[int, int], float] = defaultdict(float)
    expense_by_year: defaultdict[int, float] = defaultdict(float)
    purchases: Counter[int] = Counter()
    categories: Counter[str] = Counter()
    for row in rows:
        category = row.get("dim_categories_users") or {}
        if category.get("type") in _NOT_SPENDING:
            continue
        day = datetime.date.fromisoformat(str(row["date"])[:10])
        currency = (row.get("dim_accounts") or {}).get("currency") or base_currency
        spent = -float(row["counted_amount"]) * get_rate(currency, base_currency)
        spent_by_month[(day.year, day.month)] += spent
        if category.get("type") == "expense":
            expense_by_year[day.year] += spent
        if is_purchase(row):
            purchases[day.year] += 1
            if category.get("category_name"):
                categories[category["category_name"]] += 1

    past_years = [y for y in purchases if y <= today.year]
    year = max(past_years, default=today.year)
    last_month = today.month if year == today.year else 12

    def total(of: int) -> float:
        return sum(amount for (y, _), amount in spent_by_month.items() if y == of)

    def average(of: int) -> float | None:
        return round(total(of) / purchases[of], 2) if purchases[of] else None

    # A purchase dated later this year (paid ahead) needs its bar too.
    last_month = max([last_month, *(m for (y, m) in spent_by_month if y == year)])
    return {
        "year": year,
        "usual_category": categories.most_common(1)[0][0] if categories else None,
        "spent": round(total(year), 2),
        "expense": expense_by_year[year],
        "purchases": purchases[year],
        "purchases_per_month": round(purchases[year] / last_month, 2),
        "average_purchase": average(year),
        "average_purchase_last_year": average(year - 1),
        "months": [
            {"month": month, "amount": round(spent_by_month[(year, month)], 2)} for month in range(1, last_month + 1)
        ],
    }
