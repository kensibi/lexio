"""Shared in-memory stand-in for the supabase-py service client.

Applies eq / is_ / in_ / gte filters, column projection, ordering and limit, records
inserts/upserts, and serves ``rpc`` calls from a canned result or exception. Good
enough to prove tenant filters really filter, which a MagicMock chain cannot.
"""
from __future__ import annotations

from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any


class FakeApiError(Exception):
    """Looks like postgrest's APIError: .code / .message / .details."""

    def __init__(self, code: str, message: str, details: str | None = None):
        super().__init__(message)
        self.code, self.message, self.details = code, message, details


class FakeDb:
    def __init__(self, tables: dict[str, list[dict]] | None = None):
        self.tables: dict[str, list[dict]] = {k: list(v) for k, v in (tables or {}).items()}
        self.inserts: list[tuple[str, dict]] = []
        self.updates: list[tuple[str, dict]] = []
        self.upserts: list[tuple[str, dict, dict]] = []
        self.rpc_calls: list[tuple[str, dict]] = []
        self.rpc_result: Any = None
        self.rpc_error: Exception | None = None
        self._reset()

    # -- query builder -------------------------------------------------------
    def _reset(self):
        self.table = None
        self.filters: list[tuple] = []
        self.cols: list[str] | None = None
        self.order_by: tuple[str, bool] | None = None
        self.limit_n: int | None = None
        self.pending: tuple | None = None
        self.single = False

    def schema(self, _name):
        return self

    def from_(self, table):
        self._reset()
        self.table = table
        return self

    def select(self, cols="*", **_):
        self.cols = None if cols == "*" else [c.strip() for c in cols.split(",")]
        return self

    def eq(self, key, value):
        self.filters.append(("eq", key, value))
        return self

    def is_(self, key, value):
        self.filters.append(("is", key, value))
        return self

    def in_(self, key, values):
        self.filters.append(("in", key, list(values)))
        return self

    def gte(self, key, value):
        self.filters.append(("gte", key, value))
        return self

    def order(self, key, desc=False):
        self.order_by = (key, desc)
        return self

    def limit(self, n):
        self.limit_n = n
        return self

    def maybe_single(self):
        self.single = True
        return self

    def insert(self, record):
        self.inserts.append((self.table, record))
        self.tables.setdefault(self.table, []).append({"created_at": datetime.now(timezone.utc).isoformat(), **record})
        self.pending = ("insert", record)
        return self

    def update(self, values):
        self.updates.append((self.table, values))
        self.pending = ("update", values)
        return self

    def upsert(self, record, **kwargs):
        """Honours on_conflict + ignore_duplicates: an existing row with the same
        conflict columns wins; new rows get a created_at like the real default."""
        self.upserts.append((self.table, record, kwargs))
        conflict_cols = [c.strip() for c in (kwargs.get("on_conflict") or "").split(",") if c.strip()]
        rows = self.tables.setdefault(self.table, [])
        exists = conflict_cols and any(all(r.get(c) == record.get(c) for c in conflict_cols) for r in rows)
        if not exists:
            rows.append({"created_at": datetime.now(timezone.utc).isoformat(), **record})
        self.pending = ("upsert", record)
        return self

    # -- rpc -----------------------------------------------------------------
    def rpc(self, name, params):
        self.rpc_calls.append((name, params))
        return SimpleNamespace(execute=self._execute_rpc)

    def _execute_rpc(self):
        if self.rpc_error is not None:
            raise self.rpc_error
        return SimpleNamespace(data=self.rpc_result)

    # -- execution -----------------------------------------------------------
    def _matches(self, row):
        for kind, key, value in self.filters:
            have = row.get(key)
            if kind == "eq" and have != value:
                return False
            if kind == "is" and value == "null" and have is not None:
                return False
            if kind == "in" and have not in value:
                return False
            if kind == "gte" and (have is None or have < value):
                return False
        return True

    def execute(self):
        if self.pending is not None:
            kind, record = self.pending
            self.pending = None
            if kind == "update":
                for row in self.tables.get(self.table, []):
                    if self._matches(row):
                        row.update(record)
            return SimpleNamespace(data=[record])
        rows = [dict(r) for r in self.tables.get(self.table, []) if self._matches(r)]
        if self.order_by:
            key, desc = self.order_by
            rows.sort(key=lambda r: (r.get(key) is None, r.get(key)), reverse=desc)
        if self.limit_n is not None:
            rows = rows[: self.limit_n]
        if self.cols:
            rows = [{c: r.get(c) for c in self.cols} for r in rows]
        if self.single:  # maybe_single(): one row or None, like postgrest
            return SimpleNamespace(data=rows[0] if rows else None, count=len(rows))
        return SimpleNamespace(data=rows, count=len(rows))
