"""Evaluate human labels collected from micro-drain review CSV templates."""

import hashlib
import random
from collections import Counter
from datetime import datetime, timedelta
from typing import Any

CONDITION_LABELS = ("clear", "silted", "blocked")
REVIEW_LABELS = (*CONDITION_LABELS, "non_drain", "needs_review")
ALPHA_BOOTSTRAP_ITERATIONS = 1000
ALPHA_BOOTSTRAP_MIN_ITEMS = 10
ALPHA_BOOTSTRAP_MIN_VALID_FRACTION = 0.8
METRIC_BOOTSTRAP_ITERATIONS = 1000
METRIC_BOOTSTRAP_MIN_ITEMS = 10
METRIC_BOOTSTRAP_MIN_VALID_FRACTION = 0.8
FRAME_PREDICTION_FIELDS = (
    "model_status",
    "prediction_count",
    "detector_model",
    "depth_model",
    "condition_method",
    "box_threshold",
    "text_threshold",
)


def _validate_review_metadata(item: str, row: dict[str, str]) -> str:
    reviewer = row.get("reviewer", "").strip()
    reviewed_at = row.get("reviewed_at_utc", "").strip()
    if not reviewer or not reviewed_at:
        raise ValueError(f"Item {item} needs reviewer and reviewed_at_utc metadata.")
    try:
        timestamp = datetime.fromisoformat(reviewed_at)
    except ValueError as exc:
        raise ValueError(f"Item {item} has an invalid reviewed_at_utc timestamp.") from exc
    if timestamp.tzinfo is None or timestamp.utcoffset() != timedelta(0):
        raise ValueError(f"Item {item} reviewed_at_utc must be normalized to UTC.")
    return reviewer


def _nominal_alpha(
    item_reviews: list[list[str]], labels: tuple[str, ...]
) -> tuple[float | None, str | None]:
    coincidences: Counter[tuple[str, str]] = Counter()
    for ratings in item_reviews:
        if len(ratings) < 2:
            continue
        category_counts = Counter(ratings)
        divisor = len(ratings) - 1
        for first in labels:
            for second in labels:
                ordered_pairs = category_counts[first] * (
                    category_counts[second] - int(first == second)
                )
                if ordered_pairs:
                    coincidences[(first, second)] += ordered_pairs / divisor

    total_coincidences = sum(coincidences.values())
    if not total_coincidences:
        return None, "no_multiply_reviewed_items"

    observed_disagreement = sum(
        count
        for (first, second), count in coincidences.items()
        if first != second
    ) / total_coincidences
    marginals = {
        label: sum(
            count
            for (first, _), count in coincidences.items()
            if first == label
        )
        for label in labels
    }
    expected_disagreement = (
        1.0
        - sum(count * (count - 1) for count in marginals.values())
        / (total_coincidences * (total_coincidences - 1))
        if total_coincidences > 1
        else 0.0
    )
    if expected_disagreement <= 0:
        return None, "zero_expected_disagreement"
    return 1.0 - observed_disagreement / expected_disagreement, None


def _percentile(sorted_values: list[float], probability: float) -> float:
    position = (len(sorted_values) - 1) * probability
    lower = int(position)
    upper = min(lower + 1, len(sorted_values) - 1)
    fraction = position - lower
    return sorted_values[lower] * (1 - fraction) + sorted_values[upper] * fraction


def _binary_summary(tp: int, fp: int, fn: int, tn: int) -> dict[str, Any]:
    precision = tp / (tp + fp) if tp + fp else 0.0
    recall = tp / (tp + fn) if tp + fn else 0.0
    return {
        "true_positive": tp,
        "false_positive": fp,
        "false_negative": fn,
        "true_negative": tn,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round((2 * precision * recall / (precision + recall)) if precision + recall else 0.0, 4),
    }


