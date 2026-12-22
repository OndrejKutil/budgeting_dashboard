from datetime import date
from decimal import Decimal

import pytest
from backend.helper.shared_costs import (
    I_OWE,
    OWED_TO_ME,
    Cost,
    Payback,
    allocate,
    build_spayd,
    currency_totals,
    match_payment,
    normalize_account,
    open_balances,
    request_message,
)
from backend.helper.shared_costs_store import to_cost, to_shared_parts
from backend.schemas.base import SharedPart, TransactionData
from backend.schemas.requests import SharedPartRequest
from pydantic import ValidationError


def cost(id, amount, day=1, paid=0, person="tomas", direction=OWED_TO_ME, currency="CZK"):
    return Cost(
        id=id, person_id=person, direction=direction, amount=Decimal(str(amount)), currency=currency,
        date=date(2026, 10, day), label=id, paid=Decimal(str(paid)),
    )


def test_open_balances_keep_people_directions_and_currencies_apart():
    balances = open_balances([
        cost("dinner", 450, 11), cost("cinema", 250, 9), cost("done", 100, 1, paid=100),
        cost("taxi", 320, 3, direction=I_OWE), cost("hotel", "80.50", 12, currency="EUR"),
        cost("gift", 1150, 2, person="klara", paid=50),
    ])
    assert [(b.person_id, b.direction, b.currency, b.open_amount) for b in balances] == [
        ("tomas", OWED_TO_ME, "EUR", Decimal("80.50")),
        ("tomas", OWED_TO_ME, "CZK", Decimal(700)),
        ("tomas", I_OWE, "CZK", Decimal(320)),
        ("klara", OWED_TO_ME, "CZK", Decimal(1100)),
    ]
    assert [c.id for c in balances[1].costs] == ["cinema", "dinner"]


def test_currency_totals_count_people_and_recent_paybacks():
    today = date(2026, 10, 15)
    balances = open_balances([cost("a", 450), cost("b", 250), cost("c", 1150, person="klara"), cost("d", 20, currency="EUR")])
    paybacks = [
        Payback(Decimal(640), "CZK", "received", date(2026, 9, 15)),
        Payback(Decimal(999), "CZK", "received", date(2026, 9, 14)),
        Payback(Decimal(999), "CZK", "paid", today),
        Payback(Decimal(5), "USD", "received", today),
    ]
    czk, eur, usd = currency_totals(balances, paybacks, today)
    assert (czk.owed_to_me, czk.people_owing, czk.i_owe, czk.people_owed, czk.paid_back_recently) == (1850, 2, 0, 0, 640)
    assert (eur.currency, eur.owed_to_me, eur.paid_back_recently) == ("EUR", 20, 0)
    assert (usd.currency, usd.owed_to_me, usd.paid_back_recently) == ("USD", 0, 5)


@pytest.mark.parametrize(("amount", "expected"), [
    ("100", [("old", 100)]),
    ("250", [("old", 250)]),
    ("300.10", [("old", 250), ("new", Decimal("50.10"))]),
    ("5000", [("old", 250), ("new", 400)]),
    ("0", []),
])
def test_allocate_pays_the_oldest_first_and_never_too_much(amount, expected):
    costs = [cost("new", 450, 11, paid=50), cost("done", 90, 1, paid=90), cost("old", 250, 9)]
    assert allocate(costs, Decimal(amount)) == expected


@pytest.mark.parametrize(("amount", "expected"), [
    ("700", ["a", "b", "c"]),   # everything
    ("450", ["c"]),             # one cost
    ("250", ["a", "b"]),        # the oldest two together
    ("550", None),              # b + c: a newer pair isn't guessed
    ("699.99", None),
    ("0", None),
])
def test_match_payment(amount, expected):
    matched = match_payment([cost("c", 450, 9), cost("a", 150, 1), cost("b", 100, 5)], Decimal(amount))
    assert (matched and [c.id for c in matched]) == expected


def test_match_payment_uses_what_is_left():
    assert match_payment([cost("a", 300, paid=300)], Decimal(300)) is None
    assert [c.id for c in match_payment([cost("a", 300, paid="0.3")], Decimal("299.7"))] == ["a"]


