"""Unit tests for sorting old notes into merchants and for the merchant name lookup."""

import os
import sys

import pytest

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.helper.merchant_notes import alias_from_note, suggest_merchants  # noqa: E402
from backend.helper.merchants import MerchantBook  # noqa: E402

NOTHING = MerchantBook({})


def _row(note, kind="expense", category="Other"):
    return {"notes": note, "dim_categories_users": {"type": kind, "category_name": category}}


def _one(note, *context, book=NOTHING, kind="expense", category="Other"):
    rows = [_row(note, kind, category), *(_row(other) for other in context)]
    suggestion = next(s for s in suggest_merchants(rows, book) if s.note == note)
    return suggestion.merchant, suggestion.new_note


@pytest.mark.parametrize("note, merchant, new_note", [
    # The examples in the design
    ("Billa Prague 6, Prague", "Billa", None),
    ("Alza - phone case", "Alza", "phone case"),
    ("Alza - keyboard + cables", "Alza", "keyboard + cables"),
    ("Nandej.cz Ski goggles", "Nandej.cz", "Ski goggles"),
    ("Costa Cafe Hradcanska", "Costa Coffee", "Hradcanska"),
    # Branches, legal forms, case
    ("BILLA PRAHA 6", "Billa", None),
    ("ALBERT 0412", "Albert", None),
    ("Albert Hypermarket", "Albert", None),
    ("Albert Supermarket Praha 5", "Albert", None),
    ("Lidl Česká republika v.o.s.", "Lidl", None),
    ("dm drogerie markt s.r.o.", "dm", None),
    ("mcdonald's anděl", "McDonald's", "anděl"),
    ("McDonalds", "McDonald's", None),
    ("Alza.cz phone case", "Alza", "phone case"),
    ("Dr. Max", "Dr. Max", None),
    ("H&M", "H&M", None),
    ("Disney+", "Disney+", None),
    # Separators
    ("Billa Praha 6 - snacks for the trip", "Billa", "snacks for the trip"),
    ("RegioJet - Brno", "RegioJet", "Brno"),
    ("PRE - electricity", "PRE", "electricity"),
    ("Lokal – lunch with Eva", "Lokal", "lunch with Eva"),
    ("Pronajímatel s.r.o. · Nájem květen · byt", "Pronajímatel", "Nájem květen · byt"),
    ("Farmers market - apples", "Farmers market", "apples"),
    ("Dinner - KFC", "KFC", "Dinner"),
    ("Coca-Cola Shop", "Coca-Cola Shop", None),
    # Names nobody has heard of
    ("Pho Saigon", "Pho Saigon", None),
    ("Kavárna Alfa Brno", "Kavárna Alfa", None),
    ("Hotel Praha", "Hotel Praha", None),
])
def test_notes_with_a_merchant(note, merchant, new_note):
    assert _one(note) == (merchant, new_note)


@pytest.mark.parametrize("note", [
    "gift for grandma", "Gift for grandma", "Dinner with Tomáš", "Running shoes", "Birthday gift", "Rent",
    "Nájem", "Dinner - birthday", "Rent - December", "Praha", "12345", "Hotel", "Restaurace", "- -", "…",
    "Electricity & internet", "One Very Long Note About Several Things",
])
def test_descriptions_stay_notes(note):
    assert _one(note) == (None, note)


@pytest.mark.parametrize("note, kind, category", [
    ("Salary", "income", "Salary"),
    ("Acme Consulting", "income", "Salary"),
    ("Withdrawal for Billa", "income", "Savings Funds Withdrawal"),
    ("Billa", "income", "Savings Funds Withdrawal"),
    ("Transfer to Savings: Billa", "exclude", "Exclude"),
    ("Trading 212", "investment", "Investing"),
    ("Sport Gear", "saving", "Savings"),
])
def test_money_that_is_not_spending(note, kind, category):
    assert _one(note, kind=kind, category=category) == (None, note)


def test_a_refund_from_a_known_shop_keeps_the_shop():
    assert _one("Alza - returned case", kind="income", category="Other income") == ("Alza", "returned case")


def test_the_category_name_is_not_a_merchant():
    assert _one("Zábava", category="Zábava") == (None, "Zábava")


def test_name_seen_on_its_own_is_split_off_longer_notes():
    assert _one("Pho Saigon bún bò", "Pho Saigon") == ("Pho Saigon", "bún bò")
    assert _one("Pho Saigon Bún Bò", "Pho Saigon - lunch") == ("Pho Saigon", "Bún Bò")


def test_most_used_spelling_that_is_not_shouted_wins():
    assert _one("LOKAL", "LOKAL", "Lokal")[0] == "Lokal"


def test_users_own_names_beat_the_common_ones():
    book = MerchantBook({"Costa": 3})
    assert _one("Costa Cafe Hradcanska", book=book) == ("Costa", "Hradcanska")
    book = MerchantBook({"Corner Shop": 1}, [{"alias": "Vecerka u nas", "merchant": "Corner Shop"}])
    assert _one("vecerka u nas - milk", book=book) == ("Corner Shop", "milk")


def test_identical_notes_are_grouped_and_ordered():
    rows = [_row("gift for grandma")] * 5 + [_row("Alza - phone case")] + [_row("Billa Prague 6, Prague")] * 3
    rows += [_row(None), _row("  ")]
    assert [(s.note, s.count) for s in suggest_merchants(rows, NOTHING)] == [
        ("Billa Prague 6, Prague", 3), ("Alza - phone case", 1), ("gift for grandma", 5),
    ]


@pytest.mark.parametrize("note, merchant, new_note, alias", [
    ("Billa Prague 6, Prague", "Billa", None, "Billa Prague 6, Prague"),
    ("Costa Cafe Hradcanska", "Costa Coffee", "Hradcanska", "Costa Cafe"),
    ("Alza - phone case", "Alza", "phone case", None),
    ("BILLA", "Billa", None, None),
    ("Dinner - KFC", "KFC", "Dinner", None),
    ("Billa Praha 6 - snacks", "Billa", "something else", None),
])
def test_alias_from_note(note, merchant, new_note, alias):
    assert alias_from_note(note, merchant, new_note) == alias


def test_book_finds_the_merchant_behind_a_spelling():
    book = MerchantBook(
        {"Billa": 10, "BILLA": 1, "Pho Saigon": 2, "Shop A": 1, "Shop A 2": 1},
        [{"alias": "Costa Cafe", "merchant": "Costa Coffee"}],
    )
    assert book.canonical("billa") == "Billa"
    assert book.canonical("costa  CAFÉ") == "Costa Coffee"
    assert book.canonical("PHO SAIGON 12, Praha") == "Pho Saigon"
    assert book.canonical("Unknown") is None
    assert book.canonical("") is None
    assert book.canonical("123") is None
    assert book.existing("costa cafe") is None


def test_book_does_not_guess_between_two_merchants():
    book = MerchantBook({"Garage 1": 1, "Garage 2": 1})
    assert book.canonical("Garage 3") is None
    assert book.canonical("garage 2") == "Garage 2"
