import csv

import pytest

from scripts.extract_micro_drains import write_review_template
from scripts.review_metrics import evaluate_review_rows


def _frame(image_id: str, predicted: int, ground_truth: str, status: str = "ok") -> dict[str, str]:
    return {
        "image_id": image_id,
        "model_status": status,
        "prediction_count": str(predicted),
        "ground_truth_drain_present": ground_truth,
        "reviewer": "reviewer-1" if status == "ok" else "",
        "reviewed_at_utc": "2026-12-12T12:00:00Z" if status == "ok" else "",
    }


def _candidate(candidate_id: str, image_id: str, predicted: str, truth: str) -> dict[str, str]:
    return {
        "candidate_id": candidate_id,
        "image_id": image_id,
        "predicted_condition": predicted,
        "review_label": truth,
        "reviewer": "reviewer-1",
        "reviewed_at_utc": "2026-12-12T12:00:00Z",
    }


def test_review_metrics_report_frame_detection_condition_and_uncertainty():
    frames = [
        _frame("frame-1", 3, "yes"),
        _frame("frame-2", 1, "no"),
        _frame("frame-3", 0, "yes"),
        _frame("frame-failed", 0, "", status="error"),
    ]
    candidates = [
        _candidate("c1", "frame-1", "silted", "silted"),
        _candidate("c2", "frame-1", "blocked", "clear"),
        _candidate("c3", "frame-2", "blocked", "non_drain"),
        _candidate("c4", "frame-1", "needs_review", "needs_review"),
    ]

    report = evaluate_review_rows(frames, candidates)

    detection = report["frame_presence_detection"]
    assert (detection["true_positive"], detection["false_positive"], detection["false_negative"]) == (1, 1, 1)
    assert detection["precision"] == detection["recall"] == 0.5
    assert detection["frames_excluded_after_scan_error"] == 1
    assert report["candidate_validity"]["precision_over_determinate_reviews"] == pytest.approx(2 / 3, abs=0.0001)
    assert report["candidate_validity"]["uncertain_candidates"] == 1
    assert report["condition_classification"]["classes"]["silted"]["recall"] == 1.0
    assert report["condition_classification"]["classes"]["clear"]["recall"] == 0.0


def test_incomplete_review_is_not_reported_as_performance():
    frames = [_frame("frame-1", 1, "")]
    with pytest.raises(ValueError, match="needs ground_truth_drain_present"):
        evaluate_review_rows(frames, [])


def test_review_template_writes_headers_and_blank_review_fields(tmp_path):
    path = tmp_path / "review.csv"
    write_review_template(path, ("image_id", "ground_truth_drain_present"), [{"image_id": "123"}])

    with path.open(encoding="utf-8", newline="") as source:
        row = next(csv.DictReader(source))
    assert row == {"image_id": "123", "ground_truth_drain_present": ""}