@pytest.mark.parametrize("text", [
    "19-2000145399/0800", "192000145399/0800", " 19-2000145399 / 0800 ",
    "CZ65 0800 0000 1920 0014 5399", "cz6508000000192000145399",
])
def test_czech_account_becomes_an_iban(text):
    assert normalize_account(text) == "CZ6508000000192000145399"


@pytest.mark.parametrize(("text", "iban"), [
    ("DE89 3704 0044 0532 0130 00", "DE89370400440532013000"),
    ("SK31 1200 0000 1987 4263 7541", "SK3112000000198742637541"),
    ("GB82 WEST 1234 5698 7654 32", "GB82WEST12345698765432"),
])
def test_foreign_ibans(text, iban):
    assert normalize_account(text) == iban


@pytest.mark.parametrize("text", [
    "", "hello", "19-2000145398/0800",       # number fails mod 11
    "18-2000145399/0800",                    # prefix fails mod 11
    "0000000000/0800", "2000145399/080", "1234567-2000145399/0800", "19-22000145399/0800",
    "CZ66 0800 0000 1920 0014 5399",         # wrong check digits
    "DE89 3704 0044 0532 0130 01", "CZ65080000001920001453",
])
def test_invalid_accounts_are_refused(text):
    with pytest.raises(ValueError):
        normalize_account(text)


def test_spayd():
    assert build_spayd("CZ6508000000192000145399", Decimal(700), "CZK", "Dinner and cinema", "Alex Novák") == (
        "SPD*1.0*ACC:CZ6508000000192000145399*AM:700.00*CC:CZK*MSG:Dinner and cinema*RN:Alex Nov%C3%A1k"
    )
    spayd = build_spayd("DE89370400440532013000", Decimal("12.5"), "EUR", "5 * 2 = 100%", None)
    assert spayd == "SPD*1.0*ACC:DE89370400440532013000*AM:12.50*CC:EUR*MSG:5 %2A 2 = 100%25"
    assert "MSG" not in build_spayd("DE89370400440532013000", Decimal(1), "EUR", "", None)


def test_request_message_drops_repeats_and_whole_names_past_60_characters():
    assert request_message(["Dinner", " Dinner ", "", "Cinema\ntickets"]) == "Dinner, Cinema tickets"
    assert request_message(["a" * 40, "b" * 18, "c"]) == "a" * 40 + ", " + "b" * 18
    assert request_message(["a" * 40, "b" * 19, "c"]) == "a" * 40
    assert request_message(["x" * 90]) == "x" * 60
    assert request_message([]) == ""


def test_a_part_follows_its_transaction():
    row = {
        "shared_cost_id_pk": "1", "person_id_fk": "p", "direction": OWED_TO_ME, "amount": 0.3, "currency": "CZK",
        "cost_date": "2026-01-01", "description": None, "fct_payback_items": [{"amount": 0.1}, {"amount": 0.1}],
        "fct_transactions": {"id_pk": "t", "amount": -1, "date": "2026-10-11", "merchant": None, "notes": "Pizza"},
    }
    result = to_cost(row)
    assert (result.date, result.label, result.open_amount) == (date(2026, 10, 11), "Pizza", Decimal("0.1"))


def test_shared_parts_leave_out_the_other_direction_and_serialize_as_numbers():
    row = {"person_id_fk": "p", "amount": 450.0, "dim_people": {"person_name": "Tomáš"}, "fct_payback_items": [{"amount": 50}]}
    parts = to_shared_parts([{**row, "direction": OWED_TO_ME}, {**row, "direction": I_OWE}])
    assert to_shared_parts([]) is None
    data = TransactionData(
        account_id_fk="a", category_id_fk=1, amount=Decimal(-900), date=date(2026, 10, 11),
        shared_parts=[SharedPart(**part) for part in parts],
    )
    assert '"amount":450.0,"open_amount":400.0' in data.model_dump_json()


@pytest.mark.parametrize("part", [
    {"person_id": "p", "amount": 0}, {"person_id": "p", "amount": -5}, {"person_id": "p", "amount": 1.234},
    {"amount": 5}, {"person_name": "  ", "amount": 5},
])
def test_bad_parts_are_refused(part):
    with pytest.raises(ValidationError):
        SharedPartRequest(**part)
