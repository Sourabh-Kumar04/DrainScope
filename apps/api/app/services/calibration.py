from pathlib import Path

from app.schemas import CalibrateWeightsRequest, CalibrateWeightsResponse
from app.services.geo_metrics import (
    load_aoi_incidents,
    ranking_metrics,
    resolve_incidents_csv,
    tag_positive_cells,
)


def evaluate_calibrated_weights(
    data_dir: Path, slug: str, req: CalibrateWeightsRequest, extra_points: list[tuple[float, float]] | None = None
) -> CalibrateWeightsResponse:
    total_w = req.w_terrain + req.w_impervious + req.w_drain_gap + req.w_underpass
    if total_w <= 0:
        raise ValueError("Sum of feature weights must be greater than zero.")
    h3_path = data_dir / f"{slug}_h3_scores.geojson"
    if not h3_path.exists():
        raise FileNotFoundError(f"Missing H3 scores GeoJSON for '{slug}'")

    nw = {
        "terrain": req.w_terrain / total_w,
        "impervious": req.w_impervious / total_w,
        "drain_gap": req.w_drain_gap / total_w,
        "underpass": req.w_underpass / total_w,
    }
    pts = load_aoi_incidents(resolve_incidents_csv(data_dir, slug), extra_points)
    cells = tag_positive_cells(h3_path, pts)
    for c in cells:
        c["cal"] = (
            nw["terrain"] * c["f_terrain"]
            + nw["impervious"] * c["f_imp"]
            + nw["drain_gap"] * c["f_drain"]
            + nw["underpass"] * c["f_trap"]
        )

    base_roc, _, base_lift, _ = ranking_metrics(cells, "wsi")
    cal_roc, cal_pr, cal_lift, cal_hr20 = ranking_metrics(cells, "cal")
    return CalibrateWeightsResponse(
        catchment_slug=slug,
        normalized_weights={k: round(v, 3) for k, v in nw.items()},
        baseline_roc_auc=base_roc, calibrated_roc_auc=cal_roc, delta_roc_auc=round(cal_roc - base_roc, 3),
        calibrated_pr_auc=cal_pr, baseline_lift_10_pct=base_lift, calibrated_lift_10_pct=cal_lift,
        hit_rate_top_20_pct=cal_hr20, incident_count=len(pts), total_cells=len(cells),
    )
