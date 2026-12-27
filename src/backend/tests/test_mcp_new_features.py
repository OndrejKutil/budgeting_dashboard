"""
MCP tools for merchants, shared costs and investments (merchants.py, shared_costs.py,
investments.py) and the merchant / own-part changes to the transaction tools, called through the
real MCPServer against the in-memory database of test_mcp_imports.
"""

import asyncio
import uuid
from typing import Any

import pytest
from backend.mcp_server.server import INSTRUCTIONS, server
from backend.mcp_server.tools import (
    _common,
    edit_transactions,
    investments,
    merchants,
    shared_costs,
    transactions,
)
from backend.schemas.investments import InvestmentsData, InvestmentsT212
from mcp.server.mcpserver.exceptions import ToolError
from test_mcp_imports import CHECKING, GROCERIES, USER, MemoryDb

MODULES = (edit_transactions, merchants, shared_costs, investments, transactions)


@pytest.fixture
def db(monkeypatch) -> MemoryDb:
    memory = MemoryDb()
    for name in ("dim_holdings", "fct_holding_purchases", "fct_holding_prices", "dim_holding_settings"):
        memory.tables[name] = []
    for module in MODULES:
        monkeypatch.setattr(module, "get_mcp_user", lambda ctx: USER)
        monkeypatch.setattr(module, "get_db_client", lambda token: memory)
    monkeypatch.setattr(_common, "known_currencies", lambda: {"CZK", "EUR"})
    return memory


def call(name: str, args: dict[str, Any]) -> Any:
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result.content
    return result.structured_content if result.structured_content is not None else result.content[0].text


def tx(db: MemoryDb, **fields) -> str:
    row = {"id_pk": str(uuid.uuid4()), "account_id_fk": CHECKING, "category_id_fk": GROCERIES,
           "amount": -100.0, "date": "2026-03-02", "merchant": None, "notes": None, "savings_fund_id_fk": None, **fields}
    db.tables["fct_transactions"].append(row)
    return str(row["id_pk"])


# ================================================================================================
#                                           Merchants
# ================================================================================================

def test_create_transaction_stores_merchant_under_the_users_spelling(db):
    tx(db, merchant="Billa")
    db.tables["dim_merchant_aliases"].append({"alias": "BILLA PRAHA 6", "merchant": "Billa", "alias_key": "billa praha 6"})

    saved = call("create_transactions", {"transactions": [
        {"account_id": CHECKING, "date": "2026-03-03", "amount": "-80", "category_id": GROCERIES,
         "merchant": "BILLA PRAHA 6", "notes": "party snacks"},
        {"account_id": CHECKING, "date": "2026-03-03", "amount": "-20", "category_id": GROCERIES, "merchant": "  Rohlik "},
        {"account_id": CHECKING, "date": "2026-03-03", "amount": "-5", "category_id": GROCERIES},
    ]})["result"]

    assert [s["merchant"] for s in saved] == ["Billa", "Rohlik", None]
    assert saved[0]["notes"] == "party snacks"


def test_update_transaction_sets_and_clears_merchant(db):
    tid = tx(db, merchant="Billa", notes="long old note")
    call("update_transaction", {"transaction_id": tid, "merchant": "Albert", "notes": ""})
    row = db.tables["fct_transactions"][0]
    assert row["merchant"] == "Albert" and row["notes"] is None

    call("update_transaction", {"transaction_id": tid, "merchant": ""})
    assert db.tables["fct_transactions"][0]["merchant"] is None


def test_list_merchants_counts_and_filters(db):
    for merchant in ("Billa", "Billa", "Lidl", None):
        tx(db, merchant=merchant)
    db.tables["dim_merchant_aliases"].append({"alias": "Lidl CZ", "merchant": "Lidl", "alias_key": "lidl cz"})

    everything = call("list_merchants", {})
    assert [(m["name"], m["transactions"]) for m in everything["merchants"]] == [("Billa", 2), ("Lidl", 1)]
    assert everything["merchants"][1]["other_spellings"] == ["Lidl CZ"]
    assert [m["name"] for m in call("list_merchants", {"text": "lidl cz"})["merchants"]] == ["Lidl"]


