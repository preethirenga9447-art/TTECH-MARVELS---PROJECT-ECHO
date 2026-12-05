"""In-memory fake Supabase client simulating PostgREST queries and table constraints for unit tests."""

from __future__ import annotations

import copy
import datetime as dt
import uuid
from types import SimpleNamespace
from typing import Any


class _NegatedFilter:
    def __init__(self, builder: "_FakeQueryBuilder") -> None:
        self._builder = builder

    def is_(self, column: str, value: Any) -> "_FakeQueryBuilder":
        if value == "null":
            self._builder._filters.append(lambda row: row.get(column) is not None)
        else:
            self._builder._filters.append(lambda row: row.get(column) != value)
        return self._builder


class _FakeQueryBuilder:
    def __init__(self, db: "FakeSupabaseClient", table_name: str) -> None:
        self._db = db
        self._table = table_name
        self._op = "select"
        self._payload: Any = None
        self._filters: list[Any] = []
        self._order_col: str | None = None
        self._order_desc = False
        self._limit: int | None = None
        self.not_ = _NegatedFilter(self)

    def select(self, _columns: str = "*") -> "_FakeQueryBuilder":
        self._op = "select"
        return self

    def insert(self, payload: dict[str, Any] | list[dict[str, Any]]) -> "_FakeQueryBuilder":
        self._op = "insert"
        self._payload = payload
        return self

    def delete(self) -> "_FakeQueryBuilder":
        self._op = "delete"
        return self

    def eq(self, column: str, value: Any) -> "_FakeQueryBuilder":
        self._filters.append(lambda row: row.get(column) == value)
        return self

    def order(self, column: str, desc: bool = False) -> "_FakeQueryBuilder":
        self._order_col = column
        self._order_desc = desc
        return self

    def limit(self, count: int) -> "_FakeQueryBuilder":
        self._limit = count
        return self

    def execute(self) -> SimpleNamespace:
        return self._db._execute(self)


class FakeSupabaseClient:
    """In-memory Supabase client supporting projects, documents, chunks, decisions, and conflicts."""

    def __init__(self) -> None:
        self.tables: dict[str, list[dict[str, Any]]] = {
            "projects": [],
            "documents": [],
            "knowledge_chunks": [],
            "decisions": [],
            "conflicts": [],
        }
        self.failures: dict[tuple[str, str], Exception] = {}
        self._seq = 0

    def reset(self) -> None:
        for rows in self.tables.values():
            rows.clear()
        self.failures.clear()
        self._seq = 0

    def table(self, name: str) -> _FakeQueryBuilder:
        if name not in self.tables:
            raise ValueError(f"Unknown table: {name}")
        return _FakeQueryBuilder(self, name)

    def _next_timestamp(self) -> str:
        self._seq += 1
        base = dt.datetime(2026, 1, 1, tzinfo=dt.timezone.utc)
        return (base + dt.timedelta(seconds=self._seq)).isoformat()

    def _execute(self, q: _FakeQueryBuilder) -> SimpleNamespace:
        exc = self.failures.get((q._table, q._op)) or self.failures.get((q._table, "*"))
        if exc is not None:
            raise exc

        rows = self.tables[q._table]

        if q._op == "select":
            matched = [copy.deepcopy(r) for r in rows if all(f(r) for f in q._filters)]
            if q._order_col is not None:
                matched.sort(key=lambda r: r.get(q._order_col) or "", reverse=q._order_desc)
            if q._limit is not None:
                matched = matched[: q._limit]
            return SimpleNamespace(data=matched)

        if q._op == "insert":
            items = q._payload if isinstance(q._payload, list) else [q._payload]
            inserted: list[dict[str, Any]] = []
            for raw in items:
                row = copy.deepcopy(raw)
                row.setdefault("id", str(uuid.uuid4()))
                row.setdefault("created_at", self._next_timestamp())
                self._validate_insert(q._table, row)
                rows.append(row)
                inserted.append(copy.deepcopy(row))
            return SimpleNamespace(data=inserted)

        if q._op == "delete":
            kept = []
            deleted = []
            for row in rows:
                if all(f(row) for f in q._filters):
                    deleted.append(copy.deepcopy(row))
                else:
                    kept.append(row)
            self.tables[q._table] = kept
            return SimpleNamespace(data=deleted)

        raise ValueError(f"Unsupported operation: {q._op}")

    def _validate_insert(self, table: str, row: dict[str, Any]) -> None:
        existing = self.tables[table]
        if table == "projects":
            if any(r.get("name") == row.get("name") for r in existing):
                raise RuntimeError("duplicate key value violates unique constraint projects_name_key")
        elif table == "documents":
            if any(r.get("doc_id") == row.get("doc_id") for r in existing):
                raise RuntimeError("duplicate key value violates unique constraint documents_doc_id_key")
        elif table == "knowledge_chunks":
            if any(
                r.get("document_id") == row.get("document_id")
                and r.get("chunk_index") == row.get("chunk_index")
                for r in existing
            ):
                raise RuntimeError("duplicate key value violates unique constraint knowledge_chunks_doc_chunk_idx")
