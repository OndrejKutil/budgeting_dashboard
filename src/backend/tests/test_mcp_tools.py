"""
MCP tool tests: call the tools through the real MCPServer (argument validation, output
schema, ToolError handling) with authentication and the database faked out.
"""

import asyncio
import os
import sys
from datetime import date
from typing import Any

import pytest
from mcp.server.mcpserver.exceptions import ToolError

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.mcp_server.auth import McpUser  # noqa: E402
from backend.mcp_server.server import server  # noqa: E402
from backend.mcp_server.tools import _common, analytics, lookups, transactions  # noqa: E402

USER = McpUser(user_id="user-1", email="a@example.com", access_token="token")


class FakeQuery:
    """A postgrest query builder that ignores filters and serves `rows` (range end inclusive)."""

    def __init__(self, rows: list[dict[str, Any]]) -> None:
        self.rows = rows
        self._range: tuple[int, int] | None = None

    def __getattr__(self, name: str):
        if name.startswith("_"):
            raise AttributeError(name)
        return lambda *args, **kwargs: self

    @property
    def not_(self) -> "FakeQuery":
        return self

    def range(self, start: int, end: int) -> "FakeQuery":
        self._range = (start, end)
        return self

    def execute(self):
        rows = self.rows
        if self._range is not None:
            rows = rows[self._range[0]:self._range[1] + 1]
        total = len(self.rows)

        class Response:
            data = rows
            count = total

        return Response()


class FakeDb:
    def __init__(self, tables: dict[str, list[dict[str, Any]]]) -> None:
        self.tables = tables

    def table(self, name: str) -> FakeQuery:
        return FakeQuery(self.tables.get(name, []))


def _eur_to_czk(frm, to):
    return 25.0 if (frm, to) == ("EUR", "CZK") else 1.0


@pytest.fixture
def fake(monkeypatch):
    """Authenticate as USER, serve the given tables, and use fixed exchange rates."""
    def install(tables: dict[str, list[dict[str, Any]]]) -> None:
        db = FakeDb(tables)
        for module in (lookups, transactions, analytics):
            monkeypatch.setattr(module, "get_mcp_user", lambda ctx: USER)
            monkeypatch.setattr(module, "get_db_client", lambda token: db)
        monkeypatch.setattr(transactions, "get_rate", _eur_to_czk)
        monkeypatch.setattr(lookups, "get_rate", _eur_to_czk)
        monkeypatch.setattr(_common, "known_currencies", lambda: {"CZK", "EUR"})
    return install


def call(name: str, args: dict[str, Any] | None = None):
    return asyncio.run(server.call_tool(name, args or {}))


def call_text(name: str, args: dict[str, Any] | None = None) -> str:
    result = call(name, args)
    assert not result.is_error, result.content
    return str(result.content[0].text)


def structured(result) -> Any:
    assert not result.is_error, result.content
    return result.structured_content


def tx(id_: int, day: str, amount: float, *, category="Food", type_="expense", spending="Core",
       account="Main", currency="CZK", fund=None, tags=()) -> dict[str, Any]:
    return {
        "id_pk": str(id_), "date": day, "amount": amount, "notes": f"note {id_}",
        "dim_categories_users": {"category_name": category, "type": type_, "spending_type": spending},
        "dim_accounts": {"account_name": account, "currency": currency},
        "dim_savings_funds": {"fund_name": fund} if fund else None,
        "fct_transaction_tags": [{"tag_id_fk": i, "dim_tags": {"tag_name": t}} for i, t in enumerate(tags)],
    }


# ================================================================================================
#                                       summarize_transactions
# ================================================================================================

ROWS = [
    tx(1, "2026-01-05", -100, category="Food"),
    tx(2, "2026-01-20", -10, category="Food", account="Euro", currency="EUR", tags=("Trip",)),
    tx(3, "2026-02-01", 5000, category="Salary", type_="income", spending=None),
    tx(4, "2026-02-03", -40, category="Fun stuff", spending="Fun", tags=("Trip", "Friends")),
]


def test_summarize_converts_and_groups_by_category(fake):
    fake({"fct_transactions": ROWS})
    out = structured(call("summarize_transactions", {"group_by": "category"}))
    assert out["currency"] == "CZK"
    assert out["transaction_count"] == 4
    # EUR -10 converts at 25 -> -250
    assert out["outflow"] == -390.0
    assert out["inflow"] == 5000.0
    assert out["total"] == 4610.0
    groups = {g["key"]: g for g in out["groups"]}
    assert groups["Food"] == {"key": "Food", "total": -350.0, "inflow": 0.0, "outflow": -350.0, "count": 2}
    # largest absolute total first
    assert out["groups"][0]["key"] == "Salary"