def _one_vs_rest_metrics(
    counts: Counter[tuple[str, str]], positive_label: str
) -> dict[str, float | None]:
    tp = counts[(positive_label, positive_label)]
    fp = sum(
        count
        for (actual, predicted), count in counts.items()
        if actual != positive_label and predicted == positive_label
    )
    fn = sum(
        count
        for (actual, predicted), count in counts.items()
        if actual == positive_label and predicted != positive_label
    )
    precision = tp / (tp + fp) if tp + fp else None
    recall = tp / (tp + fn) if tp + fn else None
    if precision is None or recall is None:
        f1 = None
    elif precision + recall:
        f1 = 2 * precision * recall / (precision + recall)
    else:
        f1 = 0.0
    return {"precision": precision, "recall": recall, "f1": f1}


def _item_bootstrap_intervals(
    scored_items: list[tuple[str, str, str]],
    labels: tuple[str, ...],
    metrics: tuple[str, ...],
) -> dict[str, Any]:
    canonical_items = sorted(scored_items)
    item_count = len(canonical_items)
    seed_material = "\n".join(
        f"{item}|{actual}|{predicted}" for item, actual, predicted in canonical_items
    )
    seed = int.from_bytes(
        hashlib.sha256(seed_material.encode("utf-8")).digest()[:8], "big"
    )
    result: dict[str, Any] = {
        "items": item_count,
        "method": "item_cluster_percentile",
        "iterations": METRIC_BOOTSTRAP_ITERATIONS,
        "seed": seed,
    }
    empty_intervals = {metric: None for metric in metrics}
    empty_statuses = {metric: "not_estimable" for metric in metrics}
    empty_reasons = {metric: "fewer_than_10_scored_items" for metric in metrics}
    if item_count < METRIC_BOOTSTRAP_MIN_ITEMS:
        result.update(
            {
                "status": "not_estimable",
                "reason": "fewer_than_10_scored_items",
                "valid_iterations": 0,
                "classes": {label: dict(empty_intervals) for label in labels},
                "metric_status": {label: dict(empty_statuses) for label in labels},
                "metric_reasons": {label: dict(empty_reasons) for label in labels},
            }
        )
        return result

    generator = random.Random(seed)
    samples: dict[str, dict[str, list[float]]] = {
        label: {metric: [] for metric in metrics} for label in labels
    }
    for _ in range(METRIC_BOOTSTRAP_ITERATIONS):
        sample = [
            canonical_items[generator.randrange(item_count)]
            for _ in range(item_count)
        ]
        confusion = Counter((actual, predicted) for _, actual, predicted in sample)
        for label in labels:
            values = _one_vs_rest_metrics(confusion, label)
            for metric in metrics:
                if values[metric] is not None:
                    samples[label][metric].append(values[metric])

    minimum_valid = int(
        METRIC_BOOTSTRAP_ITERATIONS * METRIC_BOOTSTRAP_MIN_VALID_FRACTION
    )
    overall_counts = Counter(
        (actual, predicted) for _, actual, predicted in canonical_items
    )
    intervals: dict[str, dict[str, Any]] = {}
    metric_status: dict[str, dict[str, str]] = {}
    metric_reasons: dict[str, dict[str, str | None]] = {}
    for label, class_samples in samples.items():
        intervals[label] = {}
        metric_status[label] = {}
        metric_reasons[label] = {}
        overall_values = _one_vs_rest_metrics(overall_counts, label)
        for metric, values in class_samples.items():
            if overall_values[metric] is None:
                intervals[label][metric] = None
                metric_status[label][metric] = "not_estimable"
                metric_reasons[label][metric] = (
                    "no_positive_predictions"
                    if metric == "precision"
                    else "no_positive_reference_items"
                    if metric == "recall"
                    else "no_defined_precision_or_recall"
                )
                continue
            if len(values) < minimum_valid:
                intervals[label][metric] = None
                metric_status[label][metric] = "not_estimable"
                metric_reasons[label][metric] = "too_many_undefined_bootstrap_estimates"
                continue
            values.sort()
            intervals[label][metric] = [
                round(_percentile(values, 0.025), 4),
                round(_percentile(values, 0.975), 4),
            ]
            metric_status[label][metric] = "estimated"
            metric_reasons[label][metric] = None
    statuses = [status for per_class in metric_status.values() for status in per_class.values()]
    overall_status = (
        "estimated"
        if statuses and all(status == "estimated" for status in statuses)
        else "partially_estimable"
        if any(status == "estimated" for status in statuses)
        else "not_estimable"
    )
    valid_iterations = min(
        (len(values) for per_class in samples.values() for values in per_class.values()),
        default=0,
    )
    result.update(
        {
            "status": overall_status,
            "reason": None if overall_status == "estimated" else "some_metrics_not_estimable",
            "valid_iterations": valid_iterations,
            "classes": intervals,
            "metric_status": metric_status,
            "metric_reasons": metric_reasons,
        }
    )
    return result


