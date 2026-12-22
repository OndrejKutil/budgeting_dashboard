"""
One name per merchant: which spellings mean which merchant (dim_merchant_aliases), and the reads
and writes behind the merchant pages. Turning old notes into merchants is helper/merchant_notes.py.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from typing import Any

from .columns import MERCHANT_ALIASES_COLUMNS, TRANSACTIONS_COLUMNS
from .merchant_history import normalize_merchant
from .statement_import.mapping import fold
from .transaction_filters import fetch_all_pages

ALIASES_TABLE = "dim_merchant_aliases"
MAX_MERCHANT_CHARS = 200


def spelling_key(text: str) -> str:
    """
    The same spelling apart from case, accents and spacing. Stored as alias_key: unlike
    normalize_merchant() it keeps "BILLA PRAHA 6" and "Billa Prague 6, Prague" apart, so a merchant
    can list every way it has been written.
    """
    return " ".join(fold(text).split())


class MerchantBook:
    """The user's merchants and their other spellings."""

    def __init__(self, counts: Mapping[str, int], aliases: Iterable[Mapping[str, Any]] = ()) -> None:
        self.counts = dict(counts)
        self.aliases: dict[str, list[str]] = defaultdict(list)
        self._by_spelling: dict[str, str] = {}
        self._by_name: dict[str, set[str]] = defaultdict(set)
        self._merchant_by_spelling: dict[str, str] = {}

        # Least used first, so the most used spelling of one merchant ends up in the index.
        for name in sorted(self.counts, key=lambda n: self.counts[n]):
            self._merchant_by_spelling[spelling_key(name)] = name
        self._by_spelling.update(self._merchant_by_spelling)
        for row in aliases:
            alias = str(row[MERCHANT_ALIASES_COLUMNS.ALIAS.value])
            merchant = str(row[MERCHANT_ALIASES_COLUMNS.MERCHANT.value])
            self.aliases[merchant].append(alias)
            self._by_spelling[spelling_key(alias)] = merchant
        for spelling, merchant in self._by_spelling.items():
            if key := normalize_merchant(spelling):
                self._by_name[key].add(merchant)

    def existing(self, name: str) -> str | None:
        """The merchant already written this way (case and accents aside), aliases not included."""
        return self._merchant_by_spelling.get(spelling_key(name))

    def canonical(self, text: str | None) -> str | None:
        """
        The merchant this text means, or None when the user has none like it. A spelling that
        only differs in branch numbers or "s.r.o." counts when it points at a single merchant.
        """
        if not text or not text.strip():
            return None
        exact = self._by_spelling.get(spelling_key(text))
        if exact is not None:
            return exact
        names = self._by_name.get(normalize_merchant(text), set())
        return next(iter(names)) if len(names) == 1 else None


def load_merchant_book(client: Any) -> MerchantBook:
    """Every merchant on the user's transactions, with counts, and their aliases."""
    merchant = TRANSACTIONS_COLUMNS.MERCHANT.value
    rows = fetch_all_pages(
        client.table("fct_transactions")
        .select(f"{TRANSACTIONS_COLUMNS.ID.value},{merchant}")
        .not_.is_(merchant, "null")
        .order(TRANSACTIONS_COLUMNS.ID.value)
    )
    aliases = fetch_all_pages(
        client.table(ALIASES_TABLE)
        .select(f"{MERCHANT_ALIASES_COLUMNS.ALIAS.value},{MERCHANT_ALIASES_COLUMNS.MERCHANT.value}")
        .order(MERCHANT_ALIASES_COLUMNS.ALIAS_KEY.value)
    )
    return MerchantBook(Counter(str(r[merchant]) for r in rows), aliases)


def alias_row(user_id: str, alias: str, merchant: str) -> dict[str, str]:
    return {
        MERCHANT_ALIASES_COLUMNS.USER_ID.value: user_id,
        MERCHANT_ALIASES_COLUMNS.ALIAS_KEY.value: spelling_key(alias),
        MERCHANT_ALIASES_COLUMNS.ALIAS.value: alias,
        MERCHANT_ALIASES_COLUMNS.MERCHANT.value: merchant,
    }


def rename_merchant(client: Any, user_id: str, old: str, new: str) -> None:
    """
    Move every transaction and alias of `old` to `new`, and keep `old` as an alias. The aliases go
    first: if a later step fails, doing the same rename again finishes it.
    """
    aliases = client.table(ALIASES_TABLE)
    merchant = MERCHANT_ALIASES_COLUMNS.MERCHANT.value
    aliases.update({merchant: new}).eq(merchant, old).execute()
    client.table(ALIASES_TABLE).delete().eq(MERCHANT_ALIASES_COLUMNS.ALIAS_KEY.value, spelling_key(new)).execute()
    if spelling_key(old) != spelling_key(new):
        client.table(ALIASES_TABLE).upsert(
            alias_row(user_id, old, new),
            on_conflict=f"{MERCHANT_ALIASES_COLUMNS.USER_ID.value},{MERCHANT_ALIASES_COLUMNS.ALIAS_KEY.value}",
        ).execute()
    (
        client.table("fct_transactions")
        .update({TRANSACTIONS_COLUMNS.MERCHANT.value: new})
        .eq(TRANSACTIONS_COLUMNS.MERCHANT.value, old)
        .execute()
    )
