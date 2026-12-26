"""
Merchant names and their other spellings, the figures on a merchant's page, and a purchase paid
from a savings fund.
"""

import datetime
import uuid
from decimal import Decimal

import fastapi
import pydantic
import pytest
from backend.helper.calculations.merchant_calc import merchant_figures
from backend.helper.merchant_history import MerchantHistory, build_description_index
from backend.helper.merchants import MerchantBook
from backend.routers import transactions as transactions_router
from backend.schemas.requests import CreateTransactionRequest, FundWithdrawalRequest

TODAY = datetime.date(2026, 10, 31)


# ================================================================================================
#                                       Names and spellings
# ================================================================================================

def _alias(alias: str, merchant: str) -> dict[str, str]:
    return {"alias": alias, "merchant": merchant}


BOOK = MerchantBook({"Billa": 96, "Pho Saigon": 12}, [_alias("BILLA PRAHA 6", "Billa"), _alias("Saigon bistro", "Pho Saigon")])


@pytest.mark.parametrize("text, expected", [
    ("Billa", "Billa"),
    ("  BILLA  ", "Billa"),
    ("Billa Praha 6", "Billa"),
    ("Billa Praha 10", "Billa"),
    ("saigon  BISTRO", "Pho Saigon"),
    ("Lidl", None),
    ("", None),
    (None, None),
])
def test_canonical_name(text, expected):
    assert BOOK.canonical(text) == expected


def test_existing_ignores_aliases():
    assert BOOK.existing("billa") == "Billa"
    assert BOOK.existing("Saigon bistro") is None


def test_a_spelling_shared_by_two_merchants_is_not_guessed():
    book = MerchantBook({"Albert 1": 3, "Albert 2": 2})
    assert book.canonical("Albert 3") is None
    assert book.canonical("albert 2") == "Albert 2"


# ================================================================================================
#                                  History of the add form
# ================================================================================================

def _past(merchant, notes, category=1):
    return {"merchant": merchant, "notes": notes, "category_id_fk": category, "account_id_fk": "a", "date": "2026-10-01"}


def test_index_joins_merchants_with_old_notes_and_aliases():
    rows = [_past("Billa", "cheese"), _past(None, "BILLA PRAHA 6"), _past(None, "Billa"), _past(None, "gift")]
    index = build_description_index(rows, today=TODAY, canonical=BOOK.canonical, aliases=BOOK.aliases)
    assert [(e["text"], e["count"], e["is_merchant"], e["aliases"]) for e in index] == [
        ("Billa", 3, True, ["BILLA PRAHA 6"]),
        ("gift", 1, False, []),
    ]


def test_history_reads_the_merchant_before_the_note():
    history = MerchantHistory([_past("Billa", "cheese", 1), _past("Billa", "milk", 1)])
    assert history.match("Billa")[0].category_id == 1
    assert history.match("cheese") == []


# ================================================================================================
#                                       The merchant page
# ================================================================================================

def _row(date, amount, *, counted=None, type="expense", category="Groceries", currency="CZK"):
    return {
        "date": date, "amount": amount, "counted_amount": amount if counted is None else counted,
        "dim_accounts": {"currency": currency}, "dim_categories_users": {"type": type, "category_name": category},
    }


def _figures(rows, **kwargs):
    rate = {("EUR", "CZK"): 25.0}
    return merchant_figures(
        rows, today=TODAY, base_currency="CZK", get_rate=lambda a, b: rate.get((a, b), 1.0), **kwargs
    )


def test_merchant_figures():
    figures = _figures([
        _row("2025-05-01", -300),
        _row("2025-06-01", -100),
        _row("2026-01-10", -200),
        _row("2026-03-10", -10, currency="EUR"),
        _row("2026-03-11", 50),  # a refund lowers the total and is not a purchase
        _row("2026-04-01", -900, counted=-450, category="Eating out"),  # half is owed back
        _row("2026-05-01", -5000, type="exclude"),
    ])
    spent = figures["kinds"]["spent"]
    assert (figures["year"], figures["usual_category"], list(figures["kinds"])) == (2026, "Groceries", ["spent"])
    assert spent["total"] == spent["share_part"] == 200 + 250 - 50 + 450
    assert (spent["count"], spent["per_month"]) == (3, 0.3)
    assert (spent["average"], spent["average_last_year"]) == (283.33, 200.0)
    assert [m["spent"] for m in figures["months"]] == [200, 0, 200, 450, 0, 0, 0, 0, 0, 0]
    assert figures["net"] is None


def test_a_merchant_not_visited_this_year_shows_its_last_year():
    figures = _figures([_row("2024-02-01", -120), _row("2024-12-01", -120)])
    assert (figures["year"], figures["kinds"]["spent"]["total"], len(figures["months"])) == (2024, 240, 12)
    assert figures["kinds"]["spent"]["average_last_year"] is None


def test_an_income_merchant_has_received_figures():
    figures = _figures([
        _row("2026-02-25", 30000, type="income", category="Salary"),
        _row("2026-03-25", 32000, type="income", category="Salary"),
    ])
    assert list(figures["kinds"]) == ["received"]
    assert (figures["kinds"]["received"]["total"], figures["kinds"]["received"]["count"]) == (62000, 2)
    assert figures["kinds"]["received"]["average"] == 31000
    assert [m["received"] for m in figures["months"]][:3] == [0, 30000, 32000]


