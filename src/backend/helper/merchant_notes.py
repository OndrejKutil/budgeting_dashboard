"""
Sorting old notes into merchants: transactions from before the merchant field hold the shop in
their note ("Billa Prague 6, Prague", "Alza - phone case"). This works out a suggestion per
distinct note. The user checks every one before anything is saved, so when the text could just as
well be a description, the answer is "no merchant".

The rules, in order:
1. "X - y" is merchant X and note y.
2. A name that is known (the user's own merchants and aliases, a common chain below, or a name
   that also stands on its own in other notes) is split off the front; the rest becomes the note.
   Branch tails (a city, a store number, "Hypermarket", "s.r.o.") are dropped.
3. A web address at the front ("Nandej.cz Ski goggles") is the merchant.
4. Otherwise the whole text is the merchant if it is written like a name.
Only spending is read this way. Income is matched against known names only, and transfers, savings
and fund withdrawals never have a merchant.
"""

from __future__ import annotations

import re
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass, field

from .columns import FUND_WITHDRAWAL_CATEGORY
from .merchants import MAX_MERCHANT_CHARS, MerchantBook, spelling_key
from .statement_import.mapping import fold


@dataclass(frozen=True)
class NoteSuggestion:
    note: str
    merchant: str | None
    new_note: str | None
    count: int


# Name to write -> other ways its notes tend to start.
COMMON_MERCHANTS: dict[str, tuple[str, ...]] = {
    "Albert": (), "Billa": (), "Lidl": (), "Kaufland": (), "Tesco": (), "Penny": ("Penny Market",), "Globus": (),
    "Makro": (), "COOP": (), "Žabka": (), "Rohlík": (), "Košík": (), "Aldi": (), "Spar": ("Interspar", "Eurospar"),
    "Alza": (), "Datart": (), "CZC": (), "Mall": (), "Allegro": (), "Amazon": (), "eBay": (), "AliExpress": (),
    "Temu": (), "Zalando": (), "About You": (), "Notino": (), "IKEA": (), "JYSK": (), "OBI": (), "Hornbach": (),
    "Bauhaus": (), "Decathlon": (), "Sportisimo": (), "H&M": (), "Zara": (), "C&A": (), "Reserved": (),
    "Primark": (), "Pepco": (), "Action": (), "dm": ("dm drogerie markt", "dm drogerie"), "Rossmann": (),
    "Teta": (), "Dr. Max": (), "Benu": (), "Pilulka": (), "Dobrovský": ("Knihy Dobrovský",), "Luxor": (),
    "Costa Coffee": ("Costa Cafe", "Costa"), "Starbucks": (), "McDonald's": ("McDonalds", "McDonald"), "KFC": (),
    "Burger King": (), "Subway": (), "Bageterie Boulevard": (), "Wolt": (), "foodora": (), "Bolt Food": (),
    "Bolt": (), "Uber": (), "Uber Eats": (), "Liftago": (), "RegioJet": (), "Leo Express": (), "FlixBus": (),
    "České dráhy": (), "Ryanair": (), "Booking.com": ("Booking",), "Airbnb": (),
    "Shell": (), "OMV": (), "MOL": (), "ORLEN": ("Benzina",), "EuroOil": (),
    "Netflix": (), "Spotify": (), "HBO Max": (), "Disney+": ("Disney Plus", "Disney"), "YouTube": (),
    "Apple": (), "Google": (), "Steam": (), "PlayStation": (), "Nintendo": (),
    "Cinema City": (), "CineStar": (), "O2": (), "T-Mobile": (), "Vodafone": (),
}

# Cities a branch is usually named after. Smaller places and districts stay in the note.
_CITIES = frozenset(
    "praha prague brno ostrava plzen pilsen liberec olomouc budejovice hradec kralove pardubice usti zlin "
    "jihlava karlovy vary kladno most opava teplice bratislava kosice vienna wien berlin".split()
)
_COUNTRY_OR_LEGAL = frozenset("cz cr czech republic sk ceska republika sro as spol vos ks ltd gmbh inc".split())
_BRANCH_WORDS = frozenset(
    "supermarket hypermarket market express extra store shop prodejna pobocka obchod eshop online".split()
)

