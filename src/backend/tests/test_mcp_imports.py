"""
Tests for the AI import tools (mcp_server/tools/imports.py) and the setup tools (setup.py),
called through the real MCPServer against an in-memory database that applies filters.
"""

import asyncio
import datetime
import itertools
import os
import sys
import uuid
from typing import Any

import pytest
from mcp.server.mcpserver.exceptions import ToolError

current_dir = os.path.dirname(os.path.abspath(__file__))
src_path = os.path.abspath(os.path.join(current_dir, "../../"))
if src_path not in sys.path:
    sys.path.insert(0, src_path)

from backend.mcp_server.auth import McpUser  # noqa: E402
from backend.mcp_server.server import server  # noqa: E402
from backend.mcp_server.tools import _common, imports, setup  # noqa: E402

USER = McpUser(user_id="user-1", email="a@example.com", access_token="token")
CHECKING = "11111111-1111-1111-1111-111111111111"
SAVINGS = "22222222-2222-2222-2222-222222222222"
FUND = "33333333-3333-3333-3333-333333333333"
GROCERIES, SALARY, EXCLUDE = 10, 11, 12

_ids = itertools.count(100)
PRIMARY_KEYS = {
    "fct_import_batches": ("import_batch_id_pk", "uuid"),
    "fct_import_staged_rows": ("staged_row_id_pk", "int"),
    "fct_transactions": ("id_pk", "uuid"),
    "dim_categories_users": ("categories_id_pk", "int"),
    "dim_accounts": ("accounts_id_pk", "uuid"),
    "dim_savings_funds": ("savings_funds_id_pk", "uuid"),
    "dim_tags": ("tags_id_pk", "int"),
    "dim_recurring": ("recurring_id_pk", "uuid"),
    "fct_budgets": ("id_pk", "uuid"),
    "dim_people": ("person_id_pk", "uuid"),
    "fct_shared_costs": ("shared_cost_id_pk", "uuid"),
    "fct_paybacks": ("payback_id_pk", "uuid"),
    "dim_holdings": ("holding_id_pk", "uuid"),
}


class Query:
    """Enough of a postgrest builder: filters, order, range, insert, update, delete."""

    def __init__(self, db: "MemoryDb", table: str) -> None:
        self.db, self.table = db, table
        self.filters: list = []
        self.action = "select"
        self.payload: Any = None
        self._range: tuple[int, int] | None = None
        self._limit: int | None = None
        self._negate = False

    def select(self, *args, **kwargs):
        return self

    def order(self, *args, **kwargs):
        return self

    def eq(self, col, value):
        self.filters.append(lambda r: str(r.get(col)) == str(value))
        return self

    def in_(self, col, values):
        wanted = {str(v) for v in values}
        self.filters.append(lambda r: str(r.get(col)) in wanted)
        return self

    def gte(self, col, value):
        self.filters.append(lambda r: str(r.get(col)) >= str(value))
        return self

    def lte(self, col, value):
        self.filters.append(lambda r: str(r.get(col)) <= str(value))
        return self

    def lt(self, col, value):
        self.filters.append(lambda r: str(r.get(col)) < str(value))
        return self

    def is_(self, col, value):
        # `.not_.is_(col, "null")` is "col is not null".
        negate, self._negate = self._negate, False
        is_null = lambda r: r.get(col) is None  # noqa: E731
        self.filters.append((lambda r: not is_null(r)) if negate else is_null)
        return self

    def limit(self, n):
        self._limit = n
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def insert(self, rows):
        self.action, self.payload = "insert", rows if isinstance(rows, list) else [rows]
        return self

    def upsert(self, rows, on_conflict=None, **kwargs):
        self.action, self.payload = "upsert", rows if isinstance(rows, list) else [rows]
        self._conflict = on_conflict
        return self

    def update(self, values):
        self.action, self.payload = "update", values
        return self

    def delete(self):
        self.action = "delete"
        return self

    def _matching(self) -> list[dict]:
        return [r for r in self.db.tables.setdefault(self.table, []) if all(f(r) for f in self.filters)]

    def execute(self):
        rows = self.db.tables.setdefault(self.table, [])
        if self.action == "insert":
            if self.table in self.db.fail_inserts:
                raise RuntimeError(f"insert into {self.table} failed")
            pk, kind = PRIMARY_KEYS.get(self.table, (None, None))
            data = []
            for row in self.payload:
                # Stamped now, as Postgres does: start_import clears pending imports older than a day.
                new = {"created_at": datetime.datetime.now(datetime.UTC).isoformat(), **row}
                if pk and pk not in new:
                    new[pk] = str(uuid.uuid4()) if kind == "uuid" else next(_ids)
                rows.append(new)
                data.append(new)
        elif self.action == "upsert":
            pk, _ = PRIMARY_KEYS.get(self.table, (None, None))
            keys = self._conflict.split(",") if self._conflict else [pk]
            data = []
            for row in self.payload:
                existing = next((r for r in rows if all(r.get(k) == row.get(k) for k in keys)), None)
                if existing is not None:
                    existing.update(row)
                    data.append(existing)
                else:
                    rows.append(dict(row))
                    data.append(rows[-1])
        elif self.action == "update":
            data = self._matching()
            for row in data:
                row.update(self.payload)
        elif self.action == "delete":
            data = self._matching()
            self.db.tables[self.table] = [r for r in rows if r not in data]
        else:
            data = self._matching()
            if self._range is not None:
                data = data[self._range[0]:self._range[1] + 1]
            if self._limit is not None:
                data = data[: self._limit]

        class Response:
            pass

        response = Response()
        response.data = [dict(r) for r in data]  # type: ignore[attr-defined]
        return response

    @property
    def not_(self):
        self._negate = True
        return self


