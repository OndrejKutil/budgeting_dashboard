"""Trading212 deposits/withdrawals: reading the paged transaction list, and the net-deposits series."""

from typing import Any

import pytest
from backend.helper import trading212_cash_flows as cash_flows
from backend.helper import trading212_client

USER = "user-1"


class _Result:
    def __init__(self, data):
        self.data = data


class FakeTable:
    def __init__(self, db: "FakeDb", name: str):
        self.db = db
        self.name = name
        self._op = "select"
        self._payload: Any = None
        self._range: tuple[int, int] | None = None

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def upsert(self, rows, **_kwargs):
        self._op, self._payload = "upsert", rows
        return self

    def update(self, data):
        self._op, self._payload = "update", data
        return self

    def execute(self):
        if self._op == "upsert":
            self.db.upserts.extend(self._payload)
            return _Result(self._payload)
        if self._op == "update":
            self.db.updates.append(self._payload)
            return _Result([])
        rows = self.db.stored if self.name == cash_flows.CASH_FLOWS_TABLE else []
        if self._range:
            rows = rows[self._range[0]:self._range[1]]
        return _Result(rows)


class FakeDb:
    def __init__(self, stored: list[dict] | None = None):
        self.stored = stored or []
        self.upserts: list[dict] = []
        self.updates: list[dict] = []

    def table(self, name):
        return FakeTable(self, name)


def _item(ref, type_="DEPOSIT", amount=1000.0, when="2026-01-01T10:00:00Z"):
    return {"reference": ref, "type": type_, "amount": amount, "dateTime": when}


def _connection(backfilled=False, cursor=None):
    return {
        "id_pk": "conn-1",
        "user_id_fk": USER,
        "cash_flows_backfilled_at": "2026-12-01T00:00:00Z" if backfilled else None,
        "cash_flows_cursor": cursor,
    }


def _pages(monkeypatch, pages: dict, calls: list):
    """pages: {path or None: (items, next_path) or an exception to raise}."""
    def fake(key, secret, path=None):
        calls.append(path)
        result = pages[path]
        if isinstance(result, Exception):
            raise result
        return result
    monkeypatch.setattr(cash_flows.t212, "get_transactions_page", fake)


# ------------------------------------------------------------------------------------------------
#                                   Interpreting items
# ------------------------------------------------------------------------------------------------

@pytest.mark.parametrize(
    ("type_", "amount", "expected"),
    [
        ("DEPOSIT", 500.0, 500.0),
        ("DEPOSIT", -500.0, 500.0),  # sign convention unknown: a deposit is always money in
        ("WITHDRAW", 200.0, -200.0),
        ("WITHDRAW", -200.0, -200.0),
        ("TRANSFER", -300.0, -300.0),
        ("FEE", -5.0, 0.0),  # part of the gain, not money you put in
        ("deposit", 10.0, 10.0),
        (None, 10.0, 0.0),
    ],
)
def test_net_amount(type_, amount, expected):
    assert cash_flows.net_amount(type_, amount) == expected


def test_to_row_rejects_unusable_items_and_keys_missing_references():
    assert cash_flows.to_row({"type": "DEPOSIT", "dateTime": "2026-01-01"}, USER, "CZK") is None
    assert cash_flows.to_row({"type": "DEPOSIT", "amount": "x", "dateTime": "2026-01-01"}, USER, "CZK") is None
    assert cash_flows.to_row({"amount": 5, "dateTime": "2026-01-01"}, USER, "CZK") is None

    row = cash_flows.to_row({"type": "deposit", "amount": 5, "dateTime": "2026-01-01T00:00:00Z"}, USER, "CZK")
    assert row is not None
    assert row["t212_reference"] == "deposit:2026-01-01T00:00:00Z:5.0"
    assert row["type"] == "DEPOSIT"
    assert row["currency"] == "CZK"


# ------------------------------------------------------------------------------------------------
#                                   Reading the list
# ------------------------------------------------------------------------------------------------

