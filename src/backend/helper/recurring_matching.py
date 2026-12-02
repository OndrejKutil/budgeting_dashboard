"""
Matching recurring templates to real transactions.

A template with an approximate amount or a flexible date (a salary, a utility bill) is never
posted. Instead, when a transaction that fits shows up, it is linked to the template's current
occurrence (a 'matched' row in fct_recurring_postings) and next_date moves on. Exact templates
take part too, so a payment typed by hand instead of pressing Post doesn't leave the template
"due" and invite a second, duplicate transaction.

Everything here is pure (no database), so the rules can be unit-tested; routers/recurring.py
does the reads and writes.

The rules
---------
1. Eligibility. A transaction is a candidate for an occurrence when it goes the same direction
   (both incoming or both outgoing), its date is inside the occurrence's window, it isn't
   linked to any occurrence yet, and it matches on category or keyword (account and amount
   alone are too weak: every purchase in an account would qualify).
2. Score: one point each for category, keyword, amount and account.
3. Decision. Exactly one strong candidate (3+ points) is linked automatically. For a template
   with an exact amount, a candidate with a different amount is never strong: the right
   category, account and keyword don't make a 1 000 gift the monthly 6 000.
   Otherwise, for a flexible template, candidates with 2+ points that match on amount or
   keyword are offered to the user to pick from; category and account alone say too little
   in a category with many transactions (all family money isn't the monthly allowance).
   Exact templates never prompt: they have the Post button, and a prompt for every coffee in
   the gym's category would be noise.
"""

import calendar
import unicodedata
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Literal

# Exact templates: the bank may book a day or two either side of the due date.
EXACT_TOLERANCE_DAYS = 3
DEFAULT_WINDOW_DAYS = 3
# Amount tolerance: exact amounts allow for rounding and small FX moves; approximate ones are
# estimates by definition.
EXACT_AMOUNT_TOLERANCE = Decimal("0.01")
APPROXIMATE_AMOUNT_TOLERANCE = Decimal("0.15")
AUTO_LINK_SCORE = 3
SUGGEST_SCORE = 2
# How far back an occurrence may lie and still be matched. Older ones are left to the user.
MAX_LOOKBACK_DAYS = 62


@dataclass(frozen=True)
class Template:
    id: str
    account_id: str
    category_id: int
    amount: Decimal  # signed, in the template account's currency
    next_date: date
    amount_mode: str = "exact"
    date_mode: str = "exact"
    date_window_days: int | None = None
    match_keyword: str | None = None

    @property
    def is_flexible(self) -> bool:
        return self.amount_mode != "exact" or self.date_mode != "exact"


@dataclass(frozen=True)
class Tx:
    id: str
    account_id: str
    category_id: int | None
    amount: Decimal  # signed, already converted into the template account's currency
    date: date
    notes: str | None = None


@dataclass(frozen=True)
class Scored:
    tx: Tx
    category: bool
    keyword: bool
    amount: bool
    account: bool

    @property
    def score(self) -> int:
        return int(self.category) + int(self.keyword) + int(self.amount) + int(self.account)


@dataclass(frozen=True)
class Decision:
    action: Literal["link", "ask", "none"]
    candidates: tuple[Scored, ...] = ()


def occurrence_window(tpl: Template, occurrence: date | None = None) -> tuple[date, date]:
    """The days on which the occurrence on `occurrence` (default: next_date) may be booked."""
    d = occurrence or tpl.next_date
    if tpl.date_mode == "month":
        return d.replace(day=1), d.replace(day=calendar.monthrange(d.year, d.month)[1])
    days = (tpl.date_window_days or DEFAULT_WINDOW_DAYS) if tpl.date_mode == "window" else EXACT_TOLERANCE_DAYS
    return d - timedelta(days=days), d + timedelta(days=days)


def normalize(text: str | None) -> str:
    """Lowercase, accents stripped, whitespace collapsed: 'Společnost  s.r.o.' -> 'spolecnost s.r.o.'"""
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFKD", text)
    plain = "".join(c for c in decomposed if not unicodedata.combining(c))
    return " ".join(plain.lower().split())


def amount_close(expected: Decimal, actual: Decimal, approximate: bool) -> bool:
    tolerance = APPROXIMATE_AMOUNT_TOLERANCE if approximate else EXACT_AMOUNT_TOLERANCE
    if expected == 0:
        return actual == 0
    return abs(abs(actual) - abs(expected)) <= abs(expected) * tolerance


def score(tpl: Template, tx: Tx) -> Scored:
    keyword = normalize(tpl.match_keyword)
    return Scored(
        tx=tx,
        category=tx.category_id == tpl.category_id,
        keyword=bool(keyword) and keyword in normalize(tx.notes),
        amount=amount_close(tpl.amount, tx.amount, tpl.amount_mode == "approximate"),
        account=tx.account_id == tpl.account_id,
    )


def candidates_for(
    tpl: Template,
    txs: list[Tx],
    linked_tx_ids: set[str],
    window: tuple[date, date] | None = None,
    require_signal: bool = True,
) -> list[Scored]:
    """
    Unlinked transactions in the occurrence's window going the same direction, best first.
    With require_signal (automatic matching) a candidate must match on category or keyword;
    the manual "Link a transaction" picker passes False and a wider window.
    """
    start, end = window or occurrence_window(tpl)
    out: list[Scored] = []
    for tx in txs:
        if tx.id in linked_tx_ids or not (start <= tx.date <= end):
            continue
        if tx.amount == 0 or (tx.amount > 0) != (tpl.amount > 0):
            continue
        s = score(tpl, tx)
        if require_signal and not (s.category or s.keyword):
            continue
        out.append(s)
    # Best score first; among equals, the closest to the expected date, then the closest amount.
    out.sort(key=lambda s: (
        -s.score,
        abs((s.tx.date - tpl.next_date).days),
        abs(abs(s.tx.amount) - abs(tpl.amount)),
    ))
    return out


def decide(tpl: Template, scored: list[Scored]) -> Decision:
    exact_amount = tpl.amount_mode == "exact"
    strong = [s for s in scored if s.score >= AUTO_LINK_SCORE and (s.amount or not exact_amount)]
    if len(strong) == 1:
        return Decision("link", (strong[0],))
    if not tpl.is_flexible:
        return Decision("none")
    if len(strong) > 1:
        return Decision("ask", tuple(strong))
    weak = [s for s in scored if s.score >= SUGGEST_SCORE and (s.amount or s.keyword)]
    return Decision("ask", tuple(weak)) if weak else Decision("none")


def is_matchable(tpl: Template, today: date) -> bool:
    """The occurrence's window has opened and isn't too far in the past."""
    start, end = occurrence_window(tpl)
    return start <= today and end >= today - timedelta(days=MAX_LOOKBACK_DAYS)


def suggest_keyword(notes: str | None) -> str | None:
    """
    A keyword to remember from a transaction the user linked by hand: the first two words of its
    notes that carry no digits (bank texts end in references and dates), e.g.
    'PAYROLL ACME S.R.O. 12/2026 VS 4411' -> 'PAYROLL ACME'. None when nothing useful is left.
    """
    words = [w for w in (notes or "").split() if not any(c.isdigit() for c in w) and len(w) > 1]
    keyword = " ".join(words[:2]).strip(" ,.;:-/")
    return keyword if len(keyword) >= 3 else None
