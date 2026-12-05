"""Mocked Supabase persistence, ID mapping, health-check, and restart tests."""

from __future__ import annotations

import json
import os
import sys
import uuid
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi.testclient import TestClient  # noqa: E402
from fake_supabase import FakeSupabaseClient  # noqa: E402
import main  # noqa: E402
from supabase_client import SupabaseConfigError, get_supabase_config  # noqa: E402


class FakeJsonModels:
    def __init__(self, responses: list[dict | str]):
        self._responses = list(responses)
        self.calls: list[dict] = []

    def generate_content(self, *, model: str, contents: str, config=None):
        self.calls.append({"model": model, "contents": contents, "config": config})
        payload = self._responses.pop(0) if self._responses else {}
        text = payload if isinstance(payload, str) else json.dumps(payload)
        return SimpleNamespace(text=text)


class FakeGenAIClient:
    def __init__(self, models: FakeJsonModels):
        self.models = models


class EchoSupabaseTests(unittest.TestCase):
    def setUp(self):
        self.fake_db = FakeSupabaseClient()
        main.timeline_cache.clear()
        main.conflicts_cache.clear()
        main.app.state.supabase_client_factory = lambda: self.fake_db
        main.app.state.genai_client_factory = main.create_genai_client
        self.client = TestClient(main.app)

    def tearDown(self):
        self.fake_db.reset()
        main.timeline_cache.clear()
        main.conflicts_cache.clear()
        main.app.state.supabase_client_factory = None
        main.app.state.genai_client_factory = main.create_genai_client

    def test_health_and_health_db_success(self):
        h = self.client.get("/health")
        self.assertEqual(h.status_code, 200)
        self.assertEqual(h.json(), {"status": "ok"})

        db_h = self.client.get("/health/db")
        self.assertEqual(db_h.status_code, 200)
        self.assertEqual(db_h.json(), {"status": "ok", "database": "connected"})

    def test_health_db_failure_redacts_secret(self):
        secret = "sb_secret_TestShouldNeverAppearInLogsOrJson"
        self.fake_db.failures[("projects", "select")] = RuntimeError(
            f"Connection failed using {secret}"
        )
        with patch.dict(os.environ, {"SUPABASE_SECRET_KEY": secret}, clear=False):
            res = self.client.get("/health/db")
        self.assertEqual(res.status_code, 503)
        body = res.json()
        self.assertEqual(body["status"], "error")
        self.assertEqual(body["database"], "disconnected")
        self.assertNotIn(secret, body["error"])
        self.assertIn("[REDACTED]", body["error"])

    def test_missing_supabase_config_returns_503(self):
        main.app.state.supabase_client_factory = None
        with patch.dict(
            os.environ,
            {"SUPABASE_URL": "", "SUPABASE_SECRET_KEY": ""},
            clear=False,
        ):
            with self.assertRaises(SupabaseConfigError):
                get_supabase_config()
            res = self.client.get("/documents")
            db_res = self.client.get("/health/db")
        self.assertEqual(res.status_code, 503)
        self.assertIn("error", res.json())
        self.assertEqual(db_res.status_code, 503)
        self.assertEqual(db_res.json()["database"], "disconnected")

    def test_upload_deduplicates_project_maps_uuids_and_persists_chunks(self):
        long_text = ("Paragraph about Redis caching and singleflight.\n\n" * 25).strip()
        u1 = self.client.post(
            "/upload",
            files={"file": ("doc1.txt", long_text.encode("utf-8"), "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2026-01-15"},
        )
        u2 = self.client.post(
            "/upload",
            files={"file": ("doc2.txt", b"Atlas adopted Cloudflare R2.", "text/plain")},
            data={"project": "Project Atlas", "author": "Arjun", "date": "2026-02-10"},
        )
        self.assertEqual(u1.status_code, 200)
        self.assertEqual(u2.status_code, 200)
        doc1_id = u1.json()["doc_id"]
        doc2_id = u2.json()["doc_id"]
        self.assertTrue(doc1_id.startswith("doc_"))
        self.assertTrue(doc2_id.startswith("doc_"))
        self.assertGreater(u1.json()["chunks"], 1)

        # Single deduplicated project row with UUID PK
        self.assertEqual(len(self.fake_db.tables["projects"]), 1)
        project_row = self.fake_db.tables["projects"][0]
        uuid.UUID(project_row["id"])
        self.assertEqual(project_row["name"], "Project Atlas")

        # Documents table has UUID PKs + doc_xxxxx external IDs
        self.assertEqual(len(self.fake_db.tables["documents"]), 2)
        for row in self.fake_db.tables["documents"]:
            uuid.UUID(row["id"])
            self.assertEqual(row["project_id"], project_row["id"])
            self.assertTrue(row["doc_id"].startswith("doc_"))

        # Chunks reference UUID PKs and preserve sequential chunk_index
        doc1_uuid = self.fake_db.tables["documents"][0]["id"]
        doc1_chunks = [
            c
            for c in self.fake_db.tables["knowledge_chunks"]
            if c["document_id"] == doc1_uuid
        ]
        self.assertEqual(len(doc1_chunks), u1.json()["chunks"])
        self.assertEqual([c["chunk_index"] for c in doc1_chunks], list(range(len(doc1_chunks))))

    def test_upload_rolls_back_document_if_chunk_insert_fails(self):
        self.fake_db.failures[("knowledge_chunks", "insert")] = RuntimeError("Chunk write failed")
        res = self.client.post(
            "/upload",
            files={"file": ("broken.txt", b"Some content for chunking.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2026-03-01"},
        )
        self.assertEqual(res.status_code, 502)
        self.assertIn("error", res.json())
        self.assertEqual(self.fake_db.tables["documents"], [])

    def test_upload_rejects_invalid_date_format(self):
        res = self.client.post(
            "/upload",
            files={"file": ("note.txt", b"Valid text.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "not-a-date"},
        )
        self.assertEqual(res.status_code, 400)
        self.assertIn("YYYY-MM-DD", res.json()["error"])

    def test_documents_knowledge_decisions_and_conflicts_survive_restart(self):
        u1 = self.client.post(
            "/upload",
            files={
                "file": (
                    "legacy_gateway.txt",
                    b"Partner endpoints use 180-day static HMAC API keys for onboarding.",
                    "text/plain",
                )
            },
            data={"project": "Project Alpha", "author": "Marcus", "date": "2024-08-12"},
        )
        u2 = self.client.post(
            "/upload",
            files={
                "file": (
                    "phoenix_auth.txt",
                    b"All partner APIs mandate OAuth 2.1 short-lived JWTs and mTLS; static HMAC API keys are deprecated.",
                    "text/plain",
                )
            },
            data={"project": "Project Phoenix", "author": "Elena", "date": "2026-02-19"},
        )
        old_doc_id = u1.json()["doc_id"]
        new_doc_id = u2.json()["doc_id"]

        # First /timeline and /conflicts populate Supabase decisions & conflicts via Gemini
        fake_models = FakeJsonModels(
            responses=[
                {
                    "decisions": [
                        {
                            "doc_id": old_doc_id,
                            "date": "2024-08-12",
                            "decision": "Issue 180-day static HMAC API keys",
                            "reason": "Initial partner onboarding",
                            "status": "superseded",
                        },
                        {
                            "doc_id": new_doc_id,
                            "date": "2026-02-19",
                            "decision": "Mandate OAuth 2.1 with mTLS",
                            "reason": "Deprecate static keys",
                            "status": "active",
                        },
                    ]
                },
                {
                    "conflicts": [
                        {
                            "topic": "Partner Authentication",
                            "old": "180-day static HMAC API keys",
                            "new": "OAuth 2.1 short-lived JWTs with mTLS",
                            "explanation": "Phoenix deprecates static HMAC keys.",
                            "old_doc_id": old_doc_id,
                            "old_snippet": "180-day static HMAC API keys",
                            "new_doc_id": new_doc_id,
                            "new_snippet": "OAuth 2.1 short-lived JWTs and mTLS",
                        }
                    ]
                },
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(fake_models)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-gemini-key"}, clear=False):
            tl_res = self.client.get("/timeline?project=")
            cf_res = self.client.get("/conflicts")

        self.assertEqual(tl_res.status_code, 200)
        self.assertEqual(cf_res.status_code, 200)
        self.assertEqual(len(fake_models.calls), 2)
        self.assertEqual(len(self.fake_db.tables["decisions"]), 2)
        self.assertEqual(len(self.fake_db.tables["conflicts"]), 1)

        # Simulate full backend restart: clear all in-memory caches and build a fresh TestClient
        main.timeline_cache.clear()
        main.conflicts_cache.clear()
        restarted_client = TestClient(main.app)

        # /documents still returns uploaded metadata with doc_xxxxx IDs
        docs_after = restarted_client.get("/documents")
        self.assertEqual(docs_after.status_code, 200)
        self.assertEqual([d["doc_id"] for d in docs_after.json()], [old_doc_id, new_doc_id])

        # /timeline and /conflicts load directly from Supabase with 0 extra Gemini calls
        tl_after = restarted_client.get("/timeline?project=Project%20Phoenix")
        self.assertEqual(tl_after.status_code, 200)
        self.assertEqual(len(tl_after.json()), 1)
        self.assertEqual(tl_after.json()[0]["source"], "phoenix_auth.txt")

        cf_after = restarted_client.get("/conflicts")
        self.assertEqual(cf_after.status_code, 200)
        self.assertEqual(len(cf_after.json()), 1)
        self.assertEqual(cf_after.json()[0]["old_source"]["doc_id"], old_doc_id)
        self.assertEqual(cf_after.json()[0]["new_source"]["doc_id"], new_doc_id)
        self.assertIn("OAuth 2.1", cf_after.json()[0]["new_source"]["snippet"])
        self.assertEqual(len(fake_models.calls), 2)

        # /ask and /discover retrieve persisted knowledge_chunks after restart
        rag_models = FakeJsonModels(
            responses=[
                "Phoenix mandated OAuth 2.1 with mTLS.",
                {
                    "alerts": [
                        {
                            "doc_id": new_doc_id,
                            "title": "OAuth 2.1 migration pattern",
                            "why_relevant": "Covers OAuth 2.1 JWT and mTLS auth.",
                            "solution": "Adopt OAuth 2.1 short-lived JWTs with mTLS.",
                        }
                    ]
                },
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(rag_models)
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-gemini-key"}, clear=False):
            ask_res = restarted_client.post(
                "/ask", json={"question": "What auth does Phoenix mandate?", "history": []}
            )
            disc_res = restarted_client.post(
                "/discover",
                json={"issue_text": "Partner API needs OAuth 2.1 mTLS", "project": "Project Gamma"},
            )
        self.assertEqual(ask_res.status_code, 200)
        self.assertEqual(ask_res.json()["sources"][0]["doc_id"], new_doc_id)
        self.assertEqual(disc_res.status_code, 200)
        self.assertEqual(disc_res.json()["alerts"][0]["source"]["doc_id"], new_doc_id)

        # Uploading a new document clears persisted decisions & conflicts for fresh extraction
        u3 = restarted_client.post(
            "/upload",
            files={"file": ("extra.txt", b"New security policy addendum.", "text/plain")},
            data={"project": "Project Helios", "author": "Sofia", "date": "2026-04-01"},
        )
        self.assertEqual(u3.status_code, 200)
        self.assertEqual(self.fake_db.tables["decisions"], [])
        self.assertEqual(self.fake_db.tables["conflicts"], [])


if __name__ == "__main__":
    unittest.main(verbosity=2)
