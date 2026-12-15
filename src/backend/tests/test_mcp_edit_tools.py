"""
Tests for the create / edit / delete MCP tools (edit_transactions.py, setup.py, planning.py),
through the real MCPServer against the in-memory database of test_mcp_imports.
"""

import asyncio
import uuid
from typing import Any

import pytest
from backend.mcp_server.server import server
from backend.mcp_server.tools import _common, edit_transactions, planning, setup
from mcp.server.mcpserver.exceptions import ToolError
from test_mcp_imports import CHECKING, EXCLUDE, FUND, GROCERIES, SALARY, SAVINGS, USER, MemoryDb


@pytest.fixture
def db(monkeypatch) -> MemoryDb:
    memory = MemoryDb()
    memory.tables.setdefault("dim_recurring", [])
    memory.tables.setdefault("fct_budgets", [])
    for module in (edit_transactions, setup, planning):
        monkeypatch.setattr(module, "get_mcp_user", lambda ctx: USER)
        monkeypatch.setattr(module, "get_db_client", lambda token: memory)
    monkeypatch.setattr(_common, "known_currencies", lambda: {"CZK", "EUR"})
    return memory


def call(name: str, args: dict[str, Any]) -> Any:
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result.content
    return result.structured_content if result.structured_content is not None else result.content[0].text


def text(name: str, args: dict[str, Any]) -> str:
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result.content
    return str(result.content[0].text)


def tx(db: MemoryDb, **fields) -> str:
    row = {"id_pk": str(uuid.uuid4()), "account_id_fk": CHECKING, "category_id_fk": GROCERIES,
           "amount": -100.0, "date": "2026-03-02", "notes": None, "savings_fund_id_fk": None, **fields}
    db.tables["fct_transactions"].append(row)
    return str(row["id_pk"])


# ================================================================================================
#                                           Transactions
# ================================================================================================

def test_create_transactions_with_tags(db):
    saved = call("create_transactions", {"transactions": [
        {"account_id": CHECKING, "date": "2026-03-02", "amount": "-250", "category_id": GROCERIES, "notes": "Lunch", "tag_ids": [7]},
    ]})["result"]
    assert saved[0]["amount"] == -250.0 and saved[0]["notes"] == "Lunch"
    assert db.tables["fct_transaction_tags"][0]["tag_id_fk"] == 7


def test_create_rejects_foreign_ids_and_adds_nothing(db):
    with pytest.raises(ToolError, match="category 999"):
        call("create_transactions", {"transactions": [
            {"account_id": CHECKING, "date": "2026-03-02", "amount": "-1", "category_id": GROCERIES},
            {"account_id": CHECKING, "date": "2026-03-02", "amount": "-1", "category_id": 999},
        ]})
    assert db.tables["fct_transactions"] == []


def test_update_changes_only_given_fields(db):
    tid = tx(db, notes="Albert")
    saved = call("update_transaction", {"transaction_id": tid, "category_id": SALARY, "amount": "120"})
    row = db.tables["fct_transactions"][0]
    assert (row["category_id_fk"], row["amount"], row["notes"]) == (SALARY, 120.0, "Albert")
    assert saved["category_id"] == SALARY


def test_update_moves_into_and_out_of_a_fund(db):
    tid = tx(db)
    call("update_transaction", {"transaction_id": tid, "savings_fund_id": FUND})
    assert db.tables["fct_transactions"][0]["savings_fund_id_fk"] == FUND
    call("update_transaction", {"transaction_id": tid, "remove_savings_fund": True})
    assert db.tables["fct_transactions"][0]["savings_fund_id_fk"] is None


def test_update_unknown_transaction(db):
    with pytest.raises(ToolError, match="No transaction"):
        call("update_transaction", {"transaction_id": str(uuid.uuid4()), "notes": "x"})


def test_delete_needs_every_id_to_exist(db):
    keep, gone = tx(db), tx(db)
    with pytest.raises(ToolError, match="Nothing was deleted"):
        call("delete_transactions", {"transaction_ids": [gone, str(uuid.uuid4())]})
    assert len(db.tables["fct_transactions"]) == 2
    assert "Deleted 1" in text("delete_transactions", {"transaction_ids": [gone]})
    assert [t["id_pk"] for t in db.tables["fct_transactions"]] == [keep]


