"""Automated tests for Project Echo GET /conflicts endpoint with mocked Gemini."""

import json
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fastapi.testclient import TestClient  # noqa: E402
from fake_supabase import FakeSupabaseClient  # noqa: E402
import main  # noqa: E402


class FakeConflictModels:
    def __init__(self, payload: dict | str | None = None, exc: Exception | None = None):
        self.payload = payload
        self.exc = exc
        self.calls: list[dict] = []

    def generate_content(self, *, model: str, contents: str, config=None):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if self.exc:
            raise self.exc
        text = self.payload if isinstance(self.payload, str) else json.dumps(self.payload)
        return SimpleNamespace(text=text)


class FakeGenAIClient:
    def __init__(self, models: FakeConflictModels):
        self.models = models


class EchoBackendConflictsTests(unittest.TestCase):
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

    def test_no_documents_returns_empty_list(self):
        res = self.client.get("/conflicts")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_no_conflicts_detected_returns_empty_list(self):
        self.client.post(
            "/upload",
            files={"file": ("atlas.txt", b"Project Atlas adopted Cloudflare R2.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2025-11-14"},
        )
        fake_models = FakeConflictModels(payload={"conflicts": []})
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(fake_models)
        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}, clear=False):
            res = self.client.get("/conflicts")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_conflict_detection_grounding_caching_and_invalidation(self):
        u1 = self.client.post(
            "/upload",
            files={
                "file": (
                    "legacy_gateway.txt",
                    b"Partner ingestion endpoints must use 180-day static HMAC API keys.",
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
                    b"All partner APIs must use OAuth 2.1 with 15-minute JWTs and mTLS; static API keys are deprecated.",
                    "text/plain",
                )
            },
            data={"project": "Project Phoenix", "author": "Elena", "date": "2026-02-19"},
        )
        old_id = u1.json()["doc_id"]
        new_id = u2.json()["doc_id"]

        fake_models = FakeConflictModels(
            payload={
                "conflicts": [
                    {
                        "topic": "Partner API Authentication",
                        "old": "180-day static HMAC API keys (2024)",
                        "new": "OAuth 2.1 short-lived JWTs with mTLS (2026)",
                        "explanation": "Phoenix 2026 spec deprecates the static HMAC keys mandated in Alpha's 2024 guide.",
                        "old_doc_id": old_id,
                        "old_snippet": "180-day static HMAC API keys",
                        "new_doc_id": new_id,
                        "new_snippet": "non-existent fabricated quote",
                    },
                    {
                        "topic": "Hallucinated Conflict",
                        "old": "Old fake",
                        "new": "New fake",
                        "explanation": "Invented",
                        "old_doc_id": "doc_fake_1",
                        "old_snippet": "fake",
                        "new_doc_id": new_id,
                        "new_snippet": "fake",
                    },
                ]
            }
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(fake_models)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key-conflicts"}, clear=False):
            res = self.client.get("/conflicts")
            self.assertEqual(res.status_code, 200)
            items = res.json()
            self.assertEqual(len(items), 1)
            item = items[0]
            self.assertEqual(item["topic"], "Partner API Authentication")
            self.assertEqual(item["old_source"]["doc_id"], old_id)
            self.assertEqual(item["old_source"]["title"], "legacy_gateway.txt")
            self.assertEqual(item["old_source"]["snippet"], "180-day static HMAC API keys")
            self.assertEqual(item["new_source"]["doc_id"], new_id)
            self.assertEqual(item["new_source"]["title"], "phoenix_auth.txt")
            # Fabricated snippet replaced with verified excerpt from phoenix_auth.txt
            self.assertIn("OAuth 2.1", item["new_source"]["snippet"])
            self.assertEqual(len(fake_models.calls), 1)

            # Second call hits cache (0 extra Gemini calls)
            res_cached = self.client.get("/conflicts")
            self.assertEqual(res_cached.status_code, 200)
            self.assertEqual(len(fake_models.calls), 1)

            # Uploading new doc invalidates conflict cache
            self.client.post(
                "/upload",
                files={"file": ("extra.txt", b"Additional policy note.", "text/plain")},
                data={"project": "Project Helios", "author": "Sofia", "date": "2026-04-03"},
            )
            res_after_upload = self.client.get("/conflicts")
            self.assertEqual(res_after_upload.status_code, 200)
            self.assertEqual(len(fake_models.calls), 2)

    def test_conflicts_gemini_error_redacts_key(self):
        self.client.post(
            "/upload",
            files={"file": ("a.txt", b"Policy A.", "text/plain")},
            data={"project": "Project A", "author": "User", "date": "2026-01-01"},
        )
        secret = "AIzaConflictsSecretKey"
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(
            FakeConflictModels(exc=RuntimeError(f"Failure with {secret}"))
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": secret}, clear=False):
            res = self.client.get("/conflicts")
        self.assertEqual(res.status_code, 502)
        self.assertNotIn(secret, res.json()["error"])
        self.assertIn("[REDACTED]", res.json()["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