def test_first_sync_reads_everything_and_marks_backfill_done(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {
        None: ([_item("a"), _item("b")], "/api/v0/equity/history/transactions?cursor=2"),
        "/api/v0/equity/history/transactions?cursor=2": ([_item("c")], None),
    }, calls)
    db = FakeDb()

    cash_flows.sync_cash_flows(db, _connection(), "k", "s", "CZK")

    assert [r["t212_reference"] for r in db.upserts] == ["a", "b", "c"]
    assert db.updates[-1]["cash_flows_cursor"] is None
    assert db.updates[-1]["cash_flows_backfilled_at"]


def test_long_backfill_stops_at_page_budget_and_keeps_its_place(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {
        None: ([_item("a")], "p2"),
        "p2": ([_item("b")], "p3"),
        "p3": ([_item("c")], "p4"),
    }, calls)
    db = FakeDb()

    cash_flows.sync_cash_flows(db, _connection(), "k", "s", "CZK", max_pages=2)

    assert calls == [None, "p2"]
    assert db.updates == [{"cash_flows_cursor": "p3"}]


def test_rate_limit_mid_backfill_keeps_what_was_read_and_the_page_to_resume_at(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {
        None: ([_item("a")], "p2"),
        "p2": trading212_client.T212RateLimitError("429"),
    }, calls)
    db = FakeDb()

    cash_flows.sync_cash_flows(db, _connection(), "k", "s", "CZK")

    assert [r["t212_reference"] for r in db.upserts] == ["a"]
    assert db.updates == [{"cash_flows_cursor": "p2"}]


def test_resumed_backfill_reads_new_items_first_then_continues_from_cursor(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {
        None: ([_item("new"), _item("a")], "p2"),
        "p3": ([_item("c")], None),
    }, calls)
    db = FakeDb(stored=[{"id_pk": 1, "t212_reference": "a"}, {"id_pk": 2, "t212_reference": "b"}])

    cash_flows.sync_cash_flows(db, _connection(cursor="p3"), "k", "s", "CZK")

    assert calls == [None, "p3"]
    assert sorted(r["t212_reference"] for r in db.upserts) == ["c", "new"]
    assert db.updates[-1]["cash_flows_backfilled_at"]


def test_incremental_sync_stops_at_first_stored_reference(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {
        None: ([_item("new"), _item("old")], "p2"),
        "p2": AssertionError("should not read further"),
    }, calls)
    db = FakeDb(stored=[{"id_pk": 1, "t212_reference": "old"}])

    cash_flows.sync_cash_flows(db, _connection(backfilled=True), "k", "s", "CZK")

    assert calls == [None]
    assert [r["t212_reference"] for r in db.upserts] == ["new"]
    assert db.updates == []


def test_api_error_is_swallowed(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {None: trading212_client.T212ApiError("boom")}, calls)
    db = FakeDb()

    cash_flows.sync_cash_flows(db, _connection(), "k", "s", "CZK")  # must not raise

    assert db.upserts == [] and db.updates == []


def test_no_currency_skips_the_read(monkeypatch):
    calls: list = []
    _pages(monkeypatch, {}, calls)
    cash_flows.sync_cash_flows(FakeDb(), _connection(), "k", "s", None)
    assert calls == []


# ------------------------------------------------------------------------------------------------
#                                   Client paging
# ------------------------------------------------------------------------------------------------

@pytest.fixture
def fresh_transaction_path(monkeypatch):
    monkeypatch.setattr(trading212_client, "_transaction_path", None)


def test_transactions_page_falls_back_to_the_older_path(fresh_transaction_path, monkeypatch):
    seen: list[str] = []

    def fake_get(path, key, secret):
        seen.append(path)
        if path.startswith("/equity/history/"):
            raise trading212_client.T212NotFoundError("404")
        return {"items": [_item("a"), "junk"], "nextPagePath": "/api/v0/history/transactions?cursor=9"}

    monkeypatch.setattr(trading212_client, "_get", fake_get)

    items, next_path = trading212_client.get_transactions_page("k", "s")
    assert [i["reference"] for i in items] == ["a"]
    assert next_path == "/api/v0/history/transactions?cursor=9"

    trading212_client.get_transactions_page("k", "s", next_path)
    assert seen == [
        "/equity/history/transactions?limit=50",
        "/history/transactions?limit=50",
        "/history/transactions?cursor=9",  # nextPagePath made relative to BASE_URL
    ]

    trading212_client.get_transactions_page("k", "s")
    assert seen[-1] == "/history/transactions?limit=50"  # remembered, no second 404