def test_a_merchant_with_income_and_expenses_gets_a_net_not_a_blend():
    figures = _figures([
        _row("2026-02-01", -640),
        _row("2026-02-10", 1200, type="income", category="Paid back"),
    ])
    assert (figures["kinds"]["spent"]["total"], figures["kinds"]["received"]["total"], figures["net"]) == (640, 1200, 560)


def test_investments_and_savings_are_not_spending():
    figures = _figures([
        _row("2026-02-01", -8000, type="investment", category="Investing"),
        _row("2026-03-01", -2000, type="saving", category="Savings"),
        _row("2026-04-01", 1000, type="investment", category="Investing"),  # a withdrawal
    ])
    assert list(figures["kinds"]) == ["invested"]
    assert (figures["kinds"]["invested"]["total"], figures["kinds"]["invested"]["count"]) == (9000, 2)
    assert figures["usual_category"] is None


@pytest.mark.parametrize("sent, stored", [(None, None), ("", None), ("  ", None), (" Pho   Saigon ", "Pho Saigon")])
def test_merchant_of_a_request_is_cleaned(sent, stored):
    request = CreateTransactionRequest.model_validate({
        "account_id_fk": "a", "category_id_fk": 1, "amount": -1, "date": "2026-10-01", "merchant": sent,
    })
    assert request.merchant == stored


@pytest.mark.parametrize("wrong", [5, "x" * 201])
def test_bad_merchant_is_a_validation_error(wrong):
    with pytest.raises(pydantic.ValidationError):
        CreateTransactionRequest.model_validate({
            "account_id_fk": "a", "category_id_fk": 1, "amount": -1, "date": "2026-10-01", "merchant": wrong,
        })


# ================================================================================================
#                                    Paying from a fund
# ================================================================================================

FUND = str(uuid.uuid4())


class _Query:
    def __init__(self, client, table):
        self.client, self.table, self.inserted = client, table, None

    def select(self, *_):
        return self

    eq = limit = order = range = select

    def insert(self, rows):
        self.inserted = rows
        return self

    def delete(self):
        return self

    def in_(self, _, ids):
        self.client.deleted += ids
        return self

    def execute(self):
        if self.inserted is not None:
            self.client.inserts.append(self.inserted)
            return type("R", (), {"data": self.inserted})()
        data = {
            "fct_transactions": [{"id_pk": "1", "amount": -14000}, {"id_pk": "2", "amount": 1000}],
            "dim_categories_users": [{"categories_id_pk": 77}],
        }[self.table]
        return type("R", (), {"data": data})()


class _Client:
    def __init__(self):
        self.inserts: list = []
        self.deleted: list = []

    def table(self, name):
        return _Query(self, name)


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(transactions_router, "fetch_active_fund_ids", lambda _: {FUND})
    return _Client()


def _save(client, *, amount="-2506", withdraw="2500", fund=FUND, tags=()):
    request = CreateTransactionRequest(
        account_id_fk=str(uuid.uuid4()), category_id_fk=5, amount=Decimal(amount), date=TODAY,
        merchant="Decathlon", notes="shoes",
        fund_withdrawal=FundWithdrawalRequest(
            savings_fund_id_fk=fund, amount=Decimal(withdraw), notes="Withdrawal for Decathlon"
        ),
    )
    row = transactions_router._transaction_row(request, str(uuid.uuid4()))
    return transactions_router._create_paid_from_fund(client, request, row, list(tags), None, "user")


def test_purchase_and_withdrawal_go_in_one_insert(client):
    _save(client)
    [[purchase, withdrawal]] = client.inserts
    assert (purchase["amount"], purchase["merchant"], purchase["savings_fund_id_fk"]) == (-2506, "Decathlon", None)
    assert withdrawal["linked_transaction_id_fk"] == purchase["id_pk"]
    assert (withdrawal["amount"], withdrawal["merchant"], withdrawal["notes"]) == (2500, None, "Withdrawal for Decathlon")
    assert (withdrawal["category_id_fk"], withdrawal["savings_fund_id_fk"]) == (77, FUND)
    assert withdrawal["account_id_fk"] == purchase["account_id_fk"]


@pytest.mark.parametrize("wrong", [
    {"withdraw": "13000.01", "amount": "-20000"},
    {"amount": "2506"},
    {"fund": str(uuid.uuid4())},
    {"fund": "not-an-id"},
])
def test_nothing_is_saved_when_the_fund_cannot_pay(client, wrong):
    with pytest.raises(fastapi.HTTPException) as error:
        _save(client, **wrong)
    assert error.value.status_code == 400
    assert client.inserts == []


def test_both_rows_are_undone_when_the_tags_fail(client, monkeypatch):
    def fail(*_):
        raise RuntimeError("tags")

    monkeypatch.setattr(transactions_router, "_sync_transaction_tags", fail)
    with pytest.raises(RuntimeError):
        _save(client, tags=[1])
    assert client.deleted == [row["id_pk"] for row in client.inserts[0]]
