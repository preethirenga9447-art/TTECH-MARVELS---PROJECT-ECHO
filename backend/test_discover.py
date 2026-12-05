"""Automated tests for Project Echo POST /discover endpoint with mocked Gemini."""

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
from rag_service import retrieve_relevant_chunks  # noqa: E402


class FakeDiscoverModels:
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
    def __init__(self, models: FakeDiscoverModels):
        self.models = models


class EchoBackendDiscoverTests(unittest.TestCase):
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

    def test_empty_issue_text_rejected(self):
        res = self.client.post("/discover", json={"issue_text": "   ", "project": "Project Gamma"})
        self.assertEqual(res.status_code, 400)
        self.assertIn("error", res.json())

    def test_no_documents_returns_empty_alerts(self):
        res = self.client.post("/discover", json={"issue_text": "Slow database queries", "project": "Project Gamma"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"alerts": []})

    def test_no_matching_chunks_returns_empty_alerts(self):
        self.client.post(
            "/upload",
            files={"file": ("branding.txt", b"Brand palette uses indigo and cyan gradients.", "text/plain")},
            data={"project": "Project Design", "author": "Ava", "date": "2026-12-05"},
        )
        res = self.client.post("/discover", json={"issue_text": "Kubernetes pod OOMKilled under load", "project": "Project Gamma"})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.json(), {"alerts": []})

    def test_cross_project_discovery_and_drops_invented_sources(self):
        up = self.client.post(
            "/upload",
            files={
                "file": (
                    "alpha_db_report.txt",
                    b"Project Alpha experienced slow database query performance and solved it by adding composite indexes and connection pooling.",
                    "text/plain",
                )
            },
            data={"project": "Project Alpha", "author": "Arjun Nair", "date": "2025-06-08"},
        )
        doc_id = up.json()["doc_id"]

        fake_models = FakeDiscoverModels(
            payload={
                "alerts": [
                    {
                        "doc_id": doc_id,
                        "title": "Similar database performance issue solved in Project Alpha",
                        "why_relevant": "Project Alpha previously resolved slow database query performance relevant to Project Gamma's API latency.",
                        "solution": "Historical solution from Project Alpha: added composite indexes and connection pooling.",
                    },
                    {
                        "doc_id": "doc_invented_999",
                        "title": "Hallucinated alert",
                        "why_relevant": "Invented connection.",
                        "solution": "Invented fix.",
                    },
                ]
            }
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(fake_models)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key-123"}, clear=False):
            res = self.client.post(
                "/discover",
                json={"issue_text": "Our API database query response time is very slow.", "project": "Project Gamma"},
            )

        self.assertEqual(res.status_code, 200)
        body = res.json()
        self.assertEqual(len(body["alerts"]), 1)
        alert = body["alerts"][0]
        self.assertEqual(alert["title"], "Similar database performance issue solved in Project Alpha")
        self.assertIn("Project Alpha", alert["why_relevant"])
        self.assertIn("composite indexes", alert["solution"])
        self.assertEqual(alert["source"]["doc_id"], doc_id)
        self.assertEqual(alert["source"]["title"], "alpha_db_report.txt")
        self.assertIn("connection pooling", alert["source"]["snippet"])

    def test_project_filter_in_retrieval(self):
        self.client.post(
            "/upload",
            files={"file": ("alpha.txt", b"Redis cache stampede fixed via singleflight.", "text/plain")},
            data={"project": "Project Alpha", "author": "Arjun", "date": "2025-06-08"},
        )
        self.client.post(
            "/upload",
            files={"file": ("beta.txt", b"Redis cache eviction policy tuned for memory.", "text/plain")},
            data={"project": "Project Beta", "author": "Maya", "date": "2025-07-01"},
        )
        corpus = main.get_store().load_documents_corpus()
        alpha_only = retrieve_relevant_chunks("Redis cache", corpus, project_filter="Project Alpha")
        self.assertEqual(len(alpha_only), 1)
        self.assertEqual(alpha_only[0]["project"], "Project Alpha")

    def test_gemini_error_redacts_key_and_invalid_json_handled(self):
        self.client.post(
            "/upload",
            files={"file": ("alpha.txt", b"Database query latency resolved via indexing.", "text/plain")},
            data={"project": "Project Alpha", "author": "Arjun", "date": "2025-06-08"},
        )
        secret = "AIzaDiscoverSecretKey"
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(
            FakeDiscoverModels(exc=RuntimeError(f"Error using {secret}"))
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": secret}, clear=False):
            res = self.client.post("/discover", json={"issue_text": "Database query latency", "project": "Project Gamma"})
        self.assertEqual(res.status_code, 502)
        self.assertNotIn(secret, res.json()["error"])
        self.assertIn("[REDACTED]", res.json()["error"])

        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(
            FakeDiscoverModels(payload="not valid json")
        )
        with patch.dict(os.environ, {"GEMINI_API_KEY": secret}, clear=False):
            res_bad = self.client.post("/discover", json={"issue_text": "Database query latency", "project": "Project Gamma"})
        self.assertEqual(res_bad.status_code, 502)
        self.assertIn("Invalid discovery JSON", res_bad.json()["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
