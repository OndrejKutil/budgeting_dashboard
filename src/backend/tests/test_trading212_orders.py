"""Trading 212 orders: CSV exports and the paged order history. All rows are made up."""

from decimal import Decimal

import pytest
from backend.helper import trading212_orders as orders
from backend.helper.trading212_client import T212ApiError, T212PermissionError, T212RateLimitError

USER = "user-1"
HEADER = (
    "Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),"
    "Exchange rate,Total,Currency (Total)"
)


def _csv(*lines, header=HEADER):
    return "\n".join([header, *lines]).encode()


def test_csv_reads_every_kind_of_order_and_skips_the_rest():
    rows = orders.parse_csv(_csv(
        "Market buy,2025-03-03 09:00:01+00:00,IE0000000001,AAA,Fund A,,EOF1,1.5000000000,100.00,EUR,0.04,3750.00,CZK",
        "Limit sell,2025-03-04 09:00:01.987,US0000000001,BBB,Company B,,EOF2,2,10.00,USD,0.045,440.00,CZK",
        "Stop buy,2025-03-05 09:00:01,IE0000000002,CCC,Fund C,,EOF3,3,250.00,GBX,,8.70,EUR",
        "Stop limit sell,2025-03-05 10:00:01,IE0000000002,CCC,Fund C,,EOF4,3,250.00,GBX,,8.70,EUR",
        "Deposit,2025-03-01 09:00:00,,,,,D1,,,,,1000.00,CZK",
        "Dividend (Dividend),2025-03-06 09:00:00,US0000000001,BBB,Company B,,,2,0.10,USD,,4.00,CZK",
    ), "a.csv", USER)
    assert [(r["side"], r["ticker"], r["quantity"], r["total"], r["currency"]) for r in rows] == [
        ("buy", "AAA", "1.5000000000", "3750.00", "CZK"),
        ("sell", "BBB", "2", "440.00", "CZK"),
        ("buy", "CCC", "3", "8.70", "EUR"),
        ("sell", "CCC", "3", "8.70", "EUR"),
    ]
    assert rows[1]["filled_at"] == "2025-03-04T09:00:01+00:00"
    assert rows[2]["price_currency"] == "GBX"
    assert {r["source"] for r in rows} == {"csv"}


def test_csv_older_header_with_the_currency_in_the_column_name():
    header = "Action,Time,ISIN,Ticker,Name,No. of shares,Price / share,Currency (Price / share),Total (EUR),ID"
    (row,) = orders.parse_csv(
        _csv("Market buy,2022-03-03 09:00:01,IE0000000001,AAA,Fund A,2,50.00,EUR,100.10,EOF1", header=header), "a.csv", USER
    )
    assert (row["total"], row["currency"]) == ("100.10", "EUR")


def test_csv_without_a_total_falls_back_to_price_times_pieces():
    (row,) = orders.parse_csv(
        _csv("Market buy,2025-03-03 09:00:01,IE0000000002,CCC,Fund C,,EOF1,3,250.00,GBX,,,"), "a.csv", USER
    )
    assert (Decimal(row["total"]), row["currency"]) == (Decimal("7.5"), "GBP")


def test_csv_split_is_not_a_trade():
    rows = orders.parse_csv(_csv(
        "Stock split close,2025-03-03 09:00:01,US0000000001,BBB,Company B,,EOF1,2,100.00,USD,,4400,CZK",
        "Stock split open,2025-03-03 09:00:01,US0000000001,BBB,Company B,,EOF2,20,10.00,USD,,4400,CZK",
    ), "a.csv", USER)
    assert [r["side"] for r in rows] == ["split_out", "split_in"]


@pytest.mark.parametrize("content", [b"", b"Date,Amount\n2025-01-01,5", b"\xff\xfe\x00bad", b"\x89PNG\r\n"])
def test_csv_that_is_something_else_is_refused_by_name(content):
    with pytest.raises(orders.OrdersFileError, match="other.csv"):
        orders.parse_csv(content, "other.csv", USER)


@pytest.mark.parametrize("line", [
    "Market buy,not a time,IE0000000001,AAA,Fund A,,EOF1,1,100.00,EUR,,100,EUR",
    "Market buy,2025-03-03 09:00:01,IE0000000001,AAA,Fund A,,EOF1,x,100.00,EUR,,100,EUR",
    "Market buy,2025-03-03 09:00:01,,AAA,Fund A,,EOF1,1,100.00,EUR,,100,EUR",
])
def test_csv_with_an_unreadable_order_says_which_line(line):
    with pytest.raises(orders.OrdersFileError, match="line 2"):
        orders.parse_csv(_csv(line), "a.csv", USER)


def _item(day, *, quantity=1.5, side="BUY", kind="TRADE", isin="IE0000000001", fill=True):
    return {
        "order": {
            "id": day, "side": side, "ticker": "AAAd_EQ", "currency": "EUR",
            "instrument": {"ticker": "AAAd_EQ", "isin": isin, "name": "Fund A", "currency": "EUR"},
        },
        "fill": {
            "id": 100 + day, "type": kind, "quantity": quantity, "price": 100.0,
            "filledAt": f"2026-01-{day:02d}T09:00:01.250Z",
            "walletImpact": {"currency": "CZK", "netValue": -3750.0, "fxRate": 0.04, "taxes": []},
        } if fill else None,
    }


