"""Validation tests for offline Adaption dataset processing and curated manifest."""

from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import eval_prep  # noqa: E402

EXPECTED_SOURCE_SHA256 = "a6cde826dbca7057b0e6a5c6f65ec079877574cc480bb27ec85dafd4c34e072a"


class EvalPrepValidationTests(unittest.TestCase):
    def test_original_jsonl_is_unchanged_and_valid(self):
        path = eval_prep.DEFAULT_DATASET_PATH
        self.assertTrue(path.exists(), "org_memory_assistant.jsonl must exist")
        raw = path.read_bytes()
        self.assertEqual(hashlib.sha256(raw).hexdigest(), EXPECTED_SOURCE_SHA256)
        lines = raw.decode("utf-8").splitlines()
        self.assertEqual(len(lines), 1000)

    def test_generated_analysis_report_and_manifest_schema(self):
        self.assertTrue(eval_prep.DEFAULT_REPORT_JSON_PATH.exists())
        self.assertTrue(eval_prep.DEFAULT_REPORT_MD_PATH.exists())
        self.assertTrue(eval_prep.DEFAULT_MANIFEST_PATH.exists())

        report = json.loads(eval_prep.DEFAULT_REPORT_JSON_PATH.read_text(encoding="utf-8"))
        manifest = json.loads(eval_prep.DEFAULT_MANIFEST_PATH.read_text(encoding="utf-8"))

        self.assertEqual(report["total_lines"], 1000)
        self.assertEqual(report["valid_parsed_rows"], 1000)
        self.assertEqual(sum(report["category_counts"].values()), 1000)
        self.assertEqual(report["source_jsonl_sha256"], EXPECTED_SOURCE_SHA256)

        self.assertEqual(manifest["provenance_notice"], eval_prep.SYNTHETIC_PROVENANCE_LABEL)
        self.assertTrue(manifest["do_not_treat_as_real_org_fact"])
        self.assertEqual(manifest["dataset_name"], "org_memory_assistant")
        self.assertEqual(manifest["dataset_id"], eval_prep.DATASET_ID)
        self.assertEqual(manifest["source_jsonl_sha256"], EXPECTED_SOURCE_SHA256)
        self.assertEqual(manifest["curated_count"], len(manifest["records"]))
        self.assertGreater(manifest["curated_count"], 0)

        source_lines = eval_prep.DEFAULT_DATASET_PATH.read_text(encoding="utf-8").splitlines()
        seen_indices: set[int] = set()

        for rec in manifest["records"]:
            idx = rec["row_index"]
            self.assertNotIn(idx, seen_indices)
            seen_indices.add(idx)
            self.assertIn(rec["category"], eval_prep.CATEGORIES)
            self.assertIsInstance(rec["extracted_context"], str)
            self.assertIsInstance(rec["test_question"], str)
            self.assertIsInstance(rec["expected_answer"], str)
            self.assertTrue(rec["expected_answer"].strip())

            # Verify expected_answer and context match actual source row (no fabricated content)
            raw_row = json.loads(source_lines[idx])
            self.assertEqual(rec["expected_answer"], raw_row["enhanced_completion"].strip())
            if rec["extracted_context"]:
                self.assertIn(rec["extracted_context"][:40], raw_row["enhanced_prompt"])

            prov = rec["source_provenance"]
            self.assertTrue(prov["is_synthetic"])
            self.assertTrue(prov["do_not_treat_as_real_org_fact"])
            self.assertEqual(prov["provenance_label"], eval_prep.SYNTHETIC_PROVENANCE_LABEL)
            self.assertEqual(prov["dataset_id"], eval_prep.DATASET_ID)
            self.assertEqual(prov["row_index"], idx)
            self.assertEqual(len(prov["row_sha256"]), 64)

            if rec["needs_manual_review"]:
                self.assertTrue(rec["review_reasons"])

    def test_sample_classification_spot_checks(self):
        source_lines = eval_prep.DEFAULT_DATASET_PATH.read_text(encoding="utf-8").splitlines()

        def classify_idx(idx: int) -> tuple[str, list[str], eval_prep.ExtractedSections]:
            row = json.loads(source_lines[idx])
            sec = eval_prep.extract_prompt_sections(row["enhanced_prompt"])
            cat, reasons = eval_prep.classify_row(
                sec, row["enhanced_prompt"], row["enhanced_completion"]
            )
            return cat, reasons, sec

        # Row 1: Expense policy QA (not misclassified as abstention)
        cat1, _, sec1 = classify_idx(1)
        self.assertEqual(cat1, "context_grounded_qa")
        self.assertIn("Expense Policy", sec1.extracted_context)

        # Row 8: Explicit missing root-cause abstention
        cat8, _, _ = classify_idx(8)
        self.assertEqual(cat8, "missing_context_abstention")

        # Row 34: 2019 camelCase vs 2021 snake_case conflict
        cat34, reasons34, _ = classify_idx(34)
        self.assertEqual(cat34, "policy_or_configuration_conflicts")
        self.assertIn("single_row_conflict_requires_pair_verification", reasons34)

        # Row 53: Titan 504 -> Atlas 504 cross-project discovery
        cat53, _, sec53 = classify_idx(53)
        self.assertEqual(cat53, "cross_project_knowledge")
        self.assertIn("Titan", sec53.extracted_context)
        self.assertIn("Atlas", sec53.test_question)

        # Row 4: Standalone prompt without Context:
        cat4, _, sec4 = classify_idx(4)
        self.assertEqual(cat4, "standalone_prompts")
        self.assertEqual(sec4.extracted_context, "")

    def test_handles_malformed_duplicate_incomplete_and_uncertain_rows(self):
        synthetic_lines = [
            "not valid json",
            json.dumps(["not", "an", "object"]),
            json.dumps({"enhanced_prompt": "", "enhanced_completion": "Something"}),
            json.dumps({"enhanced_prompt": "Short", "enhanced_completion": "Too short"}),
            json.dumps(
                {
                    "enhanced_prompt": "Context: Only context without any question separator label at all in this sample.",
                    "enhanced_completion": "A long enough completion explaining the context details thoroughly for testing purposes.",
                }
            ),
            json.dumps(
                {
                    "enhanced_prompt": "Context: Decision Log: We decided to adopt PostgreSQL pooling.\n\nUser Prompt: What did we adopt?",
                    "enhanced_completion": "Based on the Decision Log, PostgreSQL pooling was adopted to stabilize database connections cleanly.",
                }
            ),
            json.dumps(
                {
                    "enhanced_prompt": "Context:   Decision Log: We decided to adopt PostgreSQL pooling.\n\nUser Prompt: What did we adopt?",
                    "enhanced_completion": "Based on the Decision Log, PostgreSQL pooling was adopted to stabilize database connections cleanly.",
                }
            ),
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_jsonl = Path(tmpdir) / "sample.jsonl"
            tmp_jsonl.write_text("\n".join(synthetic_lines), encoding="utf-8")

            analysis = eval_prep.analyze_dataset(tmp_jsonl)
            q = analysis["report"]["quality_checks"]

            self.assertEqual(q["malformed_count"], 2)
            self.assertEqual(q["incomplete_count"], 2)
            self.assertEqual(q["duplicate_count"], 1)

            by_idx = {r["row_index"]: r for r in analysis["records"]}
            self.assertTrue(by_idx[4]["needs_manual_review"])
            self.assertIn("context_without_clear_question_separator", by_idx[4]["review_reasons"])
            self.assertTrue(by_idx[5]["needs_manual_review"])
            self.assertIn("missing_explicit_iso_date", by_idx[5]["review_reasons"])
            self.assertTrue(by_idx[6]["needs_manual_review"])
            self.assertIn("duplicate_of_row_5", by_idx[6]["review_reasons"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