def test_summarize_by_month_is_chronological(fake):
    fake({"fct_transactions": ROWS})
    out = structured(call("summarize_transactions", {"group_by": "month"}))
    assert [g["key"] for g in out["groups"]] == ["2026-01", "2026-02"]


def test_summarize_by_tag_counts_each_tag_and_untagged(fake):
    fake({"fct_transactions": ROWS})
    out = structured(call("summarize_transactions", {"group_by": "tag"}))
    counts = {g["key"]: g["count"] for g in out["groups"]}
    assert counts == {"Trip": 2, "Friends": 1, "(no tag)": 2}


def test_summarize_reads_past_the_1000_row_page(fake):
    fake({"fct_transactions": [tx(i, "2026-01-01", -1) for i in range(2500)]})
    out = structured(call("summarize_transactions", {"group_by": "none"}))
    assert out["transaction_count"] == 2500
    assert out["total"] == -2500.0


def test_unknown_currency_is_a_tool_error(fake):
    fake({"fct_transactions": ROWS})
    # MCPServer.call_tool raises; the protocol layer turns that into an isError result.
    with pytest.raises(ToolError, match="Unknown currency 'XYZ'"):
        call("summarize_transactions", {"currency": "XYZ"})


def test_bad_argument_is_rejected_by_the_schema(fake):
    fake({"fct_transactions": ROWS})
    with pytest.raises(ToolError, match="group_by"):
        call("summarize_transactions", {"group_by": "weekday"})


# ================================================================================================
#                                       search_transactions
# ================================================================================================

def test_search_flattens_rows_and_reports_truncation(fake):
    fake({"fct_transactions": ROWS})
    out = structured(call("search_transactions", {"limit": 2}))
    assert out["total_matching"] == 4
    assert out["returned"] == 2
    first = out["transactions"][0]
    assert first == {
        "id": "1", "date": "2026-01-05", "amount": -100.0, "currency": "CZK", "notes": "note 1",
        "merchant": None, "counted_amount": -100.0, "category": "Food", "category_type": "expense", "account": "Main", "savings_fund": None, "tags": [],
        "is_one_off": False,
    }


def test_search_shows_merchant_and_own_part_of_a_shared_cost(fake):
    shared = {**tx(1, "2026-03-01", -900, category="Eating out"), "merchant": "Restaurant", "counted_amount": -450.0}
    fake({"fct_transactions": [shared]})
    found = structured(call("search_transactions", {"merchants": ["Restaurant"]}))["transactions"][0]
    assert (found["merchant"], found["amount"], found["counted_amount"]) == ("Restaurant", -900.0, -450.0)


def test_summary_counts_the_own_part_and_groups_by_merchant(fake):
    rows = [
        {**tx(1, "2026-03-01", -900, category="Eating out"), "merchant": "Restaurant", "counted_amount": -450.0},
        {**tx(2, "2026-03-02", -100), "merchant": None, "counted_amount": -100.0},
        tx(3, "2026-03-03", -50),  # an older row without counted_amount counts its amount
    ]
    fake({"fct_transactions": rows})
    out = structured(call("summarize_transactions", {"group_by": "merchant"}))
    assert out["total"] == -600.0
    assert {g["key"]: g["total"] for g in out["groups"]} == {"Restaurant": -450.0, "(no merchant)": -150.0}


def test_search_limit_is_bounded(fake):
    fake({"fct_transactions": ROWS})
    with pytest.raises(ToolError, match="limit"):
        call("search_transactions", {"limit": 500})


def test_database_failure_becomes_readable_tool_error(fake, monkeypatch):
    fake({})

    def broken(token):
        raise ConnectionError("supabase down")

    monkeypatch.setattr(transactions, "get_db_client", broken)
    with pytest.raises(ToolError) as exc:
        call("search_transactions")
    assert "Could not search transactions" in str(exc.value)
    assert "supabase down" not in str(exc.value)  # internals stay in the server log


# ================================================================================================
#                                           Lookups
# ================================================================================================

def test_list_accounts_balances_and_conversion(fake):
    fake({
        "dim_accounts": [
            {"accounts_id_pk": "a1", "account_name": "Main", "type": "checking", "currency": "CZK",
             "account_is_active": True, "account_group_id_fk": "g1"},
            {"accounts_id_pk": "a2", "account_name": "Euro", "type": "checking", "currency": "EUR",
             "account_is_active": None, "account_group_id_fk": None},
        ],
        "dim_account_groups": [{"account_groups_id_pk": "g1", "group_name": "Everyday"}],
        "fct_transactions": [
            {"account_id_fk": "a1", "amount": 1000, "date": "2026-01-01"},
            {"account_id_fk": "a1", "amount": -200, "date": "2026-01-02"},
            {"account_id_fk": "a2", "amount": 10, "date": "2026-01-03"},
        ],
    })
    out = structured(call("list_accounts"))
    accounts = {a["name"]: a for a in out["accounts"]}
    assert accounts["Main"]["balance"] == 800.0
    assert accounts["Main"]["group"] == "Everyday"
    assert accounts["Euro"]["balance_converted"] == 250.0
    assert accounts["Euro"]["is_active"] is True
    assert out["total_balance"] == 1050.0