# A note that starts with one of these describes what it was for, not where.
_DESCRIPTIONS = frozenset("""
    a an the my our for from to with withdrawal withdraw deposit transfer payment refund repayment cash atm
    gift gifts present birthday christmas donation charity
    lunch dinner breakfast brunch snack snacks food drinks drink beer wine coffee tea groceries meal takeaway
    rent mortgage electricity gas water internet phone utilities heating insurance tax taxes fee fees fine loan
    salary wage bonus invoice freelance pension allowance pocket money interest dividend cashback
    fuel petrol parking train bus tram metro taxi flight tickets ticket toll fare vignette trip vacation holiday
    haircut massage doctor dentist medicine medication pills glasses gym lessons lesson course school
    clothes shoes shirt trousers jacket book books toys toy furniture laundry repair repairs subscription
    monthly weekly yearly annual saving savings investment investing etf starting balance other misc
    dar darek darky vanoce narozeniny prispevek charita
    obed vecere snidane svacina jidlo piti pivo vino kava caj potraviny nakup nakupy
    najem hypoteka elektrina plyn voda telefon energie topeni pojisteni pojistka dan dane poplatek poplatky pokuta
    pujcka splatka zaloha zalohy vyplata mzda odmena faktura duchod kapesne urok uroky
    prevod vyber vklad platba vraceni hotovost bankomat
    benzin nafta parkovani parkovne vlak autobus tramvaj letenka letenky jizdenka jizdenky jizdne dalnicni vylet
    dovolena strihani kadernik masaz lekar zubar leky bryle posilovna kurz skola skolka
    obleceni boty bunda kniha knihy hracky nabytek pradelna oprava opravy predplatne
    mesicni rocni sporeni investice pocatecni zustatek ostatni pro od do za na ze se si
""".split())

# Kinds of places: fine inside a name ("Hotel Paříž"), not a merchant on their own.
_PLACE_KINDS = frozenset("""
    hotel hostel restaurant restaurace cafe kavarna bar pub hospoda pizzeria pizza bistro bakery pekarna cinema kino
    theatre divadlo pharmacy lekarna shop obchod market trh supermarket cukrarna canteen jidelna museum muzeum
    pool bazen
""".split())

_SEPARATOR = re.compile(r"\s+[-–—·|]\s+|:\s+")
_TOKEN = re.compile(r"[^\W_]+(?:[.'’&+\-][^\W_]+)*\+?")
_DOMAIN = re.compile(r"[\w-]+(?:\.[\w-]+)*\.(?:cz|sk|com|eu|de|net|org|shop|store|app|io)", re.IGNORECASE)
_DOMAIN_END = re.compile(r"\.(?:cz|sk|com|eu|de|net|org)$")
_MAX_NAME_WORDS = 4
_NEVER_TYPES = frozenset({"exclude", "transfer", "saving", "investment"})

Key = tuple[str, ...]


@dataclass(frozen=True)
class _Token:
    text: str
    key: str
    start: int
    end: int


def _tokens(text: str) -> list[_Token]:
    result = []
    for match in _TOKEN.finditer(text):
        key = _DOMAIN_END.sub("", fold(match.group()).removeprefix("www.")).replace("'", "").replace("’", "")
        result.append(_Token(match.group(), key, match.start(), match.end()))
    # "s.r.o.", "a.s.": the token pattern keeps them together, without the last dot.
    return [_Token(t.text, t.key.replace(".", ""), t.start, t.end) if re.fullmatch(r"\w(\.\w)+", t.key) else t
            for t in result]


def _key(text: str) -> Key:
    return tuple(t.key for t in _tokens(text))


def _tidy(text: str) -> str | None:
    cleaned = " ".join(text.split()).strip(" ,;:-–—·|/")
    return cleaned or None


