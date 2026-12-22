"""
"What did this user do last time with this merchant?" -- worked out from their own transactions.

Screenshot import's category matching used to rely on category names plus general knowledge,
every time, with no memory. Czech merchants are often too local for a model to place reliably
(Bageterie Boulevard ending up under groceries), but the user has usually already filed the same
merchant by hand. This module turns their existing `fct_transactions` rows into that memory.

Nothing is stored: history is read per request (RLS-scoped, read-only) and discarded. A correction
made on the review screen is saved as a normal transaction, so it simply becomes history for the
next import.
"""

from __future__ import annotations

import datetime
import re
import unicodedata
from collections import Counter
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field

from .columns import TRANSACTIONS_COLUMNS

# How far back to look, and a hard cap on rows pulled per request. A year covers seasonal
# merchants; the cap keeps a heavy user's request cheap.
HISTORY_LOOKBACK_DAYS = 365
HISTORY_MAX_ROWS = 3000

# How many candidate matches per extracted transaction are shown to the model.
MAX_MATCHES = 3

# An exact-match history entry is applied deterministically (no model judgement) only when it is
# both repeated and consistent -- one past transaction could have been a one-off misfile.
RULE_MIN_COUNT = 2
RULE_MIN_SHARE = 0.7

# Tokens shorter than this carry no merchant identity ("a", "cz", "s.r.o" leftovers).
_MIN_TOKEN_LEN = 2

# Legal-form and payment-processor noise that appears around merchant names on statements and
# notifications, and would otherwise stop "Albert" from matching "ALBERT CR, a.s.".
_NOISE_TOKENS = frozenset({
    "sro", "as", "spol", "ltd", "gmbh", "inc", "llc", "cz", "cr", "praha", "prague",
    "sumup", "sum", "up", "gopay", "comgate", "payu", "www", "com",
})


def normalize_merchant(text: str | None) -> str:
    """
    Canonical key for comparing merchant names written differently.

    "Bageterie Boulevard Anděl 12", "BAGETERIE BOULEVARD, ANDEL" and "bageterie boulevard andel"
    all become "bageterie boulevard andel": case and diacritics are dropped, digits and
    punctuation become spaces, and legal-form / processor noise ("s.r.o.", "SumUp *") is removed.
    """
    if not text:
        return ""
    decomposed = unicodedata.normalize("NFKD", text)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()
    # "rohlik.cz" -> "rohlik": a web-shop domain names the same merchant as its brand.
    ascii_only = re.sub(r"\.(?:cz|sk|com|eu|de|net|org)\b", " ", ascii_only)
    # "s.r.o." -> "sro", "a.s." -> "as" before punctuation is split on, so each is recognised as
    # one noise token. Only single-letter runs are joined, never "word.word".
    ascii_only = re.sub(r"\b(?:[a-z]\.)+[a-z]?\b", lambda m: m.group().replace(".", ""), ascii_only)
    tokens = re.sub(r"[^a-z]+", " ", ascii_only).split()
    return " ".join(t for t in tokens if len(t) >= _MIN_TOKEN_LEN and t not in _NOISE_TOKENS)


# Turns a text into the user's own name for that merchant (MerchantBook.canonical), None if unknown.
Canonical = Callable[[str | None], str | None]


def merchant_text(row: dict, canonical: Canonical | None = None) -> str | None:
    """
    The text that names the merchant of a transaction: the merchant, or the note on rows from
    before the merchant field.
    """
    text = row.get(TRANSACTIONS_COLUMNS.MERCHANT.value) or row.get(TRANSACTIONS_COLUMNS.NOTES.value)
    return (canonical(text) if canonical else None) or text


@dataclass
class _MerchantStats:
    """Everything the user's history says about one normalized merchant key."""
    example_note: str
    categories: Counter[int] = field(default_factory=Counter)
    accounts: Counter[str] = field(default_factory=Counter)

    @property
    def count(self) -> int:
        return sum(self.categories.values())


@dataclass
class HistoryMatch:
    """One past merchant that looks like the one being imported."""
    matched_note: str
    exact: bool
    count: int
    category_id: int
    category_share: float
    account_id: str | None
    account_share: float

    def for_model(self) -> dict:
        """Compact form passed to stage two."""
        return {
            "matched_note": self.matched_note,
            "exact": self.exact,
            "times_seen": self.count,
            "category_id": self.category_id,
            "category_share": round(self.category_share, 2),
            "account_id": self.account_id,
        }

    @property
    def is_rule(self) -> bool:
        """Consistent enough to apply without asking the model."""
        return self.exact and self.count >= RULE_MIN_COUNT and self.category_share >= RULE_MIN_SHARE


class MerchantHistory:
    """Index over a user's past transactions, keyed by normalized merchant (or old note) text."""

    def __init__(self, rows: list[dict], canonical: Canonical | None = None) -> None:
        self._by_key: dict[str, _MerchantStats] = {}
        for row in rows:
            note = merchant_text(row, canonical)
            category_id = row.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value)
            key = normalize_merchant(note)
            if not key or category_id is None:
                continue
            stats = self._by_key.setdefault(key, _MerchantStats(example_note=str(note).strip()))
            stats.categories[category_id] += 1
            account_id = row.get(TRANSACTIONS_COLUMNS.ACCOUNT_ID.value)
            if account_id:
                stats.accounts[account_id] += 1

    def __len__(self) -> int:
        return len(self._by_key)

    def match(self, merchant: str | None) -> list[HistoryMatch]:
        """
        Past merchants matching `merchant`, best first: an exact normalized match, then entries
        where one name's tokens contain the other's ("bageterie boulevard" vs. "bageterie
        boulevard andel"), ranked by how often the user has used them.
        """
        key = normalize_merchant(merchant)
        if not key:
            return []

        results: list[HistoryMatch] = []
        exact_stats = self._by_key.get(key)
        if exact_stats is not None:
            results.append(_to_match(exact_stats, exact=True))

        tokens = set(key.split())
        partial: list[_MerchantStats] = []
        for other_key, stats in self._by_key.items():
            if other_key == key:
                continue
            other_tokens = set(other_key.split())
            if tokens <= other_tokens or other_tokens <= tokens:
                partial.append(stats)
        partial.sort(key=lambda s: s.count, reverse=True)
        results.extend(_to_match(s, exact=False) for s in partial)

        return results[:MAX_MATCHES]