class MemoryDb:
    def __init__(self) -> None:
        self.fail_inserts: set[str] = set()
        self.tables: dict[str, list[dict]] = {
            "dim_accounts": [
                {"accounts_id_pk": CHECKING, "account_name": "Fio", "account_is_active": True, "currency": "CZK"},
                {"accounts_id_pk": SAVINGS, "account_name": "Savings", "account_is_active": True, "currency": "CZK"},
            ],
            "dim_categories_users": [
                {"categories_id_pk": GROCERIES, "category_name": "Groceries", "type": "expense", "is_active": True},
                {"categories_id_pk": SALARY, "category_name": "Paycheck", "type": "income", "is_active": True},
                {"categories_id_pk": EXCLUDE, "category_name": "Exclude", "type": "exclude", "is_active": True},
            ],
            "dim_savings_funds": [{"savings_funds_id_pk": FUND, "fund_name": "Emergency", "fund_is_active": True}],
            "dim_tags": [{"tags_id_pk": 7, "tag_name": "Holiday"}],
            "dim_categories": [],
            "fct_transactions": [],
            "fct_transaction_tags": [],
            "fct_import_batches": [],
            "fct_import_staged_rows": [],
            "dim_merchant_aliases": [],
            "dim_people": [],
            "fct_shared_costs": [],
            "fct_paybacks": [],
            "fct_payback_items": [],
        }

    def table(self, name: str) -> Query:
        return Query(self, name)


@pytest.fixture
def db(monkeypatch) -> MemoryDb:
    memory = MemoryDb()
    for module in (imports, setup):
        monkeypatch.setattr(module, "get_mcp_user", lambda ctx: USER)
        monkeypatch.setattr(module, "get_db_client", lambda token: memory)
    monkeypatch.setattr(_common, "known_currencies", lambda: {"CZK", "EUR"})
    return memory


def call(name: str, args: dict[str, Any]) -> Any:
    result = asyncio.run(server.call_tool(name, args))
    assert not result.is_error, result.content
    return result.structured_content


def row(amount: str, date: str = "2026-03-02", category: int = GROCERIES, account: str = CHECKING, **extra) -> dict:
    return {"account_id": account, "date": date, "amount": amount, "category_id": category, **extra}


def start(db: MemoryDb) -> str:
    return str(call("start_import", {"app_name": "Claude"})["import_id"])


def transactions(db: MemoryDb) -> list[dict]:
    return db.tables["fct_transactions"]


# ================================================================================================
#                                           Happy path
# ================================================================================================