def _without_tail(tokens: list[_Token], drop: frozenset[str]) -> list[_Token]:
    """The tokens without the words in `drop` at the end, or a number that belongs to one ("Praha 6")."""
    kept = list(tokens)
    while kept:
        last = kept[-1].key
        belongs = last.isdigit() and (len(kept) == 1 or kept[-2].key in _CITIES)
        if last not in drop and not belongs:
            break
        kept.pop()
    return kept


def _rest(text: str, tokens: list[_Token]) -> str | None:
    """What follows a known name, without the branch it was."""
    drop = _CITIES | _COUNTRY_OR_LEGAL | _BRANCH_WORDS
    kept = _without_tail(tokens, drop)
    while kept and kept[0].key in _COUNTRY_OR_LEGAL | _BRANCH_WORDS:
        kept.pop(0)
    # The closing bracket or quote after the last word belongs to it.
    end = tokens[-1].end if not kept else kept[-1].end
    if kept and kept[-1] is tokens[-1]:
        end = len(text)
    return _tidy(text[kept[0].start:end]) if kept else None


def _is_name(text: str, *, separated: bool = False) -> bool:
    """
    Written like a name rather than a description. Descriptions are recognised by a lower-case
    word ("Running shoes"), a leading everyday word ("Dinner"), or length. In front of a separator
    ("Farmers market - apples") lower-case words are allowed.
    """
    tokens = _tokens(text)
    words = [t for t in tokens if any(ch.isalpha() for ch in t.text)]
    if not words or len(tokens) > _MAX_NAME_WORDS or len(text) > MAX_MERCHANT_CHARS:
        return False
    if words[0].text.islower() or words[0].key in _DESCRIPTIONS:
        return False
    if any(t.text.islower() and (not separated or t.key in _DESCRIPTIONS) for t in words[1:]):
        return False
    generic = _PLACE_KINDS | _COUNTRY_OR_LEGAL | _DESCRIPTIONS
    return not all(t.key in generic for t in words) and not all(t.key in _CITIES for t in words)


def _own_name(text: str, *, separated: bool = False) -> tuple[str, str | None] | None:
    """(merchant, rest) of a text with no known name in it, or None for a description."""
    domain = _DOMAIN.match(text.strip())
    if domain:
        return domain.group(), _tidy(text.strip()[domain.end():])
    tokens = _tokens(text)
    kept = _without_tail(tokens, _CITIES | _COUNTRY_OR_LEGAL)
    if kept and len(kept) < len(tokens):
        short = _tidy(text[:kept[-1].end])
        if short and _is_name(short, separated=separated):
            return short, None
    name = _tidy(text)
    return (name, None) if name and _is_name(name, separated=separated) else None


@dataclass
class _Names:
    """Names to look for at the start of a note, by their words."""
    known: dict[Key, str] = field(default_factory=dict)
    # Names that only the notes themselves suggest; the shortest match wins, so that
    # "Pho Saigon dinner" belongs to "Pho Saigon".
    derived: dict[Key, str] = field(default_factory=dict)

    def match(self, text: str, *, known_only: bool = False) -> tuple[str, str | None] | None:
        tokens = _tokens(text)
        keys = tuple(t.key for t in tokens)
        for size in range(len(keys), 0, -1):
            if name := self.known.get(keys[:size]):
                return name, _rest(text, tokens[size:]) if size < len(tokens) else None
        if not known_only:
            for size in range(1, len(keys) + 1):
                if name := self.derived.get(keys[:size]):
                    return name, _rest(text, tokens[size:]) if size < len(tokens) else None
        return None


def _known_names(book: MerchantBook) -> dict[Key, str]:
    own: dict[Key, str] = {}
    for name in sorted(book.counts, key=lambda n: book.counts[n]):
        own[_key(name)] = name
    for merchant, aliases in book.aliases.items():
        own.setdefault(_key(merchant), merchant)
        for alias in aliases:
            own[_key(alias)] = merchant

    known: dict[Key, str] = {}
    for name, others in COMMON_MERCHANTS.items():
        spellings = [_key(name), *map(_key, others)]
        # The user may already write a chain their own way ("Costa").
        written = next((own[s] for s in spellings if s in own), name)
        known.update(dict.fromkeys(spellings, written))
    known.update(own)
    known.pop((), None)
    return known