def _to_match(stats: _MerchantStats, *, exact: bool) -> HistoryMatch:
    total = stats.count
    category_id, category_count = stats.categories.most_common(1)[0]
    account_id: str | None = None
    account_share = 0.0
    if stats.accounts:
        account_id, account_count = stats.accounts.most_common(1)[0]
        account_share = account_count / sum(stats.accounts.values())
    return HistoryMatch(
        matched_note=stats.example_note,
        exact=exact,
        count=total,
        category_id=category_id,
        category_share=category_count / total,
        account_id=account_id,
        account_share=account_share,
    )


HAS_MERCHANT_OR_NOTES = f"{TRANSACTIONS_COLUMNS.MERCHANT.value}.not.is.null,{TRANSACTIONS_COLUMNS.NOTES.value}.not.is.null"


def fetch_history(
    client, *, today: datetime.date | None = None, canonical: Canonical | None = None
) -> MerchantHistory:
    """
    Read the user's recent transactions (via their own RLS-scoped client) into a MerchantHistory.
    """
    since = (today or datetime.date.today()) - datetime.timedelta(days=HISTORY_LOOKBACK_DAYS)
    fields = ",".join([
        TRANSACTIONS_COLUMNS.MERCHANT.value,
        TRANSACTIONS_COLUMNS.NOTES.value,
        TRANSACTIONS_COLUMNS.CATEGORY_ID.value,
        TRANSACTIONS_COLUMNS.ACCOUNT_ID.value,
    ])
    response = (
        client.table("fct_transactions")
        .select(fields)
        .gte(TRANSACTIONS_COLUMNS.DATE.value, since.isoformat())
        .or_(HAS_MERCHANT_OR_NOTES)
        .order(TRANSACTIONS_COLUMNS.DATE.value, desc=True)
        .limit(HISTORY_MAX_ROWS)
        .execute()
    )
    return MerchantHistory(response.data or [], canonical)


# ================================================================================================
#                                   Description index (Add transaction suggestions)
# ================================================================================================

# The add-transaction dialog matches descriptions on the device, against this index. Two years
# covers seasonal merchants; older habits mostly mislead (a moved gym, a changed bank account).
INDEX_LOOKBACK_DAYS = 730

# Recency weighting for the category/account shares: a transaction a year old counts half as
# much as one from today, so a merchant you recently re-filed follows the new category quickly.
INDEX_HALF_LIFE_DAYS = 365


def build_description_index(
    rows: list[dict],
    *,
    today: datetime.date,
    canonical: Canonical | None = None,
    aliases: Mapping[str, list[str]] | None = None,
) -> list[dict]:
    """
    [{key, text, is_merchant, aliases, count, last_used, categories: {id: weight}, accounts:
    {id: weight}}], most used first, one entry per merchant, or per normalized note on rows from
    before the merchant field. A note that is a known spelling of a merchant counts for it.

    `text` is the most used spelling (what the dialog shows and fills in), a stored merchant's
    before a note's. `key` is the normalize_merchant() form the dialog matches typed text against.
    Weights are recency weighted counts (see INDEX_HALF_LIFE_DAYS), rounded; `count` is the plain
    number of rows.
    """
    entries: dict[str, dict] = {}
    for row in rows:
        note = merchant_text(row, canonical)
        category_id = row.get(TRANSACTIONS_COLUMNS.CATEGORY_ID.value)
        key = normalize_merchant(note)
        if not key or category_id is None:
            continue
        raw_date = str(row.get(TRANSACTIONS_COLUMNS.DATE.value) or "")[:10]
        try:
            day = datetime.date.fromisoformat(raw_date)
        except ValueError:
            continue
        weight = 0.5 ** (max(0, (today - day).days) / INDEX_HALF_LIFE_DAYS)

        entry = entries.setdefault(key, {
            "key": key, "spellings": Counter(), "merchants": Counter(), "count": 0, "last_used": raw_date,
            "categories": Counter(), "accounts": Counter(),
        })
        if row.get(TRANSACTIONS_COLUMNS.MERCHANT.value):
            entry["merchants"][str(note)] += 1
        else:
            entry["spellings"][" ".join(str(note).split())] += 1
        entry["count"] += 1
        entry["last_used"] = max(entry["last_used"], raw_date)
        entry["categories"][str(category_id)] += weight
        account_id = row.get(TRANSACTIONS_COLUMNS.ACCOUNT_ID.value)
        if account_id:
            entry["accounts"][str(account_id)] += weight

    index = [
        {
            "key": entry["key"],
            "text": (text := (entry["merchants"] or entry["spellings"]).most_common(1)[0][0]),
            "is_merchant": bool(entry["merchants"]),
            "aliases": list((aliases or {}).get(text, [])),
            "count": entry["count"],
            "last_used": entry["last_used"],
            "categories": {k: round(v, 3) for k, v in entry["categories"].items()},
            "accounts": {k: round(v, 3) for k, v in entry["accounts"].items()},
        }
        for entry in entries.values()
    ]
    index.sort(key=lambda e: (e["count"], e["last_used"]), reverse=True)
    return index