def test_rows_sent_in_chunks_become_one_committed_import(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-120.50"), row("-80", date="2026-03-05")]})
    added = call("add_import_rows", {"import_id": import_id, "rows": [row("45000", date="2026-03-10", category=SALARY)]})
    assert added["rows_staged"] == 3
    assert transactions(db) == []  # nothing visible before finish

    done = call("finish_import", {"import_id": import_id, "expected_row_count": 3, "expected_total": "44799.50"})

    assert done["transactions_imported"] == 3 and done["duplicates_skipped"] == 0
    assert {t["import_batch_id_fk"] for t in transactions(db)} == {import_id}
    assert sorted(t["amount"] for t in transactions(db)) == [-120.5, -80.0, 45000.0]
    batch = db.tables["fct_import_batches"][0]
    assert batch["status"] == "committed" and batch["source"] == "ai" and batch["source_name"] == "Claude"
    assert batch["account_id_fk"] == CHECKING and batch["row_count"] == 3
    assert (batch["date_from"], batch["date_to"]) == ("2026-03-02", "2026-03-10")
    assert db.tables["fct_import_staged_rows"] == []


def test_import_spanning_accounts_has_no_single_account(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [
        row("-5000", category=EXCLUDE), row("5000", category=EXCLUDE, account=SAVINGS),
    ]})
    call("finish_import", {"import_id": import_id, "expected_row_count": 2, "expected_total": "0"})
    assert db.tables["fct_import_batches"][0]["account_id_fk"] is None