def _derive_names(notes: Counter[str], names: _Names, category_names: frozenset[str]) -> dict[Key, str]:
    spellings: dict[Key, Counter[str]] = {}
    for note, count in notes.items():
        head, *tail = _SEPARATOR.split(note.strip(), maxsplit=1)
        if spelling_key(head) in category_names or names.match(head, known_only=True):
            continue
        own = _own_name(head, separated=bool(tail))
        if own:
            spellings.setdefault(_key(own[0]), Counter())[own[0]] += count
    # Of several spellings the most used one, preferring one that isn't shouted.
    return {
        key: max(counter, key=lambda name: (not name.isupper(), counter[name]))
        for key, counter in spellings.items()
        if key
    }


def _split(note: str, names: _Names, category_names: frozenset[str], known_only: bool) -> tuple[str, str | None] | None:
    head, *tail = _SEPARATOR.split(note.strip(), maxsplit=1)
    after = note.strip()[len(head):] if tail else ""
    after_text = _tidy(after)
    found = names.match(head, known_only=known_only)
    if found is None:
        # "Dinner - Pho Saigon"
        turned = names.match(tail[0], known_only=known_only) if tail else None
        return (turned[0], _tidy(head)) if turned and turned[1] is None else None
    # A category's own name is a description, unless the user really has such a merchant.
    if spelling_key(head) in category_names and _key(head) not in names.known:
        return None
    name, rest = found
    return name, " - ".join(part for part in (rest, after_text) if part) or None


def suggest_merchants(rows: Iterable[dict], book: MerchantBook) -> list[NoteSuggestion]:
    """
    One suggestion per distinct note, the ones with a merchant first, then the most used. Rows are
    transactions without a merchant: {notes, dim_categories_users: {type, category_name}}.
    """
    counts: Counter[str] = Counter()
    spending: Counter[str] = Counter()
    income: Counter[str] = Counter()
    category_names: set[str] = set()
    for row in rows:
        note = row.get("notes")
        if not note or not note.strip():
            continue
        category = row.get("dim_categories_users") or {}
        name, kind = category.get("category_name") or "", category.get("type")
        category_names.add(spelling_key(name))
        counts[note] += 1
        if kind == "income" and name != FUND_WITHDRAWAL_CATEGORY:
            income[note] += 1
        elif kind not in _NEVER_TYPES and kind != "income":
            spending[note] += 1

    categories = frozenset(category_names - {""})
    names = _Names(known=_known_names(book))
    names.derived = _derive_names(spending, names, categories)

    suggestions = []
    for note, count in counts.items():
        found = None
        if spending[note] or income[note]:
            found = _split(note, names, categories, known_only=not spending[note])
        merchant, new_note = found if found else (None, note)
        suggestions.append(NoteSuggestion(note, merchant, new_note, count))
    suggestions.sort(key=lambda s: (s.merchant is None, -s.count, spelling_key(s.note)))
    return suggestions


def alias_from_note(note: str, merchant: str, new_note: str | None) -> str | None:
    """
    The spelling of the merchant inside a sorted note, worth remembering for later imports:
    "Costa Cafe Hradcanska" sorted into Costa Coffee + "Hradcanska" gives "Costa Cafe". None when
    it is the merchant's own name or the note was rewritten beyond recognition.
    """
    text = " ".join(note.split())
    if new_note:
        left = " ".join(new_note.split())
        if not text.endswith(left):
            return None
        text = text[:-len(left)]
    alias = _tidy(text)
    if not alias or len(alias) > MAX_MERCHANT_CHARS or spelling_key(alias) == spelling_key(merchant):
        return None
    return alias
