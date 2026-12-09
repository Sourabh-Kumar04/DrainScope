# Empirical WSI weight calibration & sensitivity evaluation against historical + field incidents.

import csv
import json
import math
from pathlib import Path
from app.schemas import CalibrateWeightsRequest, CalibrateWeightsResponse


def _haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _geom_centroid(geom: dict) -> tuple[float, float]:
    gtype = geom.get("type", "")
    coords = geom.get("coordinates", [])
    pts: list[tuple[float, float]] = []
    if gtype == "Point" and len(coords) >= 2:
        pts.append((float(coords[0]), float(coords[1])))
    elif gtype == "Polygon" and coords:
        pts.extend((float(c[0]), float(c[1])) for c in coords[0])
    elif gtype == "MultiPolygon" and coords:
        for poly in coords:
            if poly and poly[0]:
                pts.extend((float(c[0]), float(c[1])) for c in poly[0])
    if not pts:
        return (77.232, 28.562)
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))


def _eval_metrics(cells: list[dict], key: str) -> tuple[float, float, float, float]:
    ordered = sorted(cells, key=lambda c: -float(c[key]))
    n_total = len(ordered)
    n_pos = sum(int(c["pos"]) for c in ordered)
    if n_total == 0 or n_pos == 0:
        return (0.0, 0.0, 0.0, 0.0)
    n_neg = max(1, n_total - n_pos)

    tps = 0
    fps = 0
    prev_tpr = 0.0
    prev_fpr = 0.0
    roc_auc = 0.0
    pr_sum = 0.0
    for rank, c in enumerate(ordered, start=1):
        if c["pos"] == 1:
            tps += 1
            pr_sum += tps / rank
        else:
            fps += 1
        tpr = tps / n_pos
        fpr = fps / n_neg
        roc_auc += 0.5 * (tpr + prev_tpr) * (fpr - prev_fpr)
        prev_tpr, prev_fpr = tpr, fpr

    pr_auc = pr_sum / n_pos
    top10_n = max(1, round(0.10 * n_total))
    top20_n = max(1, round(0.20 * n_total))
    hr10 = sum(int(c["pos"]) for c in ordered[:top10_n]) / n_pos
    hr20 = sum(int(c["pos"]) for c in ordered[:top20_n]) / n_pos
    lift10 = hr10 / 0.10
    return (round(roc_auc, 3), round(pr_auc, 3), round(lift10, 2), round(100.0 * hr20, 1))


def evaluate_calibrated_weights(
    data_dir: Path,
    slug: str,
    req: CalibrateWeightsRequest,
    extra_points: list[tuple[float, float]] | None = None,
) -> CalibrateWeightsResponse:
    total_w = req.w_terrain + req.w_impervious + req.w_drain_gap + req.w_underpass
    if total_w <= 0:
        raise ValueError("Sum of feature weights must be greater than zero.")

    nw_terrain = req.w_terrain / total_w
    nw_imp = req.w_impervious / total_w
    nw_drain = req.w_drain_gap / total_w
    nw_trap = req.w_underpass / total_w

    h3_path = data_dir / f"{slug}_h3_scores.geojson"
    inc_path = data_dir / f"{slug}_incidents.csv"
    if not h3_path.exists():
        raise FileNotFoundError(f"Missing H3 scores GeoJSON for '{slug}'")

    h3_fc = json.loads(h3_path.read_text(encoding="utf-8"))
    cells: list[dict] = []
    for hf in h3_fc.get("features", []):
        hp = hf.get("properties") or {}
        clng, clat = _geom_centroid(hf.get("geometry") or {})
        base_wsi = float(hp.get("wsi_score", 0.0))
        twi_n = min(1.0, max(0.0, (float(hp.get("twi_p90", 8.0)) - 6.0) / 10.0))
        sink_n = min(1.0, max(0.0, float(hp.get("sink_max_m", 0.0)) / 1.5))
        f_terrain = 0.6 * twi_n + 0.4 * sink_n
        f_imp = min(1.0, max(0.0, float(hp.get("impervious_pct", 50.0)) / 100.0))
        f_drain = min(1.0, max(0.0, float(hp.get("nearest_drain_m", 300.0)) / 800.0))
        f_trap = 1.0 if bool(hp.get("underpass_trap", False)) else 0.0

        cal_score = (
            nw_terrain * f_terrain
            + nw_imp * f_imp
            + nw_drain * f_drain
            + nw_trap * f_trap
        )
        cells.append({
            "lat": clat,
            "lng": clng,
            "pos": 0,
            "base_wsi": base_wsi,
            "cal_score": cal_score,
        })

    incident_pts: list[tuple[float, float]] = []
    if inc_path.exists():
        with inc_path.open("r", encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            for row in reader:
                rlat = float(row.get("lat") or row.get("latitude") or 0.0)
                rlng = float(row.get("lng") or row.get("lon") or row.get("longitude") or 0.0)
                if 28.51 <= rlat <= 28.62 and 77.18 <= rlng <= 77.29:
                    incident_pts.append((rlat, rlng))

    if extra_points:
        for rlat, rlng in extra_points:
            if 28.51 <= rlat <= 28.62 and 77.18 <= rlng <= 77.29:
                incident_pts.append((rlat, rlng))

    for rlat, rlng in incident_pts:
        if cells:
            nearest = min(cells, key=lambda c: _haversine_m(rlat, rlng, c["lat"], c["lng"]))
            if _haversine_m(rlat, rlng, nearest["lat"], nearest["lng"]) <= 350.0:
                nearest["pos"] = 1

    base_roc, _, base_lift, _ = _eval_metrics(cells, "base_wsi")
    cal_roc, cal_pr, cal_lift, cal_hr20 = _eval_metrics(cells, "cal_score")

    return CalibrateWeightsResponse(
        catchment_slug=slug,
        normalized_weights={
            "terrain": round(nw_terrain, 3),
            "impervious": round(nw_imp, 3),
            "drain_gap": round(nw_drain, 3),
            "underpass": round(nw_trap, 3),
        },
        baseline_roc_auc=base_roc,
        calibrated_roc_auc=cal_roc,
        delta_roc_auc=round(cal_roc - base_roc, 3),
        calibrated_pr_auc=cal_pr,
        baseline_lift_10_pct=base_lift,
        calibrated_lift_10_pct=cal_lift,
        hit_rate_top_20_pct=cal_hr20,
        incident_count=len(incident_pts),
        total_cells=len(cells),
    )
