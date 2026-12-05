"""Reusable Supabase PostgreSQL client and persistence repository for Project Echo."""

from __future__ import annotations

import datetime as dt
import os
from typing import Any, Callable

from supabase import Client, create_client

_CLIENT_CACHE: dict[tuple[str, str], Any] = {}


class SupabaseConfigError(Exception):
    """Raised when SUPABASE_URL or SUPABASE_SECRET_KEY is missing or invalid."""


class SupabaseQueryError(Exception):
    """Raised when a Supabase database operation fails."""


def redact_secrets(message: str, *secrets: str) -> str:
    """Scrub secret credentials from error messages before returning or logging."""
    safe = str(message or "")
    for secret in secrets:
        clean = str(secret or "").strip()
        if clean and clean in safe:
            safe = safe.replace(clean, "[REDACTED]")
    return safe


def _is_placeholder(value: str) -> bool:
    lowered = value.lower()
    return (
        "your-project-ref" in lowered
        or "your_secret_key" in lowered
        or "your_supabase" in lowered
    )


def get_supabase_config() -> tuple[str, str]:
    """Read and validate SUPABASE_URL and SUPABASE_SECRET_KEY from environment."""
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    key = os.getenv("SUPABASE_SECRET_KEY", "").strip()

    if not url or not key or _is_placeholder(url) or _is_placeholder(key):
        raise SupabaseConfigError(
            "SUPABASE_URL and SUPABASE_SECRET_KEY must be configured in backend/.env."
        )
    if not url.startswith(("https://", "http://")):
        raise SupabaseConfigError("SUPABASE_URL must be a valid http(s) URL.")
    return url, key


def create_supabase_client(url: str, key: str) -> Client:
    """Create an official Supabase Python client."""
    return create_client(url, key)


def get_supabase_client() -> Client:
    """Return a cached Supabase client for the configured environment credentials."""
    url, key = get_supabase_config()
    cache_key = (url, key)
    client = _CLIENT_CACHE.get(cache_key)
    if client is None:
        client = create_supabase_client(url, key)
        _CLIENT_CACHE.clear()
        _CLIENT_CACHE[cache_key] = client
    return client


def _normalize_iso_date(value: str | None, fallback: str | None = None) -> str | None:
    """Return a YYYY-MM-DD date string or None if neither value nor fallback is valid."""
    for candidate in (value, fallback):
        clean = str(candidate or "").strip()
        if not clean:
            continue
        try:
            return dt.date.fromisoformat(clean[:10]).isoformat()
        except ValueError:
            continue
    return None


