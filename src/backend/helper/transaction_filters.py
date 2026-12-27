"""
Turn the transactions page's filter params into PostgREST conditions.

This lives here rather than in the router because it is the single place both
`GET /transactions/` and `GET /transactions/summary` decide *which rows count* — if the
two ever drift, the list and the total shown above it silently disagree. Keeping it pure
(a query builder in, the same builder out) also keeps it testable without a database.
"""

import calendar
import uuid
from datetime import date
from urllib.parse import unquote

import fastapi
from fastapi import status

from .columns import TRANSACTIONS_COLUMNS


def split_csv(value: str | None) -> list[str]:
    """
    Split a multi-value filter param.

    The picker filters (category, account, fund, type, tag, month) each send their
    selection as one comma-separated param rather than a repeated one, because the
    frontend mirrors every filter into the URL and session storage as a single string. A
    lone value parses to a one-element list, so single selections need no special case.
    """
    if not value:
        return []
    return [part for part in (piece.strip() for piece in value.split(",")) if part]


def add_or_group(query, clause: str):
    """
    Attach a PostgREST `or=(...)` group to a query.

    postgrest-py's `.or_()` appends an `or=` param rather than replacing it, which matters:
    the month and savings-fund filters can both need an or-group on the same request, and
    PostgREST ANDs separate groups together — exactly the semantics we want between two filters.
    """
    return query.or_(clause)


def quote_or_value(value: str) -> str:
    """A value inside an or-group, quoted so that commas, dots and brackets in it are not syntax."""
    escaped = value.replace("\\", "\\\\").replace('"', '\\"')
    return f'"{escaped}"'


def month_or_clause(months: list[str]) -> str:
    """
    Build the or-group matching any of `months`, each given as `YYYY-MM`.

    A set of months is not a date range — Jan + Mar is two disjoint spans — so this
    expands to one `and(date.gte.first,date.lte.last)` per month. Each month carries its
    own year, so the clause never has to be read together with the start/end date bounds.
    """
    parts = []
    for token in months:
        try:
            year_text, month_text = token.split("-")
            year, month = int(year_text), int(month_text)
            last_day = calendar.monthrange(year, month)[1]
        except (ValueError, calendar.IllegalMonthError) as exc:
            raise fastapi.HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid month filter '{token}', expected YYYY-MM",
            ) from exc
        column = TRANSACTIONS_COLUMNS.DATE.value
        parts.append(
            f"and({column}.gte.{year:04d}-{month:02d}-01,"
            f"{column}.lte.{year:04d}-{month:02d}-{last_day:02d})"
        )
    return ",".join(parts)


