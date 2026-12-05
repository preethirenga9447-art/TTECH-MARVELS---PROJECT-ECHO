"""Offline Adaption dataset analysis and curated evaluation manifest builder for Project Echo.

Reads backend/eval_data/org_memory_assistant.jsonl in read-only mode, classifies all rows,
flags malformed/duplicate/incomplete or uncertain entries for manual review, and writes
a dataset analysis report plus a provenance-tagged evaluation manifest under backend/eval_data/.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

DEFAULT_DATASET_PATH = Path(__file__).resolve().parent / "eval_data" / "org_memory_assistant.jsonl"
DEFAULT_REPORT_JSON_PATH = (
    Path(__file__).resolve().parent / "eval_data" / "dataset_analysis_report.json"
)
DEFAULT_REPORT_MD_PATH = (
    Path(__file__).resolve().parent / "eval_data" / "dataset_analysis_report.md"
)
DEFAULT_MANIFEST_PATH = (
    Path(__file__).resolve().parent / "eval_data" / "curated_eval_manifest.json"
)

DATASET_NAME = "org_memory_assistant"
DATASET_ID = "42c30f2b-6986-4a31-ac37-b4a24854d2e9"
SYNTHETIC_PROVENANCE_LABEL = "SYNTHETIC_ADAPTION_EVAL_DATA"

CATEGORIES = (
    "context_grounded_qa",
    "missing_context_abstention",
    "historical_decisions",
    "cross_project_knowledge",
    "policy_or_configuration_conflicts",
    "standalone_prompts",
)

_QUESTION_LABELS = (
    "User Prompt",
    "User Instruction",
    "Instruction",
    "Task",
    "Question",
    "Query",
    "Prompt",
    "User",
)

_QUESTION_SPLIT_RE = re.compile(
    r"(?:^|\n|\s)(?:Current Scenario\s*:\s*(?P<scenario>.*?)\s+)?(?P<qlabel>"
    + "|".join(re.escape(lbl) for lbl in _QUESTION_LABELS)
    + r")\s*:\s*",
    flags=re.IGNORECASE | re.DOTALL,
)

_SCENARIO_ONLY_RE = re.compile(
    r"(?:^|\n|\s)Scenario\s*:\s*",
    flags=re.IGNORECASE,
)

_FULL_ABSTENTION_OPENING_MARKERS = (
    "information availability statement",
    "i am unable to retrieve",
    "unable to retrieve",
    "cannot retrieve",
    "cannot be answered",
    "cannot determine from the provided",
    "cannot confirm",
    "not included in the provided context",
    "not provided in the context",
    "the provided context does not contain",
    "does not contain enough evidence",
    "does not contain information",
    "does not specify",
    "no audit",
    "not documented",
    "were not documented",
    "was not documented",
    "insufficient context",
    "missing from the provided",
)

_YEAR_TRANSITION_RE = re.compile(
    r"\b(19|20)\d{2}\b.*\b(19|20)\d{2}\b",
    flags=re.DOTALL,
)

_CONFLICT_MARKERS = (
    "replaced ",
    "supersedes",
    "superseded",
    "deprecated",
    "contradict",
    "conflict",
    "waiver",
    "exception",
    "forbid",
    "changed from",
    "instead of",
    "previous assumption",
    "updated policy",
    "policy change",
    "framework changes",
    "removed the ",
)

_CROSS_PROJECT_MARKERS = (
    "cross-project",
    "other project",
    "another project",
    "previous project",
    "prior project",
    "earlier project",
    "another team",
    "similar issue",
    "identical",
    "looking back at",
    "lessons learned",
)

_DECISION_MARKERS = (
    "decision log",
    "architecture decision",
    "decided to",
    "decision:",
    "task force met",
    "meeting minutes",
    "committee discussed",
    "adopted ",
    "approved ",
    "selected ",
    "strategic pivot",
)

_ISO_DATE_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}\b")
_PROJECT_NAME_RE = re.compile(r"\bproject\s+['\"]?[a-z0-9][a-z0-9_-]*['\"]?", re.IGNORECASE)


@dataclass(frozen=True)
class ExtractedSections:
    """Extracted context and question text from enhanced_prompt."""

    extracted_context: str
    test_question: str
    has_explicit_context: bool
    has_question_separator: bool


def extract_prompt_sections(enhanced_prompt: str) -> ExtractedSections:
    """Split enhanced_prompt into Context and Test Question without inventing text."""
    text = (enhanced_prompt or "").strip()
    ctx_match = re.search(r"(?:^|\n)\s*Context\s*:\s*", text, flags=re.IGNORECASE)
    if not ctx_match:
        return ExtractedSections(
            extracted_context="",
            test_question=text,
            has_explicit_context=False,
            has_question_separator=False,
        )

    after_ctx = text[ctx_match.end() :].strip()
    q_match = _QUESTION_SPLIT_RE.search(after_ctx)
    if q_match:
        context_part = after_ctx[: q_match.start()].strip()
        scenario_part = (q_match.group("scenario") or "").strip()
        question_part = after_ctx[q_match.end() :].strip()
        if scenario_part and question_part:
            full_question = f"{scenario_part}\n{question_part}"
        else:
            full_question = question_part or scenario_part
        return ExtractedSections(
            extracted_context=context_part,
            test_question=full_question.strip(),
            has_explicit_context=True,
            has_question_separator=True,
        )

    scen_match = _SCENARIO_ONLY_RE.search(after_ctx)
    if scen_match:
        context_part = after_ctx[: scen_match.start()].strip()
        question_part = after_ctx[scen_match.end() :].strip()
        return ExtractedSections(
            extracted_context=context_part,
            test_question=question_part,
            has_explicit_context=True,
            has_question_separator=True,
        )

    return ExtractedSections(
        extracted_context=after_ctx,
        test_question="",
        has_explicit_context=True,
        has_question_separator=False,
    )


def classify_row(
    sections: ExtractedSections,
    enhanced_prompt: str,
    enhanced_completion: str,
) -> tuple[str, list[str]]:
    """Classify a valid dataset row into one of the six Project Echo evaluation categories."""
    low_prompt = enhanced_prompt.lower()
    low_comp = enhanced_completion.lower()
    opening_comp = low_comp[:450]
    low_ctx = sections.extracted_context.lower()
    review_reasons: list[str] = []

    if not sections.has_explicit_context:
        return "standalone_prompts", review_reasons

    if not sections.has_question_separator or not sections.test_question:
        review_reasons.append("context_without_clear_question_separator")

    # 1. Missing-context / abstention (primary refusal/gap in opening, not a minor trailing caveat)
    if any(marker in opening_comp for marker in _FULL_ABSTENTION_OPENING_MARKERS) or (
        "unavailable information" in low_comp
        and "supporting source" not in low_comp
        and "based on the provided" not in opening_comp
    ):
        return "missing_context_abstention", review_reasons

    # 2. Cross-project knowledge (explicit multi-project or past-to-current scenario transfer)
    named_projects = {
        m.group(0).lower().strip("\"'") for m in _PROJECT_NAME_RE.finditer(low_prompt)
    }
    has_current_scenario = "current scenario:" in low_prompt
    if (
        len(named_projects) >= 2
        or any(marker in low_prompt for marker in _CROSS_PROJECT_MARKERS)
        or (has_current_scenario and bool(named_projects))
        or ("decision log:" in low_ctx and any(k in low_prompt for k in ("new suite", "prototype", "should we use")))
    ):
        if any(m in low_ctx for m in _CONFLICT_MARKERS) and len(named_projects) < 2:
            review_reasons.append("cross_project_overlaps_with_conflict_language")
        return "cross_project_knowledge", review_reasons

    # 3. Policy or configuration conflicts / superseding standards
    has_year_shift = bool(_YEAR_TRANSITION_RE.search(low_ctx)) and any(
        w in low_ctx for w in ("standard", "policy", "guideline", "style", "layer", "org chart", "required")
    )
    if (
        any(marker in low_ctx for marker in _CONFLICT_MARKERS)
        or has_year_shift
        or ("policy" in low_ctx and any(m in low_prompt for m in ("conflict", "contradict", "exception", "waiver")))
    ):
        review_reasons.append("single_row_conflict_requires_pair_verification")
        return "policy_or_configuration_conflicts", review_reasons

    # 4. Historical decisions
    if any(marker in low_ctx for marker in _DECISION_MARKERS):
        if not _ISO_DATE_RE.search(sections.extracted_context):
            review_reasons.append("missing_explicit_iso_date")
        return "historical_decisions", review_reasons

    # 5. Context-grounded QA
    return "context_grounded_qa", review_reasons


def _build_provenance(row_index: int, enhanced_prompt: str, enhanced_completion: str) -> dict[str, Any]:
    raw_digest = hashlib.sha256(
        f"{enhanced_prompt}\n---\n{enhanced_completion}".encode("utf-8")
    ).hexdigest()
    return {
        "is_synthetic": True,
        "provenance_label": SYNTHETIC_PROVENANCE_LABEL,
        "dataset_name": DATASET_NAME,
        "dataset_id": DATASET_ID,
        "source_file": "backend/eval_data/org_memory_assistant.jsonl",
        "row_index": row_index,
        "row_sha256": raw_digest,
        "do_not_treat_as_real_org_fact": True,
    }


def analyze_dataset(jsonl_path: Path) -> dict[str, Any]:
    """Inspect every row in the JSONL file and return structured analysis and parsed records."""
    raw_bytes = jsonl_path.read_bytes()
    source_sha256 = hashlib.sha256(raw_bytes).hexdigest()
    lines = raw_bytes.decode("utf-8").splitlines()

    malformed_rows: list[dict[str, Any]] = []
    incomplete_rows: list[dict[str, Any]] = []
    duplicate_rows: list[dict[str, Any]] = []
    category_counts: Counter[str] = Counter()
    category_samples: dict[str, list[dict[str, Any]]] = {c: [] for c in CATEGORIES}
    parsed_records: list[dict[str, Any]] = []

    seen_prompts: dict[str, int] = {}

    for idx, line in enumerate(lines):
        if not line.strip():
            malformed_rows.append({"row_index": idx, "reason": "blank_line"})
            continue

        try:
            obj = json.loads(line)
        except json.JSONDecodeError as exc:
            malformed_rows.append({"row_index": idx, "reason": f"invalid_json: {exc}"})
            continue

        if not isinstance(obj, dict):
            malformed_rows.append({"row_index": idx, "reason": "json_row_not_object"})
            continue

        ep = obj.get("enhanced_prompt")
        ec = obj.get("enhanced_completion")
        if not isinstance(ep, str) or not isinstance(ec, str):
            malformed_rows.append({"row_index": idx, "reason": "missing_or_non_string_fields"})
            continue

        clean_prompt = ep.strip()
        clean_completion = ec.strip()
        if not clean_prompt or not clean_completion:
            incomplete_rows.append({"row_index": idx, "reason": "empty_prompt_or_completion"})
            continue

        norm_prompt = " ".join(clean_prompt.lower().split())
        is_duplicate = norm_prompt in seen_prompts
        dup_of = seen_prompts.get(norm_prompt)
        if not is_duplicate:
            seen_prompts[norm_prompt] = idx
        else:
            duplicate_rows.append({"row_index": idx, "duplicate_of_row": dup_of})

        sections = extract_prompt_sections(clean_prompt)
        category, review_reasons = classify_row(sections, clean_prompt, clean_completion)

        if len(clean_prompt) < 60 or len(clean_completion) < 80:
            incomplete_rows.append({"row_index": idx, "reason": "short_text_below_threshold"})
            review_reasons.append("short_text_below_threshold")

        if is_duplicate:
            review_reasons.append(f"duplicate_of_row_{dup_of}")

        category_counts[category] += 1
        sample_id = f"adaption_orgmem_row_{idx:04d}"
        if len(category_samples[category]) < 5:
            category_samples[category].append(
                {
                    "row_index": idx,
                    "sample_id": sample_id,
                    "question_preview": (sections.test_question or clean_prompt)[:120],
                }
            )

        parsed_records.append(
            {
                "row_index": idx,
                "sample_id": sample_id,
                "category": category,
                "extracted_context": sections.extracted_context,
                "test_question": sections.test_question,
                "expected_answer": clean_completion,
                "source_provenance": _build_provenance(idx, clean_prompt, clean_completion),
                "needs_manual_review": bool(review_reasons),
                "review_reasons": sorted(set(review_reasons)),
            }
        )

    manual_review_count = sum(1 for r in parsed_records if r["needs_manual_review"])
    report = {
        "provenance_notice": SYNTHETIC_PROVENANCE_LABEL,
        "dataset_name": DATASET_NAME,
        "dataset_id": DATASET_ID,
        "source_file": "backend/eval_data/org_memory_assistant.jsonl",
        "source_jsonl_sha256": source_sha256,
        "total_lines": len(lines),
        "valid_parsed_rows": len(parsed_records),
        "quality_checks": {
            "malformed_count": len(malformed_rows),
            "incomplete_count": len(incomplete_rows),
            "duplicate_count": len(duplicate_rows),
            "manual_review_flagged_count": manual_review_count,
            "malformed_rows": malformed_rows[:25],
            "incomplete_rows": incomplete_rows[:25],
            "duplicate_rows": duplicate_rows[:25],
        },
        "category_counts": {cat: category_counts.get(cat, 0) for cat in CATEGORIES},
        "category_samples": category_samples,
    }
    return {"report": report, "records": parsed_records}


def build_curated_manifest(
    analysis: dict[str, Any],
    *,
    per_category_limit: int = 15,
) -> dict[str, Any]:
    """Select a stratified, provenance-tagged curated manifest across all categories."""
    report = analysis["report"]
    records = analysis["records"]

    selected: list[dict[str, Any]] = []
    for category in CATEGORIES:
        bucket = [r for r in records if r["category"] == category]
        # Prioritize cleanly extracted rows first, while still retaining flagged examples if needed.
        clean_first = sorted(
            bucket,
            key=lambda r: (
                "context_without_clear_question_separator" in r["review_reasons"],
                r["needs_manual_review"],
                r["row_index"],
            ),
        )
        selected.extend(clean_first[:per_category_limit])

    selected.sort(key=lambda r: r["row_index"])
    curated_counts = Counter(r["category"] for r in selected)
    manual_review_in_manifest = sum(1 for r in selected if r["needs_manual_review"])

    return {
        "manifest_version": "1.0.0",
        "provenance_notice": SYNTHETIC_PROVENANCE_LABEL,
        "do_not_treat_as_real_org_fact": True,
        "dataset_name": DATASET_NAME,
        "dataset_id": DATASET_ID,
        "source_jsonl_sha256": report["source_jsonl_sha256"],
        "total_source_rows": report["total_lines"],
        "curated_count": len(selected),
        "manual_review_count": manual_review_in_manifest,
        "category_counts": {cat: curated_counts.get(cat, 0) for cat in CATEGORIES},
        "records": selected,
    }


def render_markdown_report(report: dict[str, Any], manifest: dict[str, Any]) -> str:
    """Render human-readable Markdown analysis report."""
    q = report["quality_checks"]
    lines = [
        "# Adaption Dataset Analysis Report (`org_memory_assistant`)",
        "",
        f"- **Provenance:** `{report['provenance_notice']}` (Synthetic data — do not treat as genuine organizational facts)",
        f"- **Dataset ID:** `{report['dataset_id']}`",
        f"- **Source File:** `{report['source_file']}`",
        f"- **Source SHA-256:** `{report['source_jsonl_sha256']}`",
        f"- **Total Rows:** `{report['total_lines']}` (Valid parsed: `{report['valid_parsed_rows']}`)",
        "",
        "## Data Quality Summary",
        f"- **Malformed rows:** `{q['malformed_count']}`",
        f"- **Incomplete / short rows:** `{q['incomplete_count']}`",
        f"- **Duplicate rows:** `{q['duplicate_count']}`",
        f"- **Records flagged for manual review:** `{q['manual_review_flagged_count']}`",
        "",
        "## Full Dataset Category Counts (1,000 Rows)",
        "| Category | Total Rows | Curated in Manifest | Sample Row IDs |",
        "| --- | ---: | ---: | --- |",
    ]
    for cat in CATEGORIES:
        samples = ", ".join(s["sample_id"] for s in report["category_samples"].get(cat, []))
        lines.append(
            f"| `{cat}` | {report['category_counts'].get(cat, 0)} | "
            f"{manifest['category_counts'].get(cat, 0)} | {samples} |"
        )
    lines.extend(
        [
            "",
            "## Curated Evaluation Manifest",
            f"- **Curated record count:** `{manifest['curated_count']}`",
            f"- **Flagged for manual review in manifest:** `{manifest['manual_review_count']}`",
        ]
    )
    return "\n".join(lines) + "\n"


def run_offline_preparation(
    dataset_path: Path = DEFAULT_DATASET_PATH,
    report_json_path: Path = DEFAULT_REPORT_JSON_PATH,
    report_md_path: Path = DEFAULT_REPORT_MD_PATH,
    manifest_path: Path = DEFAULT_MANIFEST_PATH,
    per_category_limit: int = 15,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Run full offline analysis and write report + manifest files without altering source JSONL."""
    analysis = analyze_dataset(dataset_path)
    manifest = build_curated_manifest(analysis, per_category_limit=per_category_limit)
    report = analysis["report"]

    report_json_path.parent.mkdir(parents=True, exist_ok=True)
    report_json_path.write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    report_md_path.write_text(render_markdown_report(report, manifest), encoding="utf-8")
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    return report, manifest


if __name__ == "__main__":
    rep, man = run_offline_preparation()
    print(json.dumps({"report": rep, "manifest_summary": {k: v for k, v in man.items() if k != "records"}}, indent=2))