def test_rename_merges_into_an_existing_merchant(db):
    tx(db, merchant="Billa")
    tx(db, merchant="BILLA Praha")
    out = call("rename_merchant_everywhere", {"name": "BILLA Praha", "new_name": "billa"})
    assert out == {"name": "Billa", "merged": True}
    assert {t["merchant"] for t in db.tables["fct_transactions"]} == {"Billa"}
    assert db.tables["dim_merchant_aliases"][0]["alias"] == "BILLA Praha"


def test_rename_unknown_merchant_is_refused(db):
    with pytest.raises(ToolError, match="No merchant named 'Nope'"):
        call("rename_merchant_everywhere", {"name": "Nope", "new_name": "X"})


def test_notes_to_sort_lists_only_transactions_without_merchant(db):
    tx(db, notes="Billa Prague 6, Prague")
    tx(db, notes="Billa Prague 6, Prague")
    tx(db, notes="already sorted", merchant="Lidl")
    out = call("list_notes_to_sort", {})
    assert [(n["note"], n["transactions"]) for n in out["notes"]] == [("Billa Prague 6, Prague", 2)]


# ================================================================================================
#                                           Shared costs
# ================================================================================================

def test_shared_parts_are_saved_replaced_and_checked(db):
    tid = tx(db, amount=-900.0)

    call("set_shared_parts", {"transaction_id": tid, "parts": [{"person": "Eva", "amount": "450"}]})
    assert [(c["amount"], c["direction"], c["currency"]) for c in db.tables["fct_shared_costs"]] == [(450.0, "owed_to_me", "CZK")]
    assert [p["person_name"] for p in db.tables["dim_people"]] == ["Eva"]

    with pytest.raises(ToolError, match="more than the expense"):
        call("set_shared_parts", {"transaction_id": tid, "parts": [{"person": "eva", "amount": "950"}]})

    # Lowering the amount below the parts is refused too, so the shared cost can't outgrow the expense.
    with pytest.raises(ToolError, match="more than the expense"):
        call("update_transaction", {"transaction_id": tid, "amount": "-300"})
    assert db.tables["fct_transactions"][0]["amount"] == -900.0

    call("set_shared_parts", {"transaction_id": tid, "parts": []})
    assert db.tables["fct_shared_costs"] == []


def test_only_an_expense_can_be_shared(db):
    tid = tx(db, amount=500.0)
    with pytest.raises(ToolError, match="Only an expense"):
        call("set_shared_parts", {"transaction_id": tid, "parts": [{"person": "Eva", "amount": "100"}]})


def test_a_debt_is_listed_and_can_be_paid_back_with_an_expense(db):
    saved = call("add_debt", {"person": "Tom", "amount": "300", "currency": "czk", "cost_date": "2026-03-01", "description": "Tickets"})
    overview = call("get_shared_costs", {})
    assert overview["people"] == ["Tom"]
    assert overview["totals"] == [{"currency": "CZK", "owed_to_me": 0, "i_owe": 300.0}]
    assert overview["balances"][0]["direction"] == "i_owe" and overview["balances"][0]["costs"][0]["label"] == "Tickets"

    paid = call("record_payment", {
        "person": "tom", "direction": "paid", "currency": "CZK", "paid_on": "2026-03-10",
        "create_expense": {"account_id": CHECKING, "category_id": GROCERIES, "notes": "Tickets"},
    })
    assert paid["amount"] == 300.0
    assert db.tables["fct_transactions"][0]["amount"] == -300.0
    assert db.tables["fct_payback_items"][0]["shared_cost_id_fk"] == saved["shared_cost_id"]

    call("undo_payment", {"payback_id": paid["payback_id"]})
    assert db.tables["fct_paybacks"] == []


def test_payment_without_open_costs_or_known_person_is_refused(db):
    with pytest.raises(ToolError, match="no person called 'Zed'"):
        call("record_payment", {"person": "Zed", "direction": "received", "currency": "CZK", "paid_on": "2026-03-10"})
    call("add_debt", {"person": "Tom", "amount": "10", "currency": "CZK", "cost_date": "2026-03-01"})
    with pytest.raises(ToolError, match="nothing open with Tom in EUR"):
        call("record_payment", {"person": "Tom", "direction": "paid", "currency": "EUR", "paid_on": "2026-03-10"})