def apply_common_filters(
    query,
    start_date: date | None = None,
    end_date: date | None = None,
    category_id: str | None = None,
    account_id: str | None = None,
    savings_fund_id: str | None = None,
    category_type: str | None = None,
    min_amount: float | None = None,
    max_amount: float | None = None,
    search: str | None = None,
    tag_id: str | None = None,
    months: str | None = None,
    import_batch_id: str | None = None,
    merchant: str | None = None,
    one_off: bool | None = None,
):
    """Apply all shared filter conditions to a query builder."""
    if start_date:
        query = query.gte(TRANSACTIONS_COLUMNS.DATE.value, start_date.isoformat())
    if end_date:
        query = query.lte(TRANSACTIONS_COLUMNS.DATE.value, end_date.isoformat())
    if month_list := split_csv(months):
        query = add_or_group(query, month_or_clause(month_list))
    if category_ids := split_csv(category_id):
        query = query.in_(TRANSACTIONS_COLUMNS.CATEGORY_ID.value, category_ids)
    if account_ids := split_csv(account_id):
        query = query.in_(TRANSACTIONS_COLUMNS.ACCOUNT_ID.value, account_ids)
    if fund_ids := split_csv(savings_fund_id):
        # "none" is the sentinel for unassigned. IN never matches NULL, so combining it
        # with real fund ids needs an or-group rather than a single condition.
        column = TRANSACTIONS_COLUMNS.SAVINGS_FUND_ID.value
        unassigned = any(fund.lower() == "none" for fund in fund_ids)
        assigned = [fund for fund in fund_ids if fund.lower() != "none"]
        if unassigned and assigned:
            query = add_or_group(query, f"{column}.is.null,{column}.in.({','.join(assigned)})")
        elif unassigned:
            query = query.is_(column, "null")
        else:
            query = query.in_(column, assigned)
    if category_types := split_csv(category_type):
        query = query.in_("dim_categories_users.type", category_types)
    if min_amount is not None:
        query = query.gte(TRANSACTIONS_COLUMNS.AMOUNT.value, min_amount)
    if max_amount is not None:
        query = query.lte(TRANSACTIONS_COLUMNS.AMOUNT.value, max_amount)
    if search:
        pattern = quote_or_value(f"%{search}%")
        query = add_or_group(
            query,
            f"{TRANSACTIONS_COLUMNS.MERCHANT.value}.ilike.{pattern},{TRANSACTIONS_COLUMNS.NOTES.value}.ilike.{pattern}",
        )
    if merchants := split_csv(merchant):
        # Names may contain a comma, so the client percent-encodes each one before joining them.
        query = query.in_(TRANSACTIONS_COLUMNS.MERCHANT.value, [unquote(name) for name in merchants])
    if tag_ids := split_csv(tag_id):
        query = query.in_("fct_transaction_tags.tag_id_fk", tag_ids)
    if one_off is not None:
        query = query.eq(TRANSACTIONS_COLUMNS.IS_ONE_OFF.value, one_off)
    if import_batch_id:
        try:
            uuid.UUID(import_batch_id)
        except ValueError as exc:
            raise fastapi.HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Invalid import filter '{import_batch_id}'",
            ) from exc
        query = query.eq(TRANSACTIONS_COLUMNS.IMPORT_BATCH_ID.value, import_batch_id)
    return query


# PostgREST caps one response at 1000 rows. postgrest-py 2.x's range(start, end) is INCLUSIVE
# (it sends limit = end - start + 1), so a page is range(offset, offset + size - 1).
_PAGE_SIZE = 1000


def fetch_all_pages(query, page_size: int = _PAGE_SIZE) -> list[dict]:
    """
    Every row of a filtered query, paging past the 1000-row cap. The query must already be
    ordered by something unique (the id), or pages can overlap or skip rows.

    Without this, a summary over more than 1000 transactions (a busy year) was silently the
    sum of the first 1000 only.
    """
    rows: list[dict] = []
    offset = 0
    while True:
        batch = query.range(offset, offset + page_size - 1).execute().data or []
        rows.extend(batch)
        if len(batch) < page_size:
            return rows
        offset += page_size


def summarise_amounts(rows: list[dict], base_currency: str, get_rate, *, by_day: bool = False) -> tuple[float, dict[str, float] | None]:
    """
    (total, day_totals) in base_currency for summary rows.

    The total is every matching row, as the page header has always shown it. day_totals -- only
    when asked for -- is the net per date with `exclude` rows (transfers between your own
    accounts, starting balances) left out, so moving money between accounts doesn't show as a
    day of spending or income.
    """
    total = 0.0
    days: dict[str, float] = {}
    for row in rows:
        currency = (row.get("dim_accounts") or {}).get("currency") or base_currency
        amount = float(row["amount"]) * get_rate(currency, base_currency)
        total += amount
        if by_day:
            category = row.get("dim_categories_users") or {}
            if category.get("type") != "exclude" and row.get("date"):
                days[row["date"]] = days.get(row["date"], 0.0) + amount
    day_totals = {day: round(value, 2) for day, value in days.items()} if by_day else None
    return round(total, 2), day_totals