class SupabaseStore:
    """Persistence layer mapping Project Echo domain models to Supabase tables."""

    def __init__(self, client: Any, secrets_to_redact: tuple[str, ...] = ()) -> None:
        self.client = client
        self._secrets = tuple(s for s in secrets_to_redact if s)

    def _run(self, operation: str, fn: Callable[[], Any]) -> Any:
        try:
            return fn()
        except SupabaseConfigError:
            raise
        except Exception as exc:
            safe_msg = redact_secrets(str(exc), *self._secrets)
            raise SupabaseQueryError(f"Supabase {operation} failed: {safe_msg}") from exc

    def check_connection(self) -> dict[str, str]:
        """Verify live database connectivity with a lightweight read query."""
        self._run(
            "health check",
            lambda: self.client.table("projects").select("id").limit(1).execute(),
        )
        return {"status": "ok", "database": "connected"}

    def get_or_create_project(self, name: str) -> str:
        """Resolve a project name to its UUID primary key, inserting if needed."""
        clean_name = name.strip()

        def _lookup() -> list[dict[str, Any]]:
            res = (
                self.client.table("projects")
                .select("id, name")
                .eq("name", clean_name)
                .limit(1)
                .execute()
            )
            return list(res.data or [])

        existing = self._run("project lookup", _lookup)
        if existing:
            return str(existing[0]["id"])

        try:
            inserted = self.client.table("projects").insert({"name": clean_name}).execute()
            rows = list(inserted.data or [])
            if rows:
                return str(rows[0]["id"])
        except Exception as exc:
            # Handle race condition when concurrent uploads create the same project name.
            existing = self._run("project lookup retry", _lookup)
            if existing:
                return str(existing[0]["id"])
            safe_msg = redact_secrets(str(exc), *self._secrets)
            raise SupabaseQueryError(f"Supabase project insert failed: {safe_msg}") from exc

        raise SupabaseQueryError("Supabase project insert returned no row.")

    def save_document(
        self,
        *,
        doc_id: str,
        title: str,
        project: str,
        author: str,
        date: str,
        extracted_text: str,
        chunks: list[str],
    ) -> dict[str, Any]:
        """Persist a document, its project relation, and its ordered knowledge chunks."""
        project_id = self.get_or_create_project(project)

        doc_payload = {
            "doc_id": doc_id,
            "title": title,
            "project_id": project_id,
            "author": author,
            "document_date": date,
            "extracted_text": extracted_text,
        }
        doc_res = self._run(
            "document insert",
            lambda: self.client.table("documents").insert(doc_payload).execute(),
        )
        doc_rows = list(doc_res.data or [])
        if not doc_rows:
            raise SupabaseQueryError("Supabase document insert returned no row.")

        doc_uuid = str(doc_rows[0]["id"])
        chunk_rows = [
            {
                "document_id": doc_uuid,
                "chunk_index": idx,
                "content": chunk_text,
            }
            for idx, chunk_text in enumerate(chunks)
        ]

        if chunk_rows:
            try:
                self.client.table("knowledge_chunks").insert(chunk_rows).execute()
            except Exception as exc:
                try:
                    self.client.table("documents").delete().eq("id", doc_uuid).execute()
                except Exception:
                    pass
                safe_msg = redact_secrets(str(exc), *self._secrets)
                raise SupabaseQueryError(
                    f"Supabase knowledge_chunks insert failed: {safe_msg}"
                ) from exc

        # Invalidate previously extracted decisions and conflicts when the corpus changes.
        self.clear_decisions()
        self.clear_conflicts()

        return {
            "id": doc_uuid,
            "doc_id": doc_id,
            "title": title,
            "project": project,
            "author": author,
            "date": date,
            "text": extracted_text,
            "chunks": list(chunks),
        }

    def _fetch_projects_map(self) -> dict[str, str]:
        res = self._run(
            "projects select",
            lambda: self.client.table("projects").select("id, name").execute(),
        )
        return {
            str(row["id"]): str(row.get("name") or "")
            for row in (res.data or [])
            if row.get("id")
        }

    def list_documents(self) -> list[dict[str, str]]:
        """Return lightweight document metadata ordered by creation time."""
        projects_by_id = self._fetch_projects_map()
        res = self._run(
            "documents select",
            lambda: (
                self.client.table("documents")
                .select("id, doc_id, title, project_id, author, document_date, created_at")
                .order("created_at", desc=False)
                .execute()
            ),
        )
        items: list[dict[str, str]] = []
        for row in res.data or []:
            project_id = str(row.get("project_id") or "")
            items.append(
                {
                    "doc_id": str(row.get("doc_id") or row.get("id") or ""),
                    "title": str(row.get("title") or "Untitled Document"),
                    "project": projects_by_id.get(project_id, ""),
                    "author": str(row.get("author") or ""),
                    "date": str(row.get("document_date") or ""),
                }
            )
        return items

    def load_documents_corpus(self) -> list[dict[str, Any]]:
        """Load full documents, extracted text, and ordered knowledge chunks."""
        projects_by_id = self._fetch_projects_map()
        docs_res = self._run(
            "documents corpus select",
            lambda: (
                self.client.table("documents")
                .select(
                    "id, doc_id, title, project_id, author, document_date, extracted_text, created_at"
                )
                .order("created_at", desc=False)
                .execute()
            ),
        )
        doc_rows = list(docs_res.data or [])
        if not doc_rows:
            return []

        chunks_res = self._run(
            "knowledge_chunks select",
            lambda: (
                self.client.table("knowledge_chunks")
                .select("document_id, chunk_index, content")
                .order("chunk_index", desc=False)
                .execute()
            ),
        )

        chunks_by_doc_uuid: dict[str, list[str]] = {}
        for chunk_row in chunks_res.data or []:
            doc_uuid = str(chunk_row.get("document_id") or "")
            content = str(chunk_row.get("content") or "")
            if doc_uuid and content:
                chunks_by_doc_uuid.setdefault(doc_uuid, []).append(content)

        corpus: list[dict[str, Any]] = []
        for row in doc_rows:
            doc_uuid = str(row.get("id") or "")
            project_id = str(row.get("project_id") or "")
            corpus.append(
                {
                    "id": doc_uuid,
                    "doc_id": str(row.get("doc_id") or doc_uuid),
                    "title": str(row.get("title") or "Untitled Document"),
                    "project": projects_by_id.get(project_id, ""),
                    "author": str(row.get("author") or ""),
                    "date": str(row.get("document_date") or ""),
                    "text": str(row.get("extracted_text") or ""),
                    "chunks": chunks_by_doc_uuid.get(doc_uuid, []),
                }
            )
        return corpus

    def clear_decisions(self) -> None:
        """Delete persisted decisions when the document corpus changes."""
        self._run(
            "decisions clear",
            lambda: self.client.table("decisions").delete().not_.is_("id", "null").execute(),
        )

    def load_decisions(
        self,
        documents_corpus: list[dict[str, Any]],
        project: str = "",
    ) -> list[dict[str, str]] | None:
        """Load persisted decisions mapped to API shape, or None if none are persisted."""
        res = self._run(
            "decisions select",
            lambda: (
                self.client.table("decisions")
                .select("document_id, decision, reason, decision_date, status, created_at")
                .execute()
            ),
        )
        rows = list(res.data or [])
        if not rows:
            return None

        docs_by_uuid = {str(d["id"]): d for d in documents_corpus if d.get("id")}
        clean_project = project.strip().lower()

        items: list[dict[str, str]] = []
        for row in rows:
            doc = docs_by_uuid.get(str(row.get("document_id") or ""))
            if doc is None:
                continue
            doc_project = str(doc.get("project") or "").strip()
            if clean_project and doc_project.lower() != clean_project:
                continue
            items.append(
                {
                    "date": str(row.get("decision_date") or doc.get("date") or "—"),
                    "decision": str(row.get("decision") or ""),
                    "reason": str(row.get("reason") or ""),
                    "source": str(doc.get("title") or "Untitled Document"),
                    "status": str(row.get("status") or "active"),
                }
            )

        items.sort(key=lambda d: d.get("date", ""), reverse=True)
        return items

    def replace_decisions(
        self,
        entries: list[dict[str, Any]],
        documents_corpus: list[dict[str, Any]],
    ) -> None:
        """Persist extracted decisions mapped from doc_xxxxx IDs to document UUIDs."""
        self.clear_decisions()
        if not entries:
            return

        docs_by_doc_id = {str(d["doc_id"]): d for d in documents_corpus if d.get("doc_id")}
        rows: list[dict[str, Any]] = []
        for entry in entries:
            doc_id = str(entry.get("_doc_id") or "").strip()
            doc = docs_by_doc_id.get(doc_id)
            if doc is None or not doc.get("id"):
                continue
            decision_date = _normalize_iso_date(entry.get("date"), doc.get("date"))
            row: dict[str, Any] = {
                "document_id": str(doc["id"]),
                "decision": str(entry.get("decision") or ""),
                "reason": str(entry.get("reason") or ""),
                "status": str(entry.get("status") or "active"),
            }
            if decision_date is not None:
                row["decision_date"] = decision_date
            rows.append(row)

        if rows:
            self._run(
                "decisions insert",
                lambda: self.client.table("decisions").insert(rows).execute(),
            )

    def clear_conflicts(self) -> None:
        """Delete persisted conflicts when the document corpus changes."""
        self._run(
            "conflicts clear",
            lambda: self.client.table("conflicts").delete().not_.is_("id", "null").execute(),
        )

    def load_conflicts(
        self, documents_corpus: list[dict[str, Any]]
    ) -> list[dict[str, Any]] | None:
        """Load persisted conflicts mapped to API shape, or None if none are persisted."""
        res = self._run(
            "conflicts select",
            lambda: (
                self.client.table("conflicts")
                .select(
                    "topic, old_document_id, new_document_id, old_value, new_value, "
                    "explanation, old_snippet, new_snippet, created_at"
                )
                .order("created_at", desc=False)
                .execute()
            ),
        )
        rows = list(res.data or [])
        if not rows:
            return None

        docs_by_uuid = {str(d["id"]): d for d in documents_corpus if d.get("id")}
        items: list[dict[str, Any]] = []
        for row in rows:
            old_doc = docs_by_uuid.get(str(row.get("old_document_id") or ""))
            new_doc = docs_by_uuid.get(str(row.get("new_document_id") or ""))
            if old_doc is None or new_doc is None:
                continue
            items.append(
                {
                    "topic": str(row.get("topic") or ""),
                    "old": str(row.get("old_value") or ""),
                    "new": str(row.get("new_value") or ""),
                    "explanation": str(row.get("explanation") or ""),
                    "old_source": {
                        "doc_id": str(old_doc["doc_id"]),
                        "title": str(old_doc.get("title") or "Untitled Document"),
                        "snippet": str(row.get("old_snippet") or ""),
                    },
                    "new_source": {
                        "doc_id": str(new_doc["doc_id"]),
                        "title": str(new_doc.get("title") or "Untitled Document"),
                        "snippet": str(row.get("new_snippet") or ""),
                    },
                }
            )
        return items

    def replace_conflicts(
        self,
        items: list[dict[str, Any]],
        documents_corpus: list[dict[str, Any]],
    ) -> None:
        """Persist detected conflicts mapped from doc_xxxxx IDs to document UUIDs."""
        self.clear_conflicts()
        if not items:
            return

        docs_by_doc_id = {str(d["doc_id"]): d for d in documents_corpus if d.get("doc_id")}
        rows: list[dict[str, Any]] = []
        for item in items:
            old_source = item.get("old_source") or {}
            new_source = item.get("new_source") or {}
            old_doc = docs_by_doc_id.get(str(old_source.get("doc_id") or ""))
            new_doc = docs_by_doc_id.get(str(new_source.get("doc_id") or ""))
            if old_doc is None or new_doc is None:
                continue
            rows.append(
                {
                    "topic": str(item.get("topic") or ""),
                    "old_document_id": str(old_doc["id"]),
                    "new_document_id": str(new_doc["id"]),
                    "old_value": str(item.get("old") or ""),
                    "new_value": str(item.get("new") or ""),
                    "explanation": str(item.get("explanation") or ""),
                    "old_snippet": str(old_source.get("snippet") or ""),
                    "new_snippet": str(new_source.get("snippet") or ""),
                }
            )

        if rows:
            self._run(
                "conflicts insert",
                lambda: self.client.table("conflicts").insert(rows).execute(),
            )