# ================================================================================================
#                                   Accounts, categories, funds, tags
# ================================================================================================

def test_account_with_balance_cannot_be_deleted(db):
    tx(db, amount=500.0)
    with pytest.raises(ToolError, match="balance is 500"):
        call("delete_account", {"account_id": CHECKING})


def test_account_at_zero_with_history_is_closed_not_deleted(db):
    tx(db, amount=500.0)
    tx(db, amount=-500.0)
    assert "closed instead" in text("delete_account", {"account_id": CHECKING})
    account = next(a for a in db.tables["dim_accounts"] if a["accounts_id_pk"] == CHECKING)
    assert account["account_is_active"] is False


def test_unused_account_is_deleted(db):
    assert text("delete_account", {"account_id": SAVINGS}) == "Account deleted."
    assert all(a["accounts_id_pk"] != SAVINGS for a in db.tables["dim_accounts"])


def test_currency_of_an_account_with_transactions_is_fixed(db):
    tx(db)
    with pytest.raises(ToolError, match="currency can't change"):
        call("update_account", {"account_id": CHECKING, "currency": "EUR"})


def test_rename_refuses_another_rows_name(db):
    with pytest.raises(ToolError, match="already named 'Paycheck'"):
        call("update_category", {"category_id": GROCERIES, "name": "paycheck"})
    assert "updated" in text("update_category", {"category_id": GROCERIES, "name": "Food"})


def test_used_category_is_archived(db):
    tx(db, category_id_fk=EXCLUDE)
    assert "archived" in text("delete_category", {"category_id": EXCLUDE})
    assert "deleted" in text("delete_category", {"category_id": SALARY})


def test_fund_lifecycle(db):
    fund = call("create_savings_fund", {"name": "Japan", "target_amount": 37500})
    assert "updated" in text("update_savings_fund", {"savings_fund_id": fund["id"], "target_amount": 40000})
    tx(db, amount=-7500.0, savings_fund_id_fk=fund["id"])
    with pytest.raises(ToolError, match="still holds 7500"):
        call("delete_savings_fund", {"savings_fund_id": fund["id"]})


def test_tag_lifecycle(db):
    tag = call("create_tag", {"name": "Japan 2027"})
    with pytest.raises(ToolError, match="already named"):
        call("create_tag", {"name": "japan 2027"})
    assert "renamed" in text("update_tag", {"tag_id": tag["id"], "name": "Japan"})
    assert text("delete_tag", {"tag_id": tag["id"]}) == "Tag deleted."


# ================================================================================================
#                                   Recurring payments and budgets
# ================================================================================================

def test_recurring_lifecycle(db):
    created = call("create_recurring", {
        "account_id": CHECKING, "category_id": GROCERIES, "amount": "-259", "cadence": "monthly",
        "next_date": "2027-01-05", "notes": "Disney+",
    })
    rid = created["id"]
    updated = call("update_recurring", {"recurring_id": rid, "amount": "-299"})
    assert updated["amount"] == -299.0 and updated["notes"] == "Disney+"
    assert text("delete_recurring", {"recurring_id": rid}) == "Recurring payment deleted."


def test_recurring_auto_post_needs_exact_amount(db):
    with pytest.raises(ToolError, match="auto_post needs an exact amount"):
        call("create_recurring", {
            "account_id": CHECKING, "category_id": GROCERIES, "amount": "-1200", "cadence": "monthly",
            "next_date": "2027-01-05", "auto_post": True, "amount_mode": "approximate",
        })


def test_set_budget_creates_then_replaces(db):
    rows = [{"group": "expense", "name": "Food", "amount": "6000", "category_ids": [GROCERIES]}]
    assert text("set_budget", {"year": 2027, "month": 1, "rows": rows}).startswith("Created")
    assert text("set_budget", {"year": 2027, "month": 1, "rows": rows * 2}).startswith("Replaced")
    assert len(db.tables["fct_budgets"]) == 1
    assert len(db.tables["fct_budgets"][0]["plan_json"]["rows"]) == 2


def test_set_budget_rejects_unknown_category(db):
    with pytest.raises(ToolError, match="category 999"):
        call("set_budget", {"year": 2027, "month": 1, "rows": [{"group": "expense", "name": "X", "amount": "1", "category_ids": [999]}]})
    assert db.tables["fct_budgets"] == []