def test_list_savings_funds_progress(fake):
    fake({
        "dim_savings_funds": [
            {"savings_funds_id_pk": "f1", "fund_name": "Car", "target_amount": 1000, "fund_is_active": True},
            {"savings_funds_id_pk": "f2", "fund_name": "Empty", "target_amount": None, "fund_is_active": False},
        ],
        # Money moved into a fund is recorded as a negative amount on the account.
        "fct_transactions": [{"savings_fund_id_fk": "f1", "amount": -250, "date": "2026-01-01"}],
    })
    funds = {f["name"]: f for f in structured(call("list_savings_funds"))["result"]}
    assert funds["Car"]["current_amount"] == 250.0
    assert funds["Car"]["progress_pct"] == 25.0
    assert funds["Empty"] == {
        "id": "f2", "name": "Empty", "target_amount": None, "current_amount": 0.0,
        "progress_pct": None, "is_active": False,
    }


def test_list_tags(fake):
    fake({"dim_tags": [{"tags_id_pk": 1, "tag_name": "Trip"}]})
    assert structured(call("list_tags"))["result"] == [{"id": 1, "name": "Trip"}]


# ================================================================================================
#                                           Net worth
# ================================================================================================

def test_net_worth_downsamples_to_month_ends(fake, monkeypatch):
    fake({})
    monkeypatch.setattr(analytics.net_worth_calc, "calculate_net_worth_timeline", lambda **kw: {
        "dates": ["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"],
        "net_worth": [100.0, 110.0, 120.0, 150.0],
        "base_currency": "CZK",
    })
    monkeypatch.setattr(analytics, "get_t212_net_worth_contribution", lambda *a: None)
    out = structured(call("get_net_worth", {"start_date": "2026-01-30", "end_date": "2026-02-02"}))
    assert out["monthly"] == [{"month": "2026-01", "net_worth": 110.0}, {"month": "2026-02", "net_worth": 150.0}]
    assert out["change"] == 50.0
    assert out["change_pct"] == 50.0
    assert out["start_date"] == str(date(2026, 1, 30))


def test_net_worth_rejects_reversed_window(fake):
    fake({})
    with pytest.raises(ToolError, match="start_date"):
        call("get_net_worth", {"start_date": "2026-02-01", "end_date": "2026-01-01"})


# ================================================================================================
#                                           Registration
# ================================================================================================

WRITE_TOOLS = {
    "create_account", "create_category", "create_savings_fund", "create_tag", "create_transactions",
    "create_recurring", "start_import", "add_import_rows", "finish_import",
    "add_debt", "record_payment", "add_holding", "add_holding_purchases",
}
EDIT_TOOLS = {
    "update_transaction", "update_account", "update_category", "update_savings_fund", "update_tag",
    "update_recurring", "set_budget", "set_shared_parts", "set_holding_price", "set_holding_targets",
    "rename_merchant_everywhere", "sort_notes",
}
DESTRUCTIVE_TOOLS = {
    "delete_transactions", "delete_account", "delete_category", "delete_savings_fund", "delete_tag",
    "delete_recurring", "delete_budget", "undo_import", "delete_debt", "undo_payment", "delete_holding",
}


def test_tools_say_whether_they_write():
    """Clients ask the user before running a tool that isn't read-only, so the hints must be right."""
    tools = {t.name: t for t in asyncio.run(server.list_tools())}
    assert WRITE_TOOLS | EDIT_TOOLS | DESTRUCTIVE_TOOLS <= set(tools)
    assert "ping" not in tools and "whoami" not in tools
    for name, tool in tools.items():
        hints = tool.annotations
        assert hints is not None, name
        if name in WRITE_TOOLS:
            assert hints.read_only_hint is False and hints.destructive_hint is False, name
        elif name in EDIT_TOOLS | DESTRUCTIVE_TOOLS:
            assert hints.read_only_hint is False and hints.destructive_hint is True, name
        else:
            assert hints.read_only_hint, name


def test_prompts_are_offered():
    names = {p.name for p in asyncio.run(server.list_prompts())}
    assert {"import_statement", "review_month", "plan_budget", "tidy_categories"} <= names


def test_guide_covers_every_topic():
    for topic in (
        "overview", "categories", "merchants", "funds", "transfers", "balances", "budgets",
        "shared_costs", "investments", "import",
    ):
        text = call_text("get_guide", {"topic": topic})
        assert len(text) > 100, topic
