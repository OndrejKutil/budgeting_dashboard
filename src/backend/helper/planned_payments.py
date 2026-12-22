"""
Which payments of this month are still to come from recurring templates, and which past
transactions belong to those templates.

The spending forecast needs both: the first are added as known payments, the second are left
out of the estimate for everything else, so a rent isn't expected twice. Scoring is the same as
for linking transactions to templates (recurring_matching.py). Pure, no database.
"""

import calendar
import dataclasses
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal

from . import recurring_matching as rm

_EVERY_N_MONTHS = {"monthly": 1, "quarterly": 3, "yearly": 12}


@dataclass(frozen=True)
class PlannedPayment:
    date: date
    amount: Decimal  # signed, in the template account's currency


@dataclass
class TemplatePayments:
    upcoming: list[PlannedPayment] = field(default_factory=list)
    transaction_ids: set[str] = field(default_factory=set)


def _best_match(tpl: rm.Template, occurrence: date, txs: list[rm.Tx], taken: set[str],
                window: tuple[date, date] | None = None) -> rm.Tx | None:
    at = dataclasses.replace(tpl, next_date=occurrence)
    found = rm.candidates_for(at, txs, taken, window or rm.occurrence_window(at))
    return found[0].tx if found and found[0].score >= rm.AUTO_LINK_SCORE else None


def template_payments(
    tpl: rm.Template,
    cadence: str,
    advance: Callable[[date, str], date],
    txs: list[rm.Tx],
    links: dict[str, str],
    today: date,
) -> TemplatePayments:
    """
    `txs` are the transactions that may belong to the template, any month, future-dated ones
    included; `links` says which template a transaction is already linked to.
    """
    result = TemplatePayments(transaction_ids={t.id for t in txs if links.get(t.id) == tpl.id})
    taken = {t.id for t in txs if t.id in links}
    month_start = today.replace(day=1)
    month_end = today.replace(day=calendar.monthrange(today.year, today.month)[1])

    # Only a guess about money is at stake here, not a link, so the amount may be a bit off, and
    # a monthly payment may be made on any day of its month.
    loose = dataclasses.replace(tpl, amount_mode="approximate")
    whole_month = cadence in _EVERY_N_MONTHS

    # Occurrences this month that no transaction covers yet. A template nobody has moved on for
    # months is forgotten rather than overdue.
    occurrence = tpl.next_date
    abandoned = occurrence < today - timedelta(days=rm.MAX_LOOKBACK_DAYS)
    while occurrence <= month_end:
        if occurrence >= month_start:
            tx = _best_match(loose, occurrence, txs, taken, (month_start, month_end) if whole_month else None)
            if tx:
                taken.add(tx.id)
                result.transaction_ids.add(tx.id)
            elif not abandoned:
                due = min(max(occurrence, today + timedelta(days=1)), month_end)
                result.upcoming.append(PlannedPayment(due, tpl.amount))
        occurrence = advance(occurrence, cadence)

    past = [t for t in txs if t.date < month_start]
    if not past:
        return result
    oldest = min(t.date for t in past)
    if whole_month:
        year, month = month_start.year, month_start.month
        while (year, month) > (oldest.year, oldest.month):
            year, month = (year - 1, 12) if month == 1 else (year, month - 1)
            gap = (tpl.next_date.year - year) * 12 + tpl.next_date.month - month
            if gap % _EVERY_N_MONTHS[cadence]:
                continue
            last = calendar.monthrange(year, month)[1]
            _claim(loose, date(year, month, min(tpl.next_date.day, last)), past, links, taken, result,
                   (date(year, month, 1), date(year, month, last)))
    else:
        step = timedelta(weeks=2 if cadence == "biweekly" else 1)
        occurrence = tpl.next_date
        while occurrence >= oldest:
            if occurrence < month_start:
                _claim(loose, occurrence, past, links, taken, result, rm.occurrence_window(loose, occurrence))
            occurrence -= step
    return result


def _claim(tpl: rm.Template, occurrence: date, past: list[rm.Tx], links: dict[str, str], taken: set[str],
           result: TemplatePayments, window: tuple[date, date]) -> None:
    """Assign the best past transaction to an occurrence that has no linked one."""
    if any(links.get(t.id) == tpl.id and window[0] <= t.date <= window[1] for t in past):
        return
    tx = _best_match(tpl, occurrence, past, taken, window)
    if tx:
        taken.add(tx.id)
        result.transaction_ids.add(tx.id)
