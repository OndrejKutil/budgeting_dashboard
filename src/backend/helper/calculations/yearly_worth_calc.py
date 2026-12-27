"""What the user owned on each day of a year: accounts with savings, and investments."""

import datetime
from bisect import bisect_right

from ...data.database import get_db_client
from ...schemas.base import YearlyOneOff, YearlyWorthData
from ..columns import COUNTED_AMOUNT_AS_AMOUNT, T212_VALUE_HISTORY_COLUMNS, TRANSACTIONS_COLUMNS
from ..exchange_rates import get_rate
from ..manual_holdings import ManualPortfolio, build_holdings
from ..market_data import FxHistory, load_fx_history
from ..trading212_metrics import last_snapshot_per_day
from ..transaction_filters import fetch_all_pages
from .net_worth_calc import calculate_net_worth_timeline
from .summary_calc import _fetch_first_transaction_date


def investment_values(
    days: list[datetime.date],
    snapshots: list[dict],
    manual: ManualPortfolio,
    fx: FxHistory,
    currency: str,
) -> tuple[list[float | None], bool]:
    """
    (value on each day or None before the first known one, whether the first day covers everything).

    Trading 212 counts from its first snapshot and a typed-in holding from the day it was added, so
    either can be missing on the first day although the user already owned it.
    """
    synced = last_snapshot_per_day(snapshots, datetime.UTC)
    synced_days = [day for day, _, _ in synced]
    first_manual = manual.first_day
    values: list[float | None] = []
    for day in days:
        i = bisect_right(synced_days, day) - 1
        if i < 0 and (first_manual is None or day < first_manual):
            values.append(None)
            continue
        value = manual.value_on(day)
        if i >= 0:
            row = synced[i][2]
            value += float(row[T212_VALUE_HISTORY_COLUMNS.TOTAL_VALUE.value]) * fx.rate(
                row.get(T212_VALUE_HISTORY_COLUMNS.CURRENCY.value), currency, day
            )
        values.append(round(value, 2))
    start = days[0]
    complete = (not synced_days or synced_days[0] <= start) and not any(
        holding.added_on > start and any(bought_on <= start for bought_on, _, _ in holding.purchases)
        for holding in manual.holdings
    )
    return values, complete


def _load_investments(db, access_token: str, user_id: str, days: list[datetime.date], currency: str) -> tuple[list[float | None], bool]:
    from ...routers.investments import VALUE_HISTORY_TABLE, _connection, _manual_rows

    snapshots: list[dict] = []
    if _connection(db, access_token, user_id)[1]:
        columns = T212_VALUE_HISTORY_COLUMNS
        snapshots = fetch_all_pages(
            db.table(VALUE_HISTORY_TABLE)
            .select(",".join(c.value for c in (columns.ID_PK, columns.SNAPSHOT_AT, columns.TOTAL_VALUE, columns.CURRENCY)))
            .eq(columns.USER_ID_FK.value, user_id)
            .order(columns.SNAPSHOT_AT.value)
            .order(columns.ID_PK.value)
        )
    holding_rows, purchases, prices = _manual_rows(db, user_id)
    holdings = build_holdings(holding_rows, purchases, prices, zone=datetime.UTC)
    currencies = {currency} | {h.currency for h in holdings} | {s[T212_VALUE_HISTORY_COLUMNS.CURRENCY.value] for s in snapshots}
    fx = load_fx_history(db, {c for c in currencies if c}, get_rate)
    return investment_values(days, snapshots, ManualPortfolio(holdings, fx, currency), fx, currency)


def _largest_one_off(db, start: datetime.date, end: datetime.date, currency: str) -> YearlyOneOff | None:
    """
    The largest one-off income or expense, to explain the jump it makes. Not savings and
    investments: moving money there doesn't change what the user owns.
    """
    columns = TRANSACTIONS_COLUMNS
    rows = fetch_all_pages(
        db.table("fct_transactions")
        .select(
            f"{columns.ID.value},{COUNTED_AMOUNT_AS_AMOUNT},{columns.DATE.value},{columns.NOTES.value},{columns.MERCHANT.value},"
            "dim_categories_users!inner(type,category_name),dim_accounts(currency)"
        )
        .eq(columns.IS_ONE_OFF.value, True)
        .is_(columns.SAVINGS_FUND_ID.value, "null")
        .in_("dim_categories_users.type", ["income", "expense"])
        .gte(columns.DATE.value, start.isoformat())
        .lte(columns.DATE.value, end.isoformat())
        .order(columns.ID.value)
    )
    found = [
        YearlyOneOff(
            label=row[columns.NOTES.value] or row[columns.MERCHANT.value] or row["dim_categories_users"]["category_name"],
            amount=round(
                float(row[columns.AMOUNT.value]) * get_rate((row.get("dim_accounts") or {}).get("currency"), currency), 2
            ),
            date=row[columns.DATE.value],
        )
        for row in rows
    ]
    return max(found, key=lambda one_off: abs(one_off.amount), default=None)


def yearly_worth(
    access_token: str, user_id: str, year: int, base_currency: str, today: datetime.date | None = None
) -> YearlyWorthData | None:
    """None when nothing was recorded by the end of that year, or the year is still to come."""
    end = min(today or datetime.date.today(), datetime.date(year, 12, 31))
    day_before = datetime.date(year - 1, 12, 31)
    first_day = _fetch_first_transaction_date(access_token)
    if first_day is None or end <= day_before or first_day > end:
        return None

    start = max(day_before, first_day)
    db = get_db_client(access_token)
    days = [start + datetime.timedelta(days=i) for i in range((end - start).days + 1)]
    cash = calculate_net_worth_timeline(db, end, base_currency, start_date=start)["net_worth"]
    investments, investments_complete = _load_investments(db, access_token, user_id, days, base_currency)
    return YearlyWorthData(
        year=year,
        currency=base_currency,
        dates=days,
        cash=cash,
        investments=investments,
        starts_known=start == day_before and investments_complete,
        has_investments=any(investments),
        largest_one_off=_largest_one_off(db, max(start, datetime.date(year, 1, 1)), end, base_currency),
    )