def _reviewer_agreement(
    rows: list[dict[str, str]], item_key: str, label_key: str, labels: tuple[str, ...]
) -> dict[str, Any]:
    reviews: dict[str, dict[str, str]] = {}
    for row in rows:
        item = row[item_key].strip()
        reviewer = row["reviewer"].strip()
        label = row[label_key].strip().lower()
        reviewers = reviews.setdefault(item, {})
        if reviewer in reviewers:
            raise ValueError(f"Item {item} has more than one review from reviewer {reviewer}.")
        if label not in labels:
            raise ValueError(f"Item {item} has unsupported review label {label!r}.")
        reviewers[reviewer] = label

    comparisons = agreements = multi_reviewed = 0
    for reviewers in reviews.values():
        decisions = list(reviewers.values())
        if len(decisions) < 2:
            continue
        multi_reviewed += 1
        for i, first in enumerate(decisions):
            for second in decisions[i + 1 :]:
                comparisons += 1
                agreements += int(first == second)
    multiply_reviewed = [
        list(item_reviews.values())
        for item_reviews in reviews.values()
        if len(item_reviews) >= 2
    ]
    alpha, alpha_reason = _nominal_alpha(multiply_reviewed, labels)

    canonical_decisions = "\n".join(
        f"{item}|{reviewer}|{label}"
        for item, item_reviews in sorted(reviews.items())
        for reviewer, label in sorted(item_reviews.items())
    )
    random_seed = int.from_bytes(
        hashlib.sha256(canonical_decisions.encode("utf-8")).digest()[:8], "big"
    )
    bootstrap_alphas: list[float] = []
    if len(multiply_reviewed) >= ALPHA_BOOTSTRAP_MIN_ITEMS:
        generator = random.Random(random_seed)
        for _ in range(ALPHA_BOOTSTRAP_ITERATIONS):
            resampled_items = [
                multiply_reviewed[generator.randrange(len(multiply_reviewed))]
                for _ in multiply_reviewed
            ]
            estimate, _ = _nominal_alpha(resampled_items, labels)
            if estimate is not None:
                bootstrap_alphas.append(estimate)
    minimum_valid_bootstraps = int(
        ALPHA_BOOTSTRAP_ITERATIONS * ALPHA_BOOTSTRAP_MIN_VALID_FRACTION
    )
    if len(bootstrap_alphas) >= minimum_valid_bootstraps:
        bootstrap_alphas.sort()
        alpha_ci_95 = [
            round(_percentile(bootstrap_alphas, 0.025), 4),
            round(_percentile(bootstrap_alphas, 0.975), 4),
        ]
        alpha_ci_status = "estimated"
        alpha_ci_reason = None
    else:
        alpha_ci_95 = None
        alpha_ci_status = "not_estimable"
        alpha_ci_reason = (
            "fewer_than_10_multiply_reviewed_items"
            if len(multiply_reviewed) < ALPHA_BOOTSTRAP_MIN_ITEMS
            else "too_many_undefined_bootstrap_estimates"
        )

    return {
        "unique_items_reviewed": len(reviews),
        "review_decisions": sum(len(reviewers) for reviewers in reviews.values()),
        "items_reviewed_by_multiple_people": multi_reviewed,
        "within_item_reviewer_pairs_compared": comparisons,
        "exact_pairwise_agreement": round(agreements / comparisons, 4)
        if comparisons
        else None,
        "krippendorff_alpha_nominal": round(alpha, 4) if alpha is not None else None,
        "alpha_status": "estimated" if alpha is not None else "not_estimable",
        "alpha_reason": alpha_reason,
        "alpha_ci_95": alpha_ci_95,
        "alpha_ci_status": alpha_ci_status,
        "alpha_ci_reason": alpha_ci_reason,
        "bootstrap_method": "item_cluster_percentile",
        "bootstrap_iterations": ALPHA_BOOTSTRAP_ITERATIONS,
        "bootstrap_valid_iterations": len(bootstrap_alphas),
        "bootstrap_seed": random_seed,
        "multiply_reviewed_items_for_alpha": len(multiply_reviewed),
        "interpretation": (
            "Alpha uses nominal disagreement and supports unequal numbers of reviewers per item. "
            "Its percentile interval resamples multiply reviewed items as clusters. "
            "Fewer than ten such items or fewer than 80% defined bootstrap estimates suppress the interval."
        ),
    }


