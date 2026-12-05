"""Deterministic synthetic evaluation fixture generator for Project Echo.

Reads curated_eval_manifest.json and dataset_analysis_report.json, excludes all records
marked needs_manual_review, and builds reproducible, provenance-tagged evaluation fixtures
without fabricating dates, decisions, citations, or contradictions.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path
from typing import Any

from main import chunk_text

EVAL_DATA_DIR = Path(__file__).resolve().parent / "eval_data"
DEFAULT_MANIFEST_PATH = EVAL_DATA_DIR / "curated_eval_manifest.json"
DEFAULT_ANALYSIS_REPORT_PATH = EVAL_DATA_DIR / "dataset_analysis_report.json"
DEFAULT_FIXTURES_PATH = EVAL_DATA_DIR / "eval_fixtures.json"

SYNTHETIC_LABEL = "SYNTHETIC_ADAPTION_EVAL_DATA"
_ISO_DATE_RE = re.compile(r"\b(\d{4}-\d{2}-\d{2})\b")
_PROJECT_QUOTED_RE = re.compile(
    r"\bProject\s+['\"]?([A-Z][A-Za-z0-9_-]{1,30})['\"]?",
)
_REPLACEMENT_CONFLICT_RE = re.compile(
    r"^(?P<first>[^.?!]+[.?!])\s+(?P<second>.+?\b(?:replaced|superseded|deprecated|changed\s+from|instead\s+of)\b.+)$",
    flags=re.IGNORECASE | re.DOTALL,
)


def extract_explicit_iso_date(text: str) -> str | None:
    """Return the first explicit YYYY-MM-DD date present in text, or None without fabricating."""
    match = _ISO_DATE_RE.search(text or "")
    return match.group(1) if match else None


def extract_explicit_project_name(text: str) -> str | None:
    """Extract an explicitly named project (e.g., 'Project Titan') if present."""
    match = _PROJECT_QUOTED_RE.search(text or "")
    if not match:
        return None
    name = match.group(1).strip()
    if name.lower() in {"management", "canvas", "initiation", "coding", "suite"}:
        return None
    return f"Project {name}"


def split_genuine_contradiction_pair(text: str) -> tuple[str, str] | None:
    """Split text into two genuinely contradictory statements only when explicitly evidenced."""
    clean = " ".join((text or "").split())
    match = _REPLACEMENT_CONFLICT_RE.match(clean)
    if not match:
        return None
    stmt_old = match.group("first").strip()
    stmt_new = match.group("second").strip()
    if len(stmt_old) < 20 or len(stmt_new) < 20:
        return None
    return stmt_old, stmt_new


def _synthetic_doc_payload(
    *,
    doc_id: str,
    title: str,
    project: str,
    body_text: str,
    source_record: dict[str, Any],
    role: str,
) -> dict[str, Any]:
    prov = source_record["source_provenance"]
    explicit_date = extract_explicit_iso_date(body_text)
    full_text = (
        f"[SYNTHETIC EVALUATION DOCUMENT | {SYNTHETIC_LABEL} | DO NOT TREAT AS REAL ORG FACT]\n"
        f"Source Row: {source_record['row_index']} ({source_record['sample_id']})\n"
        f"Role: {role}\n\n"
        f"{body_text.strip()}"
    )
    chunks = chunk_text(full_text) or [full_text]
    return {
        "doc_id": doc_id,
        "title": title,
        "project": project,
        "author": "Adaption Synthetic Corpus",
        "date": explicit_date or "undated",
        "has_explicit_iso_date": explicit_date is not None,
        "text": full_text,
        "chunks": chunks,
        "is_synthetic": True,
        "provenance": {
            **prov,
            "fixture_role": role,
            "synthetic_banner": True,
        },
    }


def generate_evaluation_fixtures(
    manifest_path: Path = DEFAULT_MANIFEST_PATH,
    analysis_report_path: Path = DEFAULT_ANALYSIS_REPORT_PATH,
    output_path: Path | None = DEFAULT_FIXTURES_PATH,
) -> dict[str, Any]:
    """Deterministically build evaluation documents and test cases from non-review manifest rows."""
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    analysis_report = json.loads(analysis_report_path.read_text(encoding="utf-8"))

    all_records = list(manifest.get("records") or [])
    excluded_manual_review: list[dict[str, Any]] = []
    approved_records: list[dict[str, Any]] = []

    for rec in sorted(all_records, key=lambda r: int(r["row_index"])):
        if rec.get("needs_manual_review"):
            excluded_manual_review.append(
                {
                    "row_index": rec["row_index"],
                    "sample_id": rec["sample_id"],
                    "category": rec["category"],
                    "review_reasons": list(rec.get("review_reasons") or []),
                }
            )
            continue
        approved_records.append(rec)

    documents: list[dict[str, Any]] = []
    qa_cases: list[dict[str, Any]] = []
    abstention_cases: list[dict[str, Any]] = []
    discover_cases: list[dict[str, Any]] = []
    decision_cases: list[dict[str, Any]] = []
    conflict_cases: list[dict[str, Any]] = []

    qa_docs_for_neg_control: list[dict[str, Any]] = []

    for rec in approved_records:
        idx = int(rec["row_index"])
        cat = rec["category"]
        ctx = (rec.get("extracted_context") or "").strip()
        question = (rec.get("test_question") or "").strip()
        expected_answer = (rec.get("expected_answer") or "").strip()
        prov = rec["source_provenance"]

        if cat == "context_grounded_qa" and ctx and question:
            doc_id = f"doc_eval_qa_{idx:04d}"
            doc = _synthetic_doc_payload(
                doc_id=doc_id,
                title=f"synthetic_qa_row_{idx:04d}.txt",
                project="[SYNTHETIC] Grounded QA Corpus",
                body_text=ctx,
                source_record=rec,
                role="context_grounded_qa",
            )
            documents.append(doc)
            qa_docs_for_neg_control.append(doc)
            qa_cases.append(
                {
                    "case_id": f"qa_{idx:04d}",
                    "row_index": idx,
                    "sample_id": rec["sample_id"],
                    "category": cat,
                    "question": question,
                    "expected_answer": expected_answer,
                    "expected_doc_ids": [doc_id],
                    "expected_source_titles": [doc["title"]],
                    "source_provenance": prov,
                }
            )

        elif cat == "missing_context_abstention" and question:
            # Withhold missing evidence documents for pure retrieval abstention;
            # also verify partial-context docs never fabricate missing details.
            doc_id = f"doc_eval_abs_{idx:04d}"
            is_partial_decision = "decision log:" in ctx.lower()
            if is_partial_decision and ctx:
                doc = _synthetic_doc_payload(
                    doc_id=doc_id,
                    title=f"synthetic_partial_row_{idx:04d}.txt",
                    project="[SYNTHETIC] Partial Context Corpus",
                    body_text=ctx,
                    source_record=rec,
                    role="partial_context_abstention",
                )
                documents.append(doc)
                decision_cases.append(
                    {
                        "case_id": f"dec_{idx:04d}",
                        "row_index": idx,
                        "sample_id": rec["sample_id"],
                        "category": "historical_decisions_from_verified_logs",
                        "expected_doc_id": doc_id,
                        "expected_source_title": doc["title"],
                        "expected_project": doc["project"],
                        "expected_decision_text": ctx,
                        "expected_date": doc["date"],
                        "expected_status": "active",
                        "source_provenance": prov,
                    }
                )
                abstention_mode = "partial_context_no_fabrication"
                expected_doc_ids = [doc_id]
            else:
                abstention_mode = "withheld_context_must_abstain"
                expected_doc_ids = []

            abstention_cases.append(
                {
                    "case_id": f"abs_{idx:04d}",
                    "row_index": idx,
                    "sample_id": rec["sample_id"],
                    "category": cat,
                    "abstention_mode": abstention_mode,
                    "question": question,
                    "expected_answer": expected_answer,
                    "expected_doc_ids": expected_doc_ids,
                    "must_not_fabricate": True,
                    "source_provenance": prov,
                }
            )

        elif cat == "cross_project_knowledge" and ctx and question:
            named = extract_explicit_project_name(ctx)
            source_project = f"[SYNTHETIC] {named}" if named else f"[SYNTHETIC] Source Archive {idx:04d}"
            query_project = "[SYNTHETIC] Active Evaluation Project"
            doc_id = f"doc_eval_xproj_{idx:04d}"
            doc = _synthetic_doc_payload(
                doc_id=doc_id,
                title=f"synthetic_xproj_row_{idx:04d}.txt",
                project=source_project,
                body_text=ctx,
                source_record=rec,
                role="cross_project_knowledge",
            )
            documents.append(doc)
            discover_cases.append(
                {
                    "case_id": f"disc_{idx:04d}",
                    "row_index": idx,
                    "sample_id": rec["sample_id"],
                    "category": cat,
                    "issue_text": question,
                    "query_project": query_project,
                    "expected_source_doc_id": doc_id,
                    "expected_source_project": source_project,
                    "expected_source_title": doc["title"],
                    "expected_answer": expected_answer,
                    "source_provenance": prov,
                }
            )

            # Check if this clean cross-project context also contains explicit decision evidence
            if any(k in ctx.lower() for k in ("migrated to", "decided to", "decision log")):
                decision_cases.append(
                    {
                        "case_id": f"dec_{idx:04d}",
                        "row_index": idx,
                        "sample_id": rec["sample_id"],
                        "category": "historical_decisions_from_verified_logs",
                        "expected_doc_id": doc_id,
                        "expected_source_title": doc["title"],
                        "expected_project": source_project,
                        "expected_decision_text": ctx,
                        "expected_date": doc["date"],
                        "expected_status": "active",
                        "source_provenance": prov,
                    }
                )

            # Only build a paired conflict fixture when the source genuinely has two opposing statements
            pair = split_genuine_contradiction_pair(ctx)
            if pair is not None:
                old_stmt, new_stmt = pair
                old_doc_id = f"doc_eval_conf_old_{idx:04d}"
                new_doc_id = f"doc_eval_conf_new_{idx:04d}"
                old_doc = _synthetic_doc_payload(
                    doc_id=old_doc_id,
                    title=f"synthetic_conflict_old_row_{idx:04d}.txt",
                    project=f"[SYNTHETIC] Conflict Eval {idx:04d}",
                    body_text=old_stmt,
                    source_record=rec,
                    role="policy_conflict_old",
                )
                new_doc = _synthetic_doc_payload(
                    doc_id=new_doc_id,
                    title=f"synthetic_conflict_new_row_{idx:04d}.txt",
                    project=f"[SYNTHETIC] Conflict Eval {idx:04d}",
                    body_text=new_stmt,
                    source_record=rec,
                    role="policy_conflict_new",
                )
                documents.extend([old_doc, new_doc])
                conflict_cases.append(
                    {
                        "case_id": f"conf_pos_{idx:04d}",
                        "row_index": idx,
                        "sample_id": rec["sample_id"],
                        "category": "policy_or_configuration_conflicts",
                        "expect_conflict": True,
                        "old_doc_id": old_doc_id,
                        "new_doc_id": new_doc_id,
                        "old_statement": old_stmt,
                        "new_statement": new_stmt,
                        "old_title": old_doc["title"],
                        "new_title": new_doc["title"],
                        "source_provenance": prov,
                    }
                )

    # Add an explicit negative-control conflict check using two unrelated clean QA documents
    # so evaluation can measure both conflict precision and recall without inventing contradictions.
    if len(qa_docs_for_neg_control) >= 2:
        neg_a, neg_b = qa_docs_for_neg_control[0], qa_docs_for_neg_control[1]
        conflict_cases.append(
            {
                "case_id": "conf_neg_control_0001",
                "row_index": neg_a["provenance"]["row_index"],
                "sample_id": f"neg_control_{neg_a['doc_id']}_{neg_b['doc_id']}",
                "category": "conflict_negative_control",
                "expect_conflict": False,
                "old_doc_id": neg_a["doc_id"],
                "new_doc_id": neg_b["doc_id"],
                "old_statement": "",
                "new_statement": "",
                "old_title": neg_a["title"],
                "new_title": neg_b["title"],
                "source_provenance": {
                    "is_synthetic": True,
                    "provenance_label": SYNTHETIC_LABEL,
                    "derived_from_rows": [
                        neg_a["provenance"]["row_index"],
                        neg_b["provenance"]["row_index"],
                    ],
                },
            }
        )

    fixtures = {
        "fixture_version": "1.0.0",
        "provenance_notice": SYNTHETIC_LABEL,
        "do_not_treat_as_real_org_fact": True,
        "dataset_name": manifest.get("dataset_name"),
        "dataset_id": manifest.get("dataset_id"),
        "source_jsonl_sha256": analysis_report.get("source_jsonl_sha256"),
        "summary": {
            "approved_manifest_records": len(approved_records),
            "excluded_manual_review_count": len(excluded_manual_review),
            "generated_documents_count": len(documents),
            "qa_cases_count": len(qa_cases),
            "abstention_cases_count": len(abstention_cases),
            "discover_cases_count": len(discover_cases),
            "decision_cases_count": len(decision_cases),
            "conflict_cases_count": len(conflict_cases),
            "conflict_positive_pairs_count": sum(1 for c in conflict_cases if c["expect_conflict"]),
        },
        "excluded_manual_review": excluded_manual_review,
        "documents": documents,
        "cases": {
            "qa": qa_cases,
            "abstention": abstention_cases,
            "discover": discover_cases,
            "decisions": decision_cases,
            "conflicts": conflict_cases,
        },
    }

    fixtures_digest = hashlib.sha256(
        json.dumps(fixtures, sort_keys=True, ensure_ascii=False).encode("utf-8")
    ).hexdigest()
    fixtures["fixtures_sha256"] = fixtures_digest

    if output_path is not None:
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_text(json.dumps(fixtures, indent=2, ensure_ascii=False), encoding="utf-8")

    return fixtures


if __name__ == "__main__":
    data = generate_evaluation_fixtures()
    print(json.dumps(data["summary"], indent=2))
