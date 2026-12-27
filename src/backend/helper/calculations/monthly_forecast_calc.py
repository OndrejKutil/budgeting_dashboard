"""Reads what the spending forecast needs and shapes its answer; the model is in spending_forecast.py."""

import dataclasses
from collections.abc import Iterable
from datetime import date
from decimal import Decimal
from itertools import accumulate

from dateutil.relativedelta import relativedelta

from ...schemas.base import (
    ForecastBacktest,
    ForecastBacktestDay,
    ForecastCategory,
    SpendingForecast,
    SpendingForecastData,
)
from .. import recurring_matching as rm
from ..columns import (
    CATEGORIES_COLUMNS,
    RECURRING_COLUMNS,
    RECURRING_POSTINGS_COLUMNS,
    TRANSACTIONS_COLUMNS,
)
from ..planned_payments import template_payments
from . import spending_forecast as model

# Enough for twelve checked months with a year of history before each, plus one month so that a
# first month cut in half by the limit isn't used.
_HISTORY_MONTHS = model.BACKTEST_MAX_MONTHS + model.WINDOW_MONTHS + 1


def _fetch_expenses(db, start: date, end: date) -> list[dict]:
    from ..transaction_filters import fetch_all_pages

    fields = ",".join(column.value for column in (
        TRANSACTIONS_COLUMNS.ID,
        TRANSACTIONS_COLUMNS.ACCOUNT_ID,
        TRANSACTIONS_COLUMNS.CATEGORY_ID,
        TRANSACTIONS_COLUMNS.AMOUNT,
        TRANSACTIONS_COLUMNS.COUNTED_AMOUNT,
        TRANSACTIONS_COLUMNS.DATE,
        TRANSACTIONS_COLUMNS.NOTES,
        TRANSACTIONS_COLUMNS.IS_ONE_OFF,
    ))
    query = (
        db.table("fct_transactions")
        .select(f"{fields},dim_categories_users!inner({CATEGORIES_COLUMNS.NAME.value},{CATEGORIES_COLUMNS.TYPE.value})")
        .eq(f"dim_categories_users.{CATEGORIES_COLUMNS.TYPE.value}", "expense")
        .gte(TRANSACTIONS_COLUMNS.DATE.value, start.isoformat())
        .lte(TRANSACTIONS_COLUMNS.DATE.value, end.isoformat())
        .order(TRANSACTIONS_COLUMNS.DATE.value)
        .order(TRANSACTIONS_COLUMNS.ID.value)
    )
    return fetch_all_pages(query)


def _fetch_links(db) -> dict[str, str]:
    """Transaction id -> the recurring template it is linked to."""
    from ..transaction_filters import fetch_all_pages

    tx_id, recurring_id = RECURRING_POSTINGS_COLUMNS.TRANSACTION_ID.value, RECURRING_POSTINGS_COLUMNS.RECURRING_ID.value
    rows = fetch_all_pages(db.table("fct_recurring_postings").select(f"{tx_id},{recurring_id}").order(tx_id))
    return {row[tx_id]: row[recurring_id] for row in rows}