def test_debt_with_a_payment_cannot_be_deleted(db):
    saved = call("add_debt", {"person": "Tom", "amount": "10", "currency": "CZK", "cost_date": "2026-03-01"})
    db.tables["fct_shared_costs"][0]["fct_payback_items"] = [{"amount": 5}]
    with pytest.raises(ToolError, match="already paid"):
        call("delete_debt", {"shared_cost_id": saved["shared_cost_id"]})


# ================================================================================================
#                                           Investments
# ================================================================================================

def test_typed_in_holding_lifecycle(db):
    added = call("add_holding", {
        "name": "Pension fund", "currency": "CZK", "current_price": 120,
        "purchases": [{"quantity": 10, "price": 100, "bought_on": "2026-01-15"}],
        "ticker": "PF", "moves_like": "world",
    })
    holding_id = added["holding_id"]

    held = call("get_holding", {"holding_id": holding_id})
    assert (held["name"], held["currency"], held["current_price"], held["moves_like"]) == ("Pension fund", "CZK", 120.0, "world")
    assert held["purchases"] == [{"quantity": 10.0, "price": 100.0, "bought_on": "2026-01-15"}]

    after = call("add_holding_purchases", {"holding_id": holding_id, "purchases": [{"quantity": 5, "price": 110, "bought_on": "2026-02-15"}]})
    assert len(after["purchases"]) == 2
    assert call("set_holding_price", {"holding_id": holding_id, "price": 130})["current_price"] == 130.0

    call("delete_holding", {"holding_id": holding_id})
    assert db.tables["dim_holdings"] == []
    with pytest.raises(ToolError, match="Holding not found"):
        call("get_holding", {"holding_id": holding_id})


def test_future_purchases_are_refused(db):
    with pytest.raises(ToolError, match="can't be in the future"):
        call("add_holding", {
            "name": "X", "currency": "CZK", "current_price": 1,
            "purchases": [{"quantity": 1, "price": 1, "bought_on": "2999-01-01"}],
        })
    assert db.tables["dim_holdings"] == []


def test_get_investments_converts_and_hides_the_connection(db, monkeypatch):
    seen = {}

    def fake_overview(client, access_token, user_id, currency):
        seen["currency"] = currency
        return InvestmentsData(
            currency=currency, total_value=1.0, cash=0.0, total_cost=1.0, holdings=[],
            t212=InvestmentsT212(available=True, connected=True, last_synced_at="2026-12-22T10:00:00Z", status="ok"),
        )

    monkeypatch.setattr(investments, "_load_overview", fake_overview)
    out = call("get_investments", {"currency": "eur"})
    assert seen["currency"] == "EUR"
    assert set(out["t212"]) == {"available", "connected", "last_synced_at", "status"}


# ================================================================================================
#                                           Guidance
# ================================================================================================

def test_short_notes_are_asked_for_everywhere_a_model_reads(db):
    assert "a few words" in INSTRUCTIONS and "never write\n  sentences" in INSTRUCTIONS
    tools = {t.name: t for t in asyncio.run(server.list_tools())}
    notes = tools["create_transactions"].input_schema["$defs"]["NewTransaction"]["properties"]["notes"]["description"]
    assert "never a sentence" in notes
    assert "list_notes_to_sort" in str(call("get_guide", {"topic": "merchants"}))


# ================================================================================================
#                                           One-offs
# ================================================================================================

def test_one_off_mark_is_set_shown_and_kept_by_other_edits(db):
    saved = call("create_transactions", {"transactions": [
        {"account_id": CHECKING, "date": "2026-03-03", "amount": "-8000", "category_id": GROCERIES, "is_one_off": True},
    ]})["result"][0]
    assert saved["is_one_off"] is True

    assert call("update_transaction", {"transaction_id": saved["id"], "notes": "laptop"})["is_one_off"] is True
    assert call("update_transaction", {"transaction_id": saved["id"], "is_one_off": False})["is_one_off"] is False
