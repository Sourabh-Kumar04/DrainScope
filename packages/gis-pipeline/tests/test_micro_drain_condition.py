import numpy as np

from scripts.extract_micro_drains import classify_condition


def test_puddle_label_does_not_claim_drain_is_blocked():
    crop = np.tile(np.arange(32, dtype=np.uint8), (24, 1))[:, :, None]
    crop = np.repeat(crop, 3, axis=2)
    condition, note, confidence = classify_condition("flooded road puddle", crop)
    assert condition == "needs_review"
    assert "do not establish" in note
    assert confidence == 0.0


def test_explicit_clog_label_is_a_candidate_and_carries_low_confidence():
    condition, note, confidence = classify_condition("clogged drain", np.zeros((20, 20, 3), dtype=np.uint8))
    assert condition == "blocked"
    assert "verify" in note
    assert confidence == 0.55
