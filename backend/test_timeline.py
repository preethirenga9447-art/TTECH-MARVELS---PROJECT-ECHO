"""Automated tests for Project Echo GET /timeline?project= endpoint with mocked Gemini."""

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


class FakeTimelineModels:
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
    def __init__(self, models: FakeTimelineModels):
        self.models = models


class EchoBackendTimelineTests(unittest.TestCase):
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
        res = self.client.get("/timeline?project=")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_unmatched_project_returns_empty_list_without_gemini_call(self):
        self.client.post(
            "/upload",
            files={"file": ("atlas.txt", b"Project Atlas adopted Cloudflare R2.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2025-11-14"},
        )
        res = self.client.get("/timeline?project=NonExistentProject")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), [])

    def test_timeline_extraction_caching_project_filter_and_cache_invalidation(self):
        u1 = self.client.post(
            "/upload",
            files={"file": ("legacy_auth.txt", b"Use 180-day static HMAC API keys for partners.", "text/plain")},
            data={"project": "Project Alpha", "author": "Marcus", "date": "2024-08-12"},
        )
        u2 = self.client.post(
            "/upload",
            files={"file": ("atlas_adr.txt", b"Adopt S3 + Cloudflare R2 to cut egress costs by 62%.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2025-11-14"},
        )
        doc_alpha = u1.json()["doc_id"]
        doc_atlas = u2.json()["doc_id"]

        fake_models = FakeTimelineModels(
            payload={
                "decisions": [
                    {
                        "doc_id": doc_alpha,
                        "date": "2024-08-12",
                        "decision": "Issue 180-day static HMAC API keys",
                        "reason": "Initial partner onboarding mechanism",
                        "status": "superseded",
                    },
                    {
                        "doc_id": doc_atlas,
                        "date": "2025-11-14",
                        "decision": "Adopt AWS S3 + Cloudflare R2 hybrid storage",
                        "reason": "Reduced projected egress spend by 62%",
                        "status": "active",
                    },
                    {
                        "doc_id": "doc_invented_000",
                        "date": "2026-01-01",
                        "decision": "Fabricated decision",
                        "reason": "Fabricated reason",
                        "status": "active",
                    },
                ]
            }
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(fake_models)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key-timeline", "GEMINI_MODEL": "gemini-2.5-flash"}, clear=False):
            # First call: extracts and caches
            res_all = self.client.get("/timeline?project=")
            self.assertEqual(res_all.status_code, 200)
            items = res_all.json()
            self.assertEqual(len(items), 2)
            self.assertEqual(items[0]["source"], "atlas_adr.txt")
            self.assertEqual(items[0]["status"], "active")
            self.assertEqual(items[1]["source"], "legacy_auth.txt")
            self.assertEqual(items[1]["status"], "superseded")
            self.assertEqual(len(fake_models.calls), 1)

            # Second call filtered by project: uses cache (0 extra Gemini calls)
            res_atlas = self.client.get("/timeline?project=Project%20Atlas")
            self.assertEqual(res_atlas.status_code, 200)
            atlas_items = res_atlas.json()
            self.assertEqual(len(atlas_items), 1)
            self.assertEqual(atlas_items[0]["source"], "atlas_adr.txt")
            self.assertEqual(len(fake_models.calls), 1)

            # Upload new doc invalidates cache -> next call triggers fresh extraction
            self.client.post(
                "/upload",
                files={"file": ("phoenix_auth.txt", b"Mandate OAuth 2.1 + mTLS replacing static keys.", "text/plain")},
                data={"project": "Project Phoenix", "author": "Elena", "date": "2026-02-19"},
            )
            res_after_upload = self.client.get("/timeline?project=")
            self.assertEqual(res_after_upload.status_code, 200)
            self.assertEqual(len(fake_models.calls), 2)

    def test_timeline_gemini_error_redacts_key(self):
        self.client.post(
            "/upload",
            files={"file": ("atlas.txt", b"Adopt S3 + R2.", "text/plain")},
            data={"project": "Project Atlas", "author": "Maya", "date": "2025-11-14"},
        )
        secret = "AIzaTimelineSecretKey"
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(
            FakeTimelineModels(exc=RuntimeError(f"Failed for {secret}"))
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": secret}, clear=False):
            res = self.client.get("/timeline?project=")
        self.assertEqual(res.status_code, 502)
        self.assertNotIn(secret, res.json()["error"])
        self.assertIn("[REDACTED]", res.json()["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