def evaluate_review_rows(
    frame_rows: list[dict[str, str]], candidate_rows: list[dict[str, str]]
) -> dict[str, Any]:
    frames: dict[str, dict[str, str]] = {}
    seen_frame_reviews: set[tuple[str, str]] = set()
    for row in frame_rows:
        image_id = row.get("image_id", "").strip()
        if not image_id:
            raise ValueError("Frame review rows must have non-empty image_id values.")
        existing = frames.get(image_id)
        if existing and any(
            existing.get(field) != row.get(field) for field in FRAME_PREDICTION_FIELDS
        ):
            raise ValueError(f"Frame {image_id} has conflicting prediction metadata across reviews.")
        frames.setdefault(image_id, row)
        if row.get("model_status") == "ok":
            reviewer = _validate_review_metadata(image_id, row)
            reviewer_key = (image_id, reviewer)
            if reviewer_key in seen_frame_reviews:
                raise ValueError(f"Frame {image_id} has more than one review from reviewer {reviewer}.")
            seen_frame_reviews.add(reviewer_key)

    usable_frames = [row for row in frame_rows if row.get("model_status") == "ok"]
    if not usable_frames:
        raise ValueError("No successfully scanned frames are available for evaluation.")

    tp = fp = fn = tn = 0
    frame_reviews_by_image: dict[str, list[dict[str, str]]] = {}
    for row in usable_frames:
        label = row.get("ground_truth_drain_present", "").strip().lower()
        if label not in {"yes", "no"}:
            raise ValueError(f"Frame {row['image_id']} needs ground_truth_drain_present=yes or no.")
        try:
            prediction_count = int(row.get("prediction_count", "0"))
        except ValueError as exc:
            raise ValueError(f"Frame {row['image_id']} has a non-integer prediction_count.") from exc
        if prediction_count < 0:
            raise ValueError(f"Frame {row['image_id']} has a negative prediction_count.")
        frame_reviews_by_image.setdefault(row["image_id"], []).append(row)

    scored_frames = 0
    review_decisions_scored = 0
    conflicting_review_frames = 0
    conflicting_review_decisions = 0
    scored_frame_items: list[tuple[str, str, str]] = []
    for image_id, reviews in frame_reviews_by_image.items():
        labels = {row["ground_truth_drain_present"].strip().lower() for row in reviews}
        if len(labels) != 1:
            conflicting_review_frames += 1
            conflicting_review_decisions += len(reviews)
            continue
        try:
            prediction_count = int(reviews[0].get("prediction_count", "0"))
        except ValueError as exc:
            raise ValueError(f"Frame {image_id} has a non-integer prediction_count.") from exc
        predicted = prediction_count > 0
        actual = next(iter(labels)) == "yes"
        tp += int(predicted and actual)
        fp += int(predicted and not actual)
        fn += int(not predicted and actual)
        tn += int(not predicted and not actual)
        scored_frame_items.append(
            (image_id, "yes" if actual else "no", "yes" if predicted else "no")
        )
        scored_frames += 1
        review_decisions_scored += len(reviews)

    candidate_confusion: dict[str, Counter[str]] = {
        label: Counter() for label in CONDITION_LABELS
    }
    accepted = rejected = uncertain = 0
    validity_disagreements = condition_disagreements = 0
    seen_candidate_reviews: set[tuple[str, str]] = set()
    candidate_predictions: dict[str, tuple[str, str, str, str]] = {}
    candidate_reviews: dict[str, list[dict[str, str]]] = {}
    candidate_counts_by_image: Counter[str] = Counter()
    scored_validity_items: list[tuple[str, str, str]] = []
    scored_condition_items: list[tuple[str, str, str]] = []
    for row in candidate_rows:
        candidate_id = row.get("candidate_id", "").strip()
        image_id = row.get("image_id", "").strip()
        if not candidate_id:
            raise ValueError("Candidate review rows must have non-empty candidate_id values.")
        reviewer = _validate_review_metadata(candidate_id, row)
        review_key = (candidate_id, reviewer)
        if review_key in seen_candidate_reviews:
            raise ValueError(f"Candidate {candidate_id} has more than one review from reviewer {reviewer}.")
        seen_candidate_reviews.add(review_key)
        if image_id not in frames:
            raise ValueError(f"Candidate {candidate_id} references unknown frame {image_id}.")
        if frames[image_id].get("model_status") != "ok":
            raise ValueError(f"Candidate {candidate_id} belongs to a frame that did not scan successfully.")
        prediction = (
            image_id,
            row.get("predicted_condition", "").strip().lower(),
            row.get("predicted_label", "").strip(),
            row.get("confidence", "").strip(),
        )
        if candidate_id in candidate_predictions and candidate_predictions[candidate_id] != prediction:
            raise ValueError(f"Candidate {candidate_id} has conflicting frame or prediction metadata across reviews.")
        if candidate_id not in candidate_predictions:
            candidate_counts_by_image[image_id] += 1
        candidate_predictions[candidate_id] = prediction
        truth = row.get("review_label", "").strip().lower()
        if truth not in REVIEW_LABELS:
            raise ValueError(f"Candidate {candidate_id} needs one of the supported review labels: {REVIEW_LABELS}.")
        predicted = row.get("predicted_condition", "").strip().lower()
        if predicted not in (*CONDITION_LABELS, "needs_review"):
            raise ValueError(f"Candidate {candidate_id} has unsupported predicted_condition {predicted!r}.")
        candidate_reviews.setdefault(candidate_id, []).append(row)

    for image_id, frame in frames.items():
        if frame.get("model_status") != "ok":
            continue
        expected_candidates = int(frame.get("prediction_count", "0"))
        reviewed_candidates = candidate_counts_by_image[image_id]
        if reviewed_candidates != expected_candidates:
            raise ValueError(
                f"Frame {image_id} declares {expected_candidates} detection(s) but has "
                f"{reviewed_candidates} candidate review row(s); candidate annotations are incomplete."
            )

    for candidate_id, reviews in candidate_reviews.items():
        labels = [row["review_label"].strip().lower() for row in reviews]
        if "needs_review" in labels:
            uncertain += 1
            continue
        validity_labels = {label != "non_drain" for label in labels}
        if len(validity_labels) > 1:
            validity_disagreements += 1
            continue
        if validity_labels == {False}:
            rejected += 1
            scored_validity_items.append((candidate_id, "false", "valid"))
            continue

        accepted += 1
        scored_validity_items.append((candidate_id, "valid", "valid"))
        condition_labels = set(labels)
        if len(condition_labels) > 1:
            condition_disagreements += 1
            continue
        truth = next(iter(condition_labels))
        predicted = candidate_predictions[candidate_id][1]
        candidate_confusion[truth][predicted] += 1
        scored_condition_items.append((candidate_id, truth, predicted))

    condition_metrics = {}
    for label in CONDITION_LABELS:
        true_positive = candidate_confusion[label][label]
        false_positive = sum(candidate_confusion[other][label] for other in CONDITION_LABELS if other != label)
        false_negative = sum(candidate_confusion[label][other] for other in (*CONDITION_LABELS, "needs_review") if other != label)
        condition_metrics[label] = {
            **_binary_summary(true_positive, false_positive, false_negative, 0),
            "support": true_positive + false_negative,
            "predicted_count": true_positive + false_positive,
        }

    frame_presence_ci = _item_bootstrap_intervals(
        scored_frame_items, ("yes", "no"), ("precision", "recall", "f1")
    )
    validity_ci = _item_bootstrap_intervals(
        scored_validity_items, ("valid",), ("precision",)
    )
    condition_ci = _item_bootstrap_intervals(
        scored_condition_items,
        CONDITION_LABELS,
        ("precision", "recall", "f1"),
    )

    return {
        "frame_presence_detection": {
            **_binary_summary(tp, fp, fn, tn),
            "confidence_intervals_95": frame_presence_ci["classes"]["yes"],
            "confidence_interval_status": frame_presence_ci["status"],
            "confidence_interval_reason": frame_presence_ci["reason"],
            "confidence_interval_items": frame_presence_ci["items"],
            "confidence_interval_iterations": frame_presence_ci["iterations"],
            "confidence_interval_valid_iterations": frame_presence_ci["valid_iterations"],
            "confidence_interval_seed": frame_presence_ci["seed"],
            "confidence_interval_method": frame_presence_ci["method"],
            "frames_evaluated": scored_frames,
            "review_decisions_evaluated": review_decisions_scored,
            "frames_excluded_for_reviewer_disagreement": conflicting_review_frames,
            "review_decisions_excluded_for_reviewer_disagreement": conflicting_review_decisions,
            "frames_excluded_after_scan_error": len(frames) - len({row["image_id"] for row in usable_frames}),
            "frame_reviews_excluded_after_scan_error": len(frame_rows) - len(usable_frames),
            "inter_rater_agreement": _reviewer_agreement(
                [row for row in usable_frames if row.get("ground_truth_drain_present", "").strip()],
                "image_id",
                "ground_truth_drain_present",
                ("yes", "no"),
            ),
        },
        "candidate_validity": {
            "predictions_reviewed": len(candidate_rows),
            "unique_candidates_reviewed": len(candidate_predictions),
            "valid_drain_candidates": accepted,
            "false_drain_candidates": rejected,
            "uncertain_candidates": uncertain,
            "validity_disagreement_candidates": validity_disagreements,
            "precision_over_determinate_candidates": round(accepted / (accepted + rejected), 4)
            if accepted + rejected
            else 0.0,
            "precision_over_determinate_reviews": round(accepted / (accepted + rejected), 4)
            if accepted + rejected
            else 0.0,
            "precision_over_determinate_reviews_deprecated": True,
            "precision_confidence_interval_95": validity_ci["classes"]["valid"]["precision"],
            "precision_confidence_interval_status": validity_ci["status"],
            "precision_confidence_interval_reason": validity_ci["reason"],
            "precision_confidence_interval_items": validity_ci["items"],
            "precision_confidence_interval_iterations": validity_ci["iterations"],
            "precision_confidence_interval_valid_iterations": validity_ci["valid_iterations"],
            "precision_confidence_interval_seed": validity_ci["seed"],
            "precision_confidence_interval_method": validity_ci["method"],
            "inter_rater_agreement": _reviewer_agreement(
                candidate_rows, "candidate_id", "review_label", REVIEW_LABELS
            ),
        },
        "condition_classification": {
            "evaluated_candidates": sum(sum(counts.values()) for counts in candidate_confusion.values()),
            "uncertain_candidates_excluded": uncertain,
            "condition_disagreement_candidates_excluded": condition_disagreements,
            "classes": condition_metrics,
            "class_confidence_intervals_95": condition_ci["classes"],
            "confidence_interval_status": condition_ci["status"],
            "confidence_interval_reason": condition_ci["reason"],
            "confidence_interval_items": condition_ci["items"],
            "confidence_interval_iterations": condition_ci["iterations"],
            "confidence_interval_valid_iterations": condition_ci["valid_iterations"],
            "confidence_interval_seed": condition_ci["seed"],
            "confidence_interval_method": condition_ci["method"],
            "confusion_matrix": {
                truth: {predicted: candidate_confusion[truth][predicted] for predicted in (*CONDITION_LABELS, "needs_review")}
                for truth in CONDITION_LABELS
            },
        },
    }
