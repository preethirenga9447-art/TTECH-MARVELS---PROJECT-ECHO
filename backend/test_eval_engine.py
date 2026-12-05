"""Unit tests for Project Echo's offline Evaluation Engine (fixtures + metrics + runner)."""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, str(Path(__file__).resolve().parent))

import eval_fixtures  # noqa: E402
import eval_runner  # noqa: E402


class EvalFixturesTests(unittest.TestCase):
    def test_fixture_generation_is_deterministic_and_excludes_manual_review(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            out_a = Path(tmpdir) / "fixtures_a.json"
            out_b = Path(tmpdir) / "fixtures_b.json"

            fa = eval_fixtures.generate_evaluation_fixtures(output_path=out_a)
            fb = eval_fixtures.generate_evaluation_fixtures(output_path=out_b)

            self.assertEqual(fa["fixtures_sha256"], fb["fixtures_sha256"])
            self.assertEqual(out_a.read_text(encoding="utf-8"), out_b.read_text(encoding="utf-8"))

            # Verify zero needs_manual_review rows appear in generated fixtures
            manifest = json.loads(eval_fixtures.DEFAULT_MANIFEST_PATH.read_text(encoding="utf-8"))
            flagged_rows = {
                r["row_index"] for r in manifest["records"] if r.get("needs_manual_review")
            }
            self.assertEqual(fa["summary"]["excluded_manual_review_count"], len(flagged_rows))

            for doc in fa["documents"]:
                self.assertTrue(doc["is_synthetic"])
                self.assertEqual(
                    doc["provenance"]["provenance_label"], eval_fixtures.SYNTHETIC_LABEL
                )
                self.assertNotIn(doc["provenance"]["row_index"], flagged_rows)
                self.assertIn("[SYNTHETIC EVALUATION DOCUMENT", doc["text"])
                # Never fabricate YYYY-MM-DD dates when source text lacks one
                if not doc["has_explicit_iso_date"]:
                    self.assertEqual(doc["date"], "undated")

            for group_name, group_cases in fa["cases"].items():
                for case in group_cases:
                    if group_name != "conflicts" or case["expect_conflict"]:
                        self.assertNotIn(case["row_index"], flagged_rows)
                    self.assertEqual(
                        case["source_provenance"]["provenance_label"],
                        eval_fixtures.SYNTHETIC_LABEL,
                    )

    def test_conflict_pair_only_created_from_genuine_contradiction_evidence(self):
        # Genuine replacement contradiction
        pair = eval_fixtures.split_genuine_contradiction_pair(
            "The 2015 policy required a PID for all projects. "
            "The 2018 Agile Transformation replaced the PID with a Project Canvas."
        )
        self.assertIsNotNone(pair)
        old_stmt, new_stmt = pair
        self.assertIn("required a PID", old_stmt)
        self.assertIn("replaced the PID", new_stmt)

        # Single non-contradictory statement must NOT produce an invented conflict pair
        no_pair = eval_fixtures.split_genuine_contradiction_pair(
            "Project Titan diversified chip suppliers to include alternate vendors in Taiwan."
        )
        self.assertIsNone(no_pair)


class EvalMetricsAndRunnerTests(unittest.TestCase):
    def test_metric_scoring_functions_catch_errors_and_reward_matches(self):
        docs_by_id = {
            "doc_1": {
                "doc_id": "doc_1",
                "title": "policy.txt",
                "text": "Meals are reimbursable up to $50 per day. Alcohol is not reimbursable.",
            }
        }

        acc_good = eval_runner.score_answer_accuracy(
            "Meals are reimbursable up to $50 per day and alcohol is not reimbursable.",
            "The claim is partially approved for meals up to $50 per day; alcohol is not reimbursable.",
            context_text=docs_by_id["doc_1"]["text"],
        )
        acc_bad = eval_runner.score_answer_accuracy(
            "Unrelated weather forecast.",
            "Meals are reimbursable up to $50 per day; alcohol is not reimbursable.",
            context_text=docs_by_id["doc_1"]["text"],
        )
        self.assertGreater(acc_good, 0.8)
        self.assertEqual(acc_bad, 0.0)

        cit_good = eval_runner.score_citation_correctness(
            [{"doc_id": "doc_1", "title": "policy.txt", "snippet": "Meals are reimbursable up to $50 per day."}],
            ["doc_1"],
            docs_by_id,
        )
        self.assertTrue(cit_good["hit"])
        self.assertEqual(cit_good["precision"], 1.0)
        self.assertTrue(cit_good["snippets_authentic"])

        cit_fake = eval_runner.score_citation_correctness(
            [{"doc_id": "doc_fake", "title": "fake.txt", "snippet": "Fabricated quote"}],
            ["doc_1"],
            docs_by_id,
        )
        self.assertFalse(cit_fake["hit"])
        self.assertEqual(cit_fake["precision"], 0.0)
        self.assertFalse(cit_fake["snippets_authentic"])

        abs_pass = eval_runner.score_abstention_correctness(
            "The organizational memory does not contain enough evidence to answer.",
            [],
            [],
            "withheld_context_must_abstain",
            docs_by_id=docs_by_id,
        )
        abs_fail = eval_runner.score_abstention_correctness(
            "The budget was $999 million.",
            [{"doc_id": "doc_invented"}],
            [],
            "withheld_context_must_abstain",
            docs_by_id=docs_by_id,
        )
        self.assertTrue(abs_pass["passed"])
        self.assertFalse(abs_fail["passed"])

        conf_eval = eval_runner.score_conflict_detection(
            [
                {
                    "topic": "PID",
                    "old_source": {"doc_id": "doc_1", "snippet": "Meals are reimbursable"},
                    "new_source": {"doc_id": "doc_2", "snippet": "missing"},
                }
            ],
            [{"expect_conflict": True, "old_doc_id": "doc_1", "new_doc_id": "doc_3"}],
            docs_by_id,
        )
        self.assertEqual(conf_eval["tp"], 0)
        self.assertEqual(conf_eval["fp"], 1)
        self.assertEqual(conf_eval["fn"], 1)
        self.assertEqual(conf_eval["precision"], 0.0)
        self.assertEqual(conf_eval["recall"], 0.0)
        self.assertFalse(conf_eval["snippets_authentic"])

    def test_offline_eval_runner_produces_reports_with_zero_live_calls(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            fx_path = tmp / "eval_fixtures.json"
            rep_json = tmp / "eval_report.json"
            rep_md = tmp / "eval_report.md"

            eval_fixtures.generate_evaluation_fixtures(output_path=fx_path)
            report = eval_runner.run_evaluation(
                fixtures_path=fx_path,
                report_json_path=rep_json,
                report_md_path=rep_md,
            )

            self.assertTrue(rep_json.exists())
            self.assertTrue(rep_md.exists())
            self.assertEqual(report["gemini_api_calls"], 0)
            self.assertEqual(report["supabase_writes"], 0)
            self.assertEqual(report["provenance_notice"], eval_fixtures.SYNTHETIC_LABEL)

            m = report["metrics"]
            self.assertGreater(m["answer_accuracy"], 0.7)
            self.assertGreater(m["citation_hit_rate"], 0.85)
            self.assertTrue(m["all_citations_authentic"])
            self.assertGreaterEqual(m["abstention_correctness"], 0.8)
            self.assertGreater(m["cross_project_top1_retrieval_precision"], 0.85)
            self.assertEqual(m["decision_extraction_accuracy"], 1.0)
            self.assertEqual(m["conflict_detection_precision"], 1.0)
            self.assertEqual(m["conflict_detection_recall"], 1.0)
            self.assertTrue(m["conflict_snippets_authentic"])

            md_text = rep_md.read_text(encoding="utf-8")
            self.assertIn("Project Echo Offline Evaluation Report", md_text)
            self.assertIn("SYNTHETIC_ADAPTION_EVAL_DATA", md_text)

    def test_cross_project_scoring_detects_same_project_leak(self):
        res = eval_runner.score_cross_project_retrieval(
            alerts=[{"source": {"doc_id": "doc_b"}}],
            retrieved_chunks=[{"doc_id": "doc_b", "project": "Active Project"}],
            expected_source_doc_id="doc_b",
            query_project="Active Project",
        )
        self.assertFalse(res["retrieval_hit"])
        self.assertEqual(res["top1_retrieval_precision"], 0.0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