def test_api_fill_and_csv_row_of_the_same_order_have_the_same_key():
    api = orders.api_row(_item(5, quantity=1.5), USER)
    (from_csv,) = orders.parse_csv(
        _csv("Market buy,2026-01-05 09:00:01+00:00,IE0000000001,AAA,Fund A,,EOF1,1.5000000000,100.00,EUR,,3750.00,CZK"),
        "a.csv", USER,
    )
    assert orders.order_key(api) == orders.order_key(from_csv)
    assert api["total"] == "3750.0"


def test_api_items_that_are_not_filled_trades():
    assert orders.api_row(_item(5, fill=False), USER) is None
    assert orders.api_row(_item(5, kind="SPIN_OFF"), USER) is None
    assert orders.api_row({}, USER) is None
    assert orders.api_row(_item(5, quantity=-1.5, side="SELL"), USER)["side"] == "sell"
    assert orders.api_row(_item(5, quantity=-1.5, side="SELL"), USER)["quantity"] == "1.5"
    assert orders.api_row(_item(5, kind="STOCK_SPLIT"), USER)["side"] == "split_in"


class _Table:
    def __init__(self, db, name):
        self.db, self.name, self.rows, self.changes, self.source = db, name, None, None, None

    def select(self, *_a):
        return self

    def eq(self, column, value):
        if column == "source":
            self.source = value
        return self

    def order(self, *_a):
        return self

    def range(self, start, end):
        self.slice = slice(start, end + 1)
        return self

    def upsert(self, rows, **_kw):
        self.rows = rows
        return self

    def update(self, changes):
        self.changes = changes
        return self

    def execute(self):
        if self.rows is not None:
            self.db.stored += self.rows
            return type("R", (), {"data": self.rows})()
        if self.changes is not None:
            self.db.connection.update(self.changes)
            return type("R", (), {"data": []})()
        return type("R", (), {"data": [r for r in self.db.stored if r["source"] == self.source][self.slice]})()


class _Db:
    def __init__(self, stored=(), **connection):
        self.stored = list(stored)
        self.connection = {"id_pk": "c1", "user_id_fk": USER, "orders_cursor": None,
                           "orders_backfilled_at": None, "orders_error": None, **connection}

    def table(self, name):
        return _Table(self, name)


def _serve(monkeypatch, pages):
    calls = []

    def get_page(_key, _secret, path=None):
        calls.append(path)
        page = pages[path]
        if isinstance(page, Exception):
            raise page
        return page

    monkeypatch.setattr(orders.t212, "get_orders_page", get_page)
    return calls


def _sync(db, **kwargs):
    orders.sync_orders(db, dict(db.connection), "k", "s", **kwargs)


def test_first_read_goes_to_the_end(monkeypatch):
    calls = _serve(monkeypatch, {None: ([_item(9)], "p2"), "p2": ([_item(8)], None)})
    db = _Db()
    _sync(db)
    assert calls == [None, "p2"]
    assert len(db.stored) == 2
    assert db.connection["orders_backfilled_at"]
    assert db.connection["orders_cursor"] is None


def test_long_history_continues_in_the_next_sync(monkeypatch):
    calls = _serve(monkeypatch, {
        None: ([_item(9)], "p2"), "p2": ([_item(8)], "p3"), "p3": ([_item(7)], None),
    })
    db = _Db()
    _sync(db, max_pages=2)
    assert db.connection["orders_cursor"] == "p3"
    assert not db.connection["orders_backfilled_at"]
    calls.clear()
    _sync(db, max_pages=2)
    assert calls == [None, "p3"]
    assert len(db.stored) == 3
    assert db.connection["orders_backfilled_at"]


def test_later_syncs_stop_at_the_first_known_order(monkeypatch):
    calls = _serve(monkeypatch, {None: ([_item(9), _item(8)], "p2")})
    db = _Db([orders.api_row(_item(8), USER)], orders_backfilled_at="2026-01-09T00:00:00Z")
    _sync(db)
    assert calls == [None]
    assert len(db.stored) == 2


def test_rate_limit_between_new_pages_leaves_no_gap(monkeypatch):
    pages = {None: ([_item(20)], "p2"), "p2": T212RateLimitError("429"), "p3": ([_item(8)], None)}
    calls = _serve(monkeypatch, pages)
    db = _Db([orders.api_row(_item(8), USER)], orders_backfilled_at="2026-01-09T00:00:00Z")
    _sync(db)
    assert db.connection["orders_cursor"] == "p2"
    pages["p2"] = ([_item(15)], "p3")
    calls.clear()
    _sync(db)
    assert calls == [None, "p2", "p3"]
    assert {r["t212_reference"] for r in db.stored} == {"120", "115", "108"}
    assert db.connection["orders_cursor"] is None


def test_orders_known_only_from_a_file_do_not_stop_the_reading(monkeypatch):
    calls = _serve(monkeypatch, {None: ([_item(9)], "p2"), "p2": ([_item(8)], None)})
    db = _Db([{**orders.api_row(_item(9), USER), "source": "csv"}])
    _sync(db)
    assert calls == [None, "p2"]


def test_missing_permission_is_remembered_and_cleared(monkeypatch):
    pages = {None: T212PermissionError("403")}
    _serve(monkeypatch, pages)
    db = _Db()
    _sync(db)
    assert db.connection["orders_error"] == "no_permission"
    pages[None] = ([], None)
    _sync(db)
    assert db.connection["orders_error"] is None
    assert db.connection["orders_backfilled_at"]


def test_a_failure_never_raises(monkeypatch):
    _serve(monkeypatch, {None: T212ApiError("500")})
    db = _Db()
    _sync(db)
    assert db.stored == []
    assert db.connection["orders_error"] is None
