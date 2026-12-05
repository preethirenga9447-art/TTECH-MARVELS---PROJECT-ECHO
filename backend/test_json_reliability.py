"""Unit tests for hardened Gemini JSON parsing, validation, and bounded retry handling."""

from __future__ import annotations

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
from rag_service import DEFAULT_JSON_MAX_RETRIES, _parse_json_payload  # noqa: E402


class ScriptedModels:
    """Mock Gemini models returning scripted text responses or raising scripted exceptions."""

    def __init__(self, steps: list[str | Exception]):
        self._steps = list(steps)
        self.calls: list[dict] = []

    def generate_content(self, *, model: str, contents: str, config=None):
        self.calls.append({"model": model, "contents": contents, "config": config})
        if not self._steps:
            raise AssertionError("Unexpected extra Gemini call beyond scripted steps.")
        nxt = self._steps.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return SimpleNamespace(text=nxt)


class FakeGenAIClient:
    def __init__(self, models: ScriptedModels):
        self.models = models


class JsonReliabilityTests(unittest.TestCase):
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

    def _upload_sample_docs(self) -> tuple[str, str]:
        u1 = self.client.post(
            "/upload",
            files={
                "file": (
                    "alpha_timeout_v1.txt",
                    b"Project Alpha sets application timeout to 30 seconds and uses Redis caching.",
                    "text/plain",
                )
            },
            data={"project": "Project Alpha", "author": "Engineer", "date": "2026-11-15"},
        )
        u2 = self.client.post(
            "/upload",
            files={
                "file": (
                    "beta_redis.txt",
                    b"Project Beta solved slow database queries and timeout errors using Redis caching.",
                    "text/plain",
                )
            },
            data={"project": "Project Beta", "author": "Engineer", "date": "2026-11-20"},
        )
        return u1.json()["doc_id"], u2.json()["doc_id"]

    # --- Direct parser unit tests ---

    def test_parse_valid_json(self):
        parsed = _parse_json_payload('{"alerts": []}', required_list_key="alerts")
        self.assertEqual(parsed, {"alerts": []})

    def test_parse_json_inside_markdown_fences_and_unclosed_fence(self):
        fenced = '```json\n{"decisions": [{"doc_id": "doc_1"}]}\n```'
        self.assertEqual(
            _parse_json_payload(fenced, required_list_key="decisions"),
            {"decisions": [{"doc_id": "doc_1"}]},
        )

        unclosed = '```json\n{"conflicts": []}'
        self.assertEqual(
            _parse_json_payload(unclosed, required_list_key="conflicts"),
            {"conflicts": []},
        )

    def test_parse_extra_surrounding_text_and_trailing_commas(self):
        noisy = (
            "Sure! Note {context: synthetic}.\n"
            "Here is the structured output:\n"
            "```json\n"
            '{"alerts": [{"doc_id": "doc_1", "title": "Fix",},],}\n'
            "```\n"
            "Let me know if you need anything else."
        )
        parsed = _parse_json_payload(noisy, required_list_key="alerts")
        self.assertEqual(parsed["alerts"][0]["doc_id"], "doc_1")

    def test_parse_rejects_malformed_and_missing_required_list_key(self):
        with self.assertRaises(Exception):
            _parse_json_payload('{"alerts": [{"doc_id": "doc_1"', required_list_key="alerts")

        with self.assertRaises(ValueError):
            _parse_json_payload('[{"doc_id": "doc_1"}]', required_list_key="alerts")

        with self.assertRaises(ValueError):
            _parse_json_payload('{"wrong_key": []}', required_list_key="alerts")

        with self.assertRaises(ValueError):
            _parse_json_payload('{"alerts": "not-a-list"}', required_list_key="alerts")

    # --- Endpoint reliability, validation & retry tests ---

    def test_discover_handles_markdown_and_surrounding_text_and_drops_invalid_items(self):
        doc_alpha, doc_beta = self._upload_sample_docs()
        noisy_payload = (
            "Analysis complete. Output below:\n"
            "```json\n"
            + json.dumps(
                {
                    "alerts": [
                        {
                            "doc_id": doc_beta,
                            "title": "Redis caching solved slow queries",
                            "why_relevant": "Matches Redis caching and slow database queries.",
                            "solution": "Adopt Redis caching as documented in Project Beta.",
                        },
                        {
                            "doc_id": "doc_fabricated_999",
                            "title": "Fake",
                            "why_relevant": "Fake",
                            "solution": "Fake",
                        },
                        {
                            "doc_id": doc_alpha,
                            "title": None,  # invalid type / missing required title
                            "why_relevant": "Missing title should be dropped",
                            "solution": "Should not appear",
                        },
                    ]
                }
            )
            + "\n```\nEnd of response."
        )
        models = ScriptedModels([noisy_payload])
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(models)

        with patch.dict(os.environ, {"GEMINI_API_KEY": "fake-key"}, clear=False):
            res = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries with Redis", "project": "Project Alpha"},
            )

        self.assertEqual(res.status_code, 200)
        alerts = res.json()["alerts"]
        self.assertEqual(len(alerts), 1)
        self.assertEqual(alerts[0]["source"]["doc_id"], doc_beta)
        self.assertEqual(len(models.calls), 1)

    def test_discover_retries_malformed_json_and_succeeds(self):
        _, doc_beta = self._upload_sample_docs()
        valid = json.dumps(
            {
                "alerts": [
                    {
                        "doc_id": doc_beta,
                        "title": "Project Beta Redis fix",
                        "why_relevant": "Addresses slow database queries.",
                        "solution": "Use Redis caching.",
                    }
                ]
            }
        )
        models = ScriptedModels(
            [
                '{"alerts": [{"doc_id": "bad',  # malformed attempt 1
                '{"wrong_key": []}',  # schema mismatch attempt 2
                f"Here you go:\n{valid}",  # valid attempt 3
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(models)

        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": "fake-key"}, clear=False
        ):
            res = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries", "project": "Project Alpha"},
            )

        self.assertEqual(res.status_code, 200)
        self.assertEqual(len(models.calls), 3)
        self.assertIn("FORMAT CORRECTION", models.calls[1]["contents"])
        self.assertEqual(res.json()["alerts"][0]["source"]["doc_id"], doc_beta)

    def test_discover_retry_exhaustion_returns_502_without_infinite_loop(self):
        self._upload_sample_docs()
        models = ScriptedModels(["{broken json" for _ in range(DEFAULT_JSON_MAX_RETRIES + 1)])
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(models)

        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": "fake-key"}, clear=False
        ):
            res = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries", "project": "Project Alpha"},
            )

        self.assertEqual(res.status_code, 502)
        self.assertIn("Invalid discovery JSON", res.json()["error"])
        self.assertEqual(len(models.calls), DEFAULT_JSON_MAX_RETRIES + 1)

    def test_timeline_and_conflicts_retry_malformed_json_and_validate_fields(self):
        doc_alpha, doc_beta = self._upload_sample_docs()

        tl_valid = json.dumps(
            {
                "decisions": [
                    {
                        "doc_id": doc_alpha,
                        "date": "2026-11-15",
                        "decision": "Use 30s timeout and Redis",
                        "reason": "Prevent pool exhaustion",
                        "status": "active",
                    },
                    {
                        "doc_id": doc_beta,
                        "date": "2026-11-20",
                        "decision": None,  # invalid missing required field
                        "reason": "Should be dropped",
                        "status": "active",
                    },
                    {
                        "doc_id": "doc_invalid_123",
                        "date": "2026-11-20",
                        "decision": "Invented",
                        "reason": "Invented",
                        "status": "active",
                    },
                ]
            }
        )
        cf_valid = json.dumps(
            {
                "conflicts": [
                    {
                        "topic": "Timeout",
                        "old": "30 seconds",
                        "new": "60 seconds",
                        "explanation": "Updated timeout",
                        "old_doc_id": doc_alpha,
                        "old_snippet": "30 seconds",
                        "new_doc_id": doc_beta,
                        "new_snippet": "Redis caching",
                    },
                    {
                        "topic": "Bad doc ID",
                        "old": "A",
                        "new": "B",
                        "explanation": "Fake",
                        "old_doc_id": "doc_missing",
                        "new_doc_id": doc_beta,
                    },
                ]
            }
        )

        models = ScriptedModels(
            [
                "not json at all",
                f"```json\n{tl_valid}\n```",
                '{"conflicts": "not-a-list"}',
                f"Conflicts found:\n{cf_valid}\nDone.",
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(models)

        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": "fake-key"}, clear=False
        ):
            tl_res = self.client.get("/timeline?project=")
            cf_res = self.client.get("/conflicts")

        self.assertEqual(tl_res.status_code, 200)
        self.assertEqual(len(tl_res.json()), 1)
        self.assertEqual(tl_res.json()[0]["decision"], "Use 30s timeout and Redis")

        self.assertEqual(cf_res.status_code, 200)
        self.assertEqual(len(cf_res.json()), 1)
        self.assertEqual(cf_res.json()[0]["old_source"]["doc_id"], doc_alpha)
        self.assertEqual(len(models.calls), 4)

    def test_rate_limit_retries_and_permanent_error_does_not_retry(self):
        _, doc_beta = self._upload_sample_docs()
        secret = "AIzaTestSecretNeverExpose"

        # Transient 429 then success
        ok_json = json.dumps(
            {
                "alerts": [
                    {
                        "doc_id": doc_beta,
                        "title": "Redis caching",
                        "why_relevant": "Matches Redis",
                        "solution": "Use Redis caching.",
                    }
                ]
            }
        )
        rate_then_ok = ScriptedModels(
            [
                RuntimeError("429 RESOURCE_EXHAUSTED: rate limit"),
                ok_json,
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(rate_then_ok)
        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": secret}, clear=False
        ):
            res_ok = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries", "project": "Project Alpha"},
            )
        self.assertEqual(res_ok.status_code, 200)
        self.assertEqual(len(rate_then_ok.calls), 2)

        # Rate limit exhaustion returns 429 and redacts secret
        always_429 = ScriptedModels(
            [
                RuntimeError(f"429 RESOURCE_EXHAUSTED for {secret}")
                for _ in range(DEFAULT_JSON_MAX_RETRIES + 1)
            ]
        )
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(always_429)
        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": secret}, clear=False
        ):
            res_429 = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries", "project": "Project Alpha"},
            )
        self.assertEqual(res_429.status_code, 429)
        self.assertNotIn(secret, res_429.json()["error"])
        self.assertIn("[REDACTED]", res_429.json()["error"])
        self.assertEqual(len(always_429.calls), DEFAULT_JSON_MAX_RETRIES + 1)

        # Permanent 401/403 auth error must NOT retry (1 call only)
        perm_err = ScriptedModels([RuntimeError(f"401 API_KEY_INVALID for {secret}")])
        main.app.state.genai_client_factory = lambda api_key: FakeGenAIClient(perm_err)
        with patch("rag_service.time.sleep", return_value=None), patch.dict(
            os.environ, {"GEMINI_API_KEY": secret}, clear=False
        ):
            res_perm = self.client.post(
                "/discover",
                json={"issue_text": "Slow database queries", "project": "Project Alpha"},
            )
        self.assertEqual(res_perm.status_code, 502)
        self.assertEqual(len(perm_err.calls), 1)
        self.assertNotIn(secret, res_perm.json()["error"])
        self.assertIn("[REDACTED]", res_perm.json()["error"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