def test_tags_are_linked(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-300", tag_ids=[7])]})
    call("finish_import", {"import_id": import_id, "expected_row_count": 1, "expected_total": "-300"})
    links = db.tables["fct_transaction_tags"]
    assert len(links) == 1 and links[0]["tag_id_fk"] == 7
    assert links[0]["transaction_id_fk"] == transactions(db)[0]["id_pk"]


# ================================================================================================
#                                           Safety checks
# ================================================================================================

def test_unknown_ids_reject_the_whole_chunk(db):
    import_id = start(db)
    with pytest.raises(ToolError) as e:
        call("add_import_rows", {"import_id": import_id, "rows": [
            row("-10"), row("-20", category=999), row("-30", account=str(uuid.uuid4())), row("0"),
        ]})
    message = str(e.value)
    assert "No rows were added" in message
    assert "category 999" in message and "is not one of the user's active accounts" in message
    assert "amount is 0" in message
    assert db.tables["fct_import_staged_rows"] == []


def test_future_dates_are_rejected(db):
    import_id = start(db)
    with pytest.raises(ToolError, match="future"):
        call("add_import_rows", {"import_id": import_id, "rows": [row("-10", date="2999-01-01")]})


def test_count_or_total_mismatch_saves_nothing(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-10"), row("-20")]})
    with pytest.raises(ToolError, match="Nothing was saved: 2 rows totalling -30.00 arrived"):
        call("finish_import", {"import_id": import_id, "expected_row_count": 3, "expected_total": "-30"})
    with pytest.raises(ToolError, match="Nothing was saved"):
        call("finish_import", {"import_id": import_id, "expected_row_count": 2, "expected_total": "-31"})
    assert transactions(db) == []
    assert db.tables["fct_import_batches"][0]["status"] == "pending"


def test_finished_import_takes_no_more_rows(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-10")]})
    call("finish_import", {"import_id": import_id, "expected_row_count": 1, "expected_total": "-10"})
    with pytest.raises(ToolError, match="already finished"):
        call("add_import_rows", {"import_id": import_id, "rows": [row("-10")]})


def test_unknown_import_id(db):
    with pytest.raises(ToolError, match="No import with id"):
        call("add_import_rows", {"import_id": str(uuid.uuid4()), "rows": [row("-10")]})


def test_failed_tag_links_roll_the_transactions_back(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-300", tag_ids=[7])]})
    db.fail_inserts.add("fct_transaction_tags")
    with pytest.raises(ToolError, match="Could not finish the import"):
        call("finish_import", {"import_id": import_id, "expected_row_count": 1, "expected_total": "-300"})
    assert transactions(db) == []
    assert len(db.tables["fct_import_staged_rows"]) == 1  # kept for a retry


# ================================================================================================
#                                           Duplicates
# ================================================================================================

def test_rows_already_in_the_app_are_skipped_one_for_one(db):
    db.tables["fct_transactions"].append(
        {"id_pk": "old", "account_id_fk": CHECKING, "date": "2026-03-02", "amount": -100.0}
    )
    import_id = start(db)
    # Two real 100 CZK payments on one day; only one is in the app already.
    call("add_import_rows", {"import_id": import_id, "rows": [row("-100"), row("-100"), row("-50")]})
    done = call("finish_import", {"import_id": import_id, "expected_row_count": 3, "expected_total": "-250"})
    assert done["duplicates_skipped"] == 1 and done["transactions_imported"] == 2
    assert len(transactions(db)) == 3


def test_everything_duplicate_imports_nothing(db):
    db.tables["fct_transactions"].append(
        {"id_pk": "old", "account_id_fk": CHECKING, "date": "2026-03-02", "amount": -100.0}
    )
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-100")]})
    with pytest.raises(ToolError, match="already in the app"):
        call("finish_import", {"import_id": import_id, "expected_row_count": 1, "expected_total": "-100"})


# ================================================================================================
#                                           Balances
# ================================================================================================

def test_closing_balance_adds_one_starting_balance_row(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-200", date="2026-03-02"), row("1000", date="2026-03-20", category=SALARY)]})
    done = call("finish_import", {
        "import_id": import_id, "expected_row_count": 2, "expected_total": "800",
        "closing_balances": [{"account_id": CHECKING, "balance": "10800"}],
    })
    assert done["starting_balances"] == [{"account_id": CHECKING, "savings_fund_id": None, "amount": 10000.0}]
    starting = [t for t in transactions(db) if t["notes"] == "Starting balance"]
    assert len(starting) == 1
    assert starting[0]["date"] == "2026-03-01"  # the day before the account's first row
    assert starting[0]["category_id_fk"] == EXCLUDE  # an existing exclude category is reused
    assert starting[0]["import_batch_id_fk"] == import_id  # undone with the import
    assert sum(t["amount"] for t in transactions(db)) == 10800.0


def test_fund_opening_moves_the_fund_not_the_account(db):
    import_id = start(db)
    # 5000 put into the fund during the statement; the fund holds 20 000 at the end.
    call("add_import_rows", {"import_id": import_id, "rows": [row("-5000", savings_fund_id=FUND)]})
    done = call("finish_import", {
        "import_id": import_id, "expected_row_count": 1, "expected_total": "-5000",
        "closing_balances": [{"account_id": CHECKING, "balance": "30000"}],
        "fund_balances": [{"savings_fund_id": FUND, "balance": "20000", "account_id": CHECKING}],
    })
    assert done["fund_openings"] == [{"account_id": None, "savings_fund_id": FUND, "amount": 15000.0}]
    rows = transactions(db)
    fund_total = -sum(t["amount"] for t in rows if t.get("savings_fund_id_fk") == FUND)
    account_total = sum(t["amount"] for t in rows if t["account_id_fk"] == CHECKING)
    assert fund_total == 20000.0
    assert account_total == 30000.0


def test_balance_for_someone_elses_account_saves_nothing(db):
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-10")]})
    with pytest.raises(ToolError, match="not one of the user's active accounts"):
        call("finish_import", {
            "import_id": import_id, "expected_row_count": 1, "expected_total": "-10",
            "closing_balances": [{"account_id": str(uuid.uuid4()), "balance": "5"}],
        })
    assert transactions(db) == []


# ================================================================================================
#                                           List and undo
# ================================================================================================

def test_list_shows_only_finished_imports_and_undo_removes_one(db):
    pending = start(db)
    import_id = start(db)
    call("add_import_rows", {"import_id": import_id, "rows": [row("-10"), row("-20")]})
    call("finish_import", {"import_id": import_id, "expected_row_count": 2, "expected_total": "-30"})

    listed = call("list_imports", {})["result"]
    assert [i["import_id"] for i in listed] == [import_id]
    assert listed[0]["source"] == "ai" and listed[0]["transactions"] == 2

    message = asyncio.run(server.call_tool("undo_import", {"import_id": import_id})).content[0].text
    assert "2 transaction(s)" in message
    assert transactions(db) == []
    assert [b["import_batch_id_pk"] for b in db.tables["fct_import_batches"]] == [pending]


# ================================================================================================
#                                           Setup tools
# ================================================================================================

def test_create_category_and_account(db):
    category = call("create_category", {"name": "Pets", "type": "expense", "spending_type": "Necessary"})
    assert category["name"] == "Pets" and isinstance(category["id"], int)
    account = call("create_account", {"name": "Fio savings", "type": "savings", "currency": "czk"})
    assert account["currency"] == "CZK"
    assert any(a["account_name"] == "Fio savings" for a in db.tables["dim_accounts"])


def test_existing_names_are_not_created_twice(db):
    with pytest.raises(ToolError, match=f"already exists \\(id {GROCERIES}\\)"):
        call("create_category", {"name": " groceries ", "type": "expense", "spending_type": "Core"})
    with pytest.raises(ToolError, match="already exists"):
        call("create_account", {"name": "FIO", "type": "checking", "currency": "CZK"})


def test_unknown_currency_is_rejected(db):
    with pytest.raises(ToolError, match="Unknown currency"):
        call("create_account", {"name": "Wallet", "type": "cash", "currency": "XYZ"})