def test_transactions_page_end_of_list(fresh_transaction_path, monkeypatch):
    monkeypatch.setattr(trading212_client, "_get", lambda path, key, secret: {"items": [], "nextPagePath": None})
    assert trading212_client.get_transactions_page("k", "s") == ([], None)


# ------------------------------------------------------------------------------------------------
#                                   Net deposits series
# ------------------------------------------------------------------------------------------------

def test_net_deposits_series_and_lookup():
    rows = [
        {"type": "DEPOSIT", "amount": 1000, "currency": "EUR", "occurred_at": "2026-01-01T10:00:00Z"},
        {"type": "FEE", "amount": -1, "currency": "EUR", "occurred_at": "2026-01-02T10:00:00Z"},
        {"type": "WITHDRAW", "amount": -200, "currency": "EUR", "occurred_at": "2026-02-01T10:00:00+00:00"},
    ]
    series = cash_flows.net_deposits_by_time(rows, "CZK", lambda frm, to: 25.0)

    assert [value for _, value in series] == [25000.0, 20000.0]
    assert cash_flows.net_deposits_at(series, "2025-12-31T00:00:00Z") == 0.0
    assert cash_flows.net_deposits_at(series, "2026-01-01T10:00:00Z") == 25000.0  # inclusive
    assert cash_flows.net_deposits_at(series, "2026-01-15T00:00:00+00:00") == 25000.0
    assert cash_flows.net_deposits_at(series, "2026-06-01T00:00:00Z") == 20000.0


def test_to_row_keeps_the_items_own_currency():
    item = {"type": "DEPOSIT", "amount": 74.0, "currency": "EUR", "dateTime": "2026-07-07T12:59:20Z", "reference": "r1"}
    assert cash_flows.to_row(item, USER, "CZK")["currency"] == "EUR"
    no_currency = {k: v for k, v in item.items() if k != "currency"}
    assert cash_flows.to_row(no_currency, USER, "CZK")["currency"] == "CZK"


def test_currency_conversion_pair_is_not_a_deposit():
    at = "2025-10-08T17:56:02Z"
    rows = [
        cash_flows.to_row({"type": "DEPOSIT", "amount": 1534.02, "currency": "CZK", "dateTime": at, "reference": "a"}, USER, "CZK"),
        cash_flows.to_row({"type": "WITHDRAW", "amount": -73.06, "currency": "USD", "dateTime": at, "reference": "b"}, USER, "CZK"),
        cash_flows.to_row({"type": "FEE", "amount": -2.3, "currency": "CZK", "dateTime": at, "reference": "c"}, USER, "CZK"),
        cash_flows.to_row({"type": "DEPOSIT", "amount": 500.0, "currency": "CZK", "dateTime": "2025-10-09T08:00:00Z", "reference": "d"}, USER, "CZK"),
    ]
    cash_flows.mark_conversions(rows)
    assert [r["type"] for r in rows] == ["CONVERSION", "CONVERSION", "FEE", "DEPOSIT"]
    assert cash_flows.net_amount("CONVERSION", 1534.02) == 0.0


def test_same_currency_deposit_and_withdrawal_at_one_moment_stay_as_they_are():
    at = "2025-10-08T17:56:02Z"
    rows = [
        cash_flows.to_row({"type": "DEPOSIT", "amount": 100.0, "currency": "CZK", "dateTime": at, "reference": "a"}, USER, "CZK"),
        cash_flows.to_row({"type": "WITHDRAW", "amount": -100.0, "currency": "CZK", "dateTime": at, "reference": "b"}, USER, "CZK"),
    ]
    cash_flows.mark_conversions(rows)
    assert [r["type"] for r in rows] == ["DEPOSIT", "WITHDRAW"]
