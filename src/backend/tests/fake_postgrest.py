"""
A tiny in-memory stand-in for the supabase-py / PostgREST query builder, enough for the
market-data and metrics tests: select, eq, gte, order, limit, range, upsert, execute.
A table listed in `missing` raises on any access, like PostgREST does for a table that a
not-yet-pushed migration would create.
"""

def _key(column: str):
    return lambda row: row[column]


class _Query:
    def __init__(self, db, table):
        self.db, self.table_name = db, table
        self.filters: list = []
        self._order: list[tuple] = []
        self._limit: int | None = None
        self._range: tuple | None = None
        self._upsert: tuple | None = None

    def select(self, _cols):
        if self.table_name in self.db.missing:
            raise RuntimeError(f"relation public.{self.table_name} does not exist")
        return self

    def eq(self, column, value):
        self.filters.append(lambda r: r[column] == value)
        return self

    def gte(self, column, value):
        self.filters.append(lambda r: str(r[column]) >= value)
        return self

    def order(self, column, desc=False):
        self._order.append((column, desc))
        return self

    def limit(self, n):
        self._limit = n
        return self

    def range(self, start, end):
        self._range = (start, end)
        return self

    def upsert(self, rows, on_conflict):
        self._upsert = (rows, on_conflict.split(","))
        return self

    def execute(self):
        table = self.db.tables.setdefault(self.table_name, [])
        if self._upsert:
            rows, keys = self._upsert
            if self.db.fail_upserts:
                raise RuntimeError("db down")
            for row in rows:
                key = tuple(row[k] for k in keys)
                table[:] = [r for r in table if tuple(r[k] for k in keys) != key]
                table.append(dict(row))
            return type("R", (), {"data": rows})()
        rows = [r for r in table if all(f(r) for f in self.filters)]
        for column, desc in reversed(self._order):  # stable sorts: first order() is the primary key
            rows.sort(key=_key(column), reverse=desc)
        if self._range:
            rows = rows[self._range[0]:self._range[1] + 1]
        if self._limit is not None:
            rows = rows[: self._limit]
        return type("R", (), {"data": rows})()


class FakeDb:
    def __init__(self):
        self.tables: dict[str, list[dict]] = {}
        self.fail_upserts = False
        self.missing: set[str] = set()

    def table(self, name):
        return _Query(self, name)
