"""Evaluate completed human-review templates from extract_micro_drains.py."""

import argparse
import csv
import datetime
import hashlib
import json
from pathlib import Path

if __package__:
    from scripts.review_metrics import evaluate_review_rows
else:
    from review_metrics import evaluate_review_rows


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as source:
        return list(csv.DictReader(source))


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--frames", type=Path, required=True, help="Completed frame-presence review CSV")
    parser.add_argument("--candidates", type=Path, required=True, help="Completed candidate-condition review CSV")
    parser.add_argument("--out", type=Path, required=True, help="Output JSON report path")
    args = parser.parse_args()

    report = {
        "schema_version": 7,
        "evaluated_at_utc": datetime.datetime.now(datetime.UTC).isoformat(),
        "evaluation_design": "Human-reviewed frame presence and per-candidate condition labels, scoring each item once only when reviewers agree, with item-cluster bootstrap intervals for model metrics, raw pairwise agreement, and nominal Krippendorff alpha",
        "source_files": [
            {"path": str(path), "sha256": sha256_file(path)}
            for path in (args.frames, args.candidates)
        ],
        "metrics": evaluate_review_rows(read_rows(args.frames), read_rows(args.candidates)),
        "limitations": [
            "Frame-presence precision and recall evaluate whether a frame contains any drain, not box-level localization accuracy.",
            "Each frame contributes once to frame-presence performance; frames with conflicting reviewer presence labels are excluded from those metrics, while all reviews remain in inter-rater agreement.",
            "Candidate validity and condition metrics count each candidate once; candidates with needs_review or conflicting validity/condition labels are excluded from the applicable metrics.",
            "All reviewer decisions remain in the inter-rater agreement metrics; model metrics use only reviewer-consensus items.",
            "Nominal Krippendorff alpha is chance-corrected and supports unequal numbers of reviewers per item; it is not estimable when expected disagreement is zero or no items have multiple reviews.",
            "The 95% percentile bootstrap interval for alpha resamples multiply reviewed items as clusters, uses a deterministic seed derived from the review decisions, and is suppressed with fewer than 10 items or fewer than 80% defined replicates.",
            "Model metric intervals use a deterministic item-cluster percentile bootstrap; intervals are suppressed below 10 scored consensus items or when fewer than 80% of replicates define that metric. Undefined precision or recall replicates are not treated as zeros.",
            "Raw exact pairwise agreement is also reported as a descriptive companion statistic.",
            "Metrics reflect only the reviewed imagery sample and do not establish basin-wide performance unless the sample is representative.",
        ],
    }
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(f"Saved review evaluation -> {args.out}")


if __name__ == "__main__":
    main()