def _split_payments(
    rows: list[dict],
    templates: list[dict],
    links: dict[str, str],
    currencies: dict[str, str],
    base_currency: str,
    today: date,
) -> tuple[list[model.Payment], list[model.Payment]]:
    """
    (payments up to today, payments known to come later this month), in base_currency.

    Spending is positive and refunds are negative, the way the page adds up expenses: the
    forecast has to continue from the same figure. One-offs of past months are left out, so they
    aren't expected again; one of this month counts as spent and, like a planned payment, says
    nothing about the rest of the month.
    """
    from ...routers.recurring import _advance_date, _to_template
    from ..exchange_rates import get_rate

    by_id: dict[str, dict] = {}
    by_category: dict[int, list[dict]] = {}
    for row in rows:
        by_id[row[TRANSACTIONS_COLUMNS.ID.value]] = row
        by_category.setdefault(row[TRANSACTIONS_COLUMNS.CATEGORY_ID.value], []).append(row)

    planned_ids: set[str] = set()
    known: list[model.Payment] = []
    for template_row in templates:
        tpl = _to_template(template_row)
        category = template_row["dim_categories_users"]
        if category[CATEGORIES_COLUMNS.TYPE.value] != "expense" or tpl.amount >= 0:
            continue
        cadence = template_row[RECURRING_COLUMNS.CADENCE.value]
        currency = currencies.get(tpl.account_id)
        txs = [
            rm.Tx(
                id=row[TRANSACTIONS_COLUMNS.ID.value],
                account_id=row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value],
                category_id=tpl.category_id,
                amount=Decimal(str(row[TRANSACTIONS_COLUMNS.AMOUNT.value]))
                * Decimal(str(get_rate(currencies.get(row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value]), currency))),
                date=date.fromisoformat(row[TRANSACTIONS_COLUMNS.DATE.value]),
                notes=row.get(TRANSACTIONS_COLUMNS.NOTES.value),
            )
            for row in by_category.get(tpl.category_id, [])
        ]
        found = template_payments(tpl, cadence, _advance_date, txs, links | dict.fromkeys(planned_ids, ""), today)
        planned_ids |= found.transaction_ids
        # A shared payment (half of the rent) is expected to stay shared the same way.
        own_part = 1.0
        if found.transaction_ids:
            latest = max((by_id[i] for i in found.transaction_ids), key=lambda r: r[TRANSACTIONS_COLUMNS.DATE.value])
            amount = float(latest[TRANSACTIONS_COLUMNS.AMOUNT.value])
            if amount:
                own_part = float(latest[TRANSACTIONS_COLUMNS.COUNTED_AMOUNT.value]) / amount
        rate = get_rate(currency, base_currency)
        known.extend(
            model.Payment(
                p.date, category[CATEGORIES_COLUMNS.NAME.value], abs(float(p.amount)) * own_part * rate, planned=True
            )
            for p in found.upcoming
        )

    past: list[model.Payment] = []
    this_month = today.isoformat()[:7]
    for row in rows:
        one_off = bool(row.get(TRANSACTIONS_COLUMNS.IS_ONE_OFF.value))
        if one_off and row[TRANSACTIONS_COLUMNS.DATE.value][:7] < this_month:
            continue
        payment = model.Payment(
            date=date.fromisoformat(row[TRANSACTIONS_COLUMNS.DATE.value]),
            category=row["dim_categories_users"][CATEGORIES_COLUMNS.NAME.value],
            amount=-float(row[TRANSACTIONS_COLUMNS.COUNTED_AMOUNT.value])  # a refund comes off
            * get_rate(currencies.get(row[TRANSACTIONS_COLUMNS.ACCOUNT_ID.value]), base_currency),
            planned=row[TRANSACTIONS_COLUMNS.ID.value] in planned_ids or one_off,
        )
        (known if payment.date > today else past).append(payment)
    return past, known


def _rounded(values: Iterable[float]) -> list[float]:
    return [round(v, 2) for v in values]


def build_forecast(past: list[model.Payment], known: list[model.Payment], today: date) -> SpendingForecastData:
    month = model.month_key(today)
    # Templates only describe the present, so past months are checked as if there were none.
    checked = model.backtest(model.SpendingHistory(dataclasses.replace(p, planned=False) for p in past), month)
    data = SpendingForecastData(
        year=today.year,
        month=today.month,
        day=today.day,
        beats_average=checked.beats_average,
        backtest=ForecastBacktest(
            months=checked.months,
            days=[
                ForecastBacktestDay(
                    day=d.day,
                    miss=round(d.model, 2),
                    average_miss=round(d.average, 2),
                    run_rate_miss=round(d.run_rate, 2),
                    in_range=round(d.in_range, 3),
                )
                for d in checked.days
            ],
        ),
    )
    if not checked.beats_average:
        return data

    history = model.SpendingHistory(past)
    f = model.forecast_month(history, month, today.day, known)
    daily = [0.0] * today.day
    for p in past:
        if model.month_key(p.date) == month:
            daily[p.date.day - 1] += p.amount
    data.forecast = SpendingForecast(
        spent=round(f.spent, 2),
        expected=round(f.expected, 2),
        low=round(f.low, 2),
        high=round(f.high, 2),
        usual=round(f.usual, 2),
        daily_spent=_rounded(accumulate(daily)),
        daily_expected=_rounded(f.path),
        daily_low=_rounded(f.path_low),
        daily_high=_rounded(f.path_high),
        daily_usual=_rounded(model.usual_path(history, month)),
        categories=[
            ForecastCategory(
                category=c.category,
                spent=round(c.spent, 2),
                expected=round(c.expected, 2),
                low=round(c.low, 2),
                high=round(c.high, 2),
                usual=round(c.usual, 2),
                kind=c.kind,
            )
            for c in f.categories
        ],
    )
    return data


def _monthly_forecast(access_token: str, today: date, base_currency: str) -> SpendingForecastData:
    from ...data.database import get_db_client
    from ...routers.recurring import RECURRING_FIELDS, _account_currencies

    db = get_db_client(access_token)
    start = today.replace(day=1) - relativedelta(months=_HISTORY_MONTHS)
    end = today.replace(day=1) + relativedelta(months=1, days=-1)
    rows = _fetch_expenses(db, start, end)
    templates = (
        db.table("dim_recurring")
        .select(f"{RECURRING_FIELDS},dim_categories_users({CATEGORIES_COLUMNS.NAME.value},{CATEGORIES_COLUMNS.TYPE.value})")
        .eq(RECURRING_COLUMNS.IS_ACTIVE.value, True)
        .order(RECURRING_COLUMNS.NEXT_DATE.value).execute().data or []
    )
    links = _fetch_links(db) if templates else {}
    past, known = _split_payments(rows, templates, links, _account_currencies(db), base_currency, today)
    return build_forecast(past, known, today)
