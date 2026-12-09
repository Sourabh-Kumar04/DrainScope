# Data-driven feature ablation & spatial quadrant cross-validation scorecard.

import csv
import json
import math
from pathlib import Path
from app.schemas import AblationReport, AblationRow, SpatialBlockFold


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


def _score_ranking(cells: list[dict], score_key: str) -> tuple[float, float, float]:
    ordered = sorted(cells, key=lambda c: -float(c[score_key]))
    n_total = len(ordered)
    n_pos = sum(int(c["pos"]) for c in ordered)
    if n_total == 0 or n_pos == 0:
        return (0.0, 0.0, 0.0)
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
    hr10 = sum(int(c["pos"]) for c in ordered[:top10_n]) / n_pos
    lift10 = hr10 / 0.10
    return (round(roc_auc, 3), round(pr_auc, 3), round(lift10, 2))


def compute_ablation_report(data_dir: Path, slug: str) -> AblationReport:
    h3_path = data_dir / f"{slug}_h3_scores.geojson"
    inc_path = data_dir / f"{slug}_incidents.csv"

    if not h3_path.exists() or not inc_path.exists():
        return AblationReport(
            catchment_slug=slug,
            baseline_roc_auc=0.0,
            baseline_pr_auc=0.0,
            baseline_lift_10_pct=0.0,
            incident_count=0,
            total_cells=0,
            ablations=[],
            spatial_blocks=[],
            notes="H3 GeoJSON or incident CSV missing for ablation evaluation.",
        )

    h3_fc = json.loads(h3_path.read_text(encoding="utf-8"))
    cells: list[dict] = []
    for hf in h3_fc.get("features", []):
        hp = hf.get("properties") or {}
        clng, clat = _geom_centroid(hf.get("geometry") or {})
        wsi = float(hp.get("wsi_score", 0.0))
        twi_n = min(1.0, max(0.0, (float(hp.get("twi_p90", 8.0)) - 6.0) / 10.0))
        sink_n = min(1.0, max(0.0, float(hp.get("sink_max_m", 0.0)) / 1.5))
        terrain_term = 0.35 * (0.6 * twi_n + 0.4 * sink_n)
        imp_term = 0.25 * min(1.0, max(0.0, float(hp.get("impervious_pct", 50.0)) / 100.0))
        drain_term = 0.25 * min(1.0, max(0.0, float(hp.get("nearest_drain_m", 300.0)) / 800.0))
        trap_term = 0.15 * (1.0 if bool(hp.get("underpass_trap", False)) else 0.0)

        cells.append({
            "h3_id": hp.get("h3_id"),
            "lat": clat,
            "lng": clng,
            "pos": 0,
            "full_wsi": wsi,
            "no_terrain": max(0.0, wsi - terrain_term),
            "no_impervious": max(0.0, wsi - imp_term),
            "no_drain_gap": max(0.0, wsi - drain_term),
            "no_underpass": max(0.0, wsi - trap_term),
        })

    inc_count = 0
    with inc_path.open("r", encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            rlat = float(row.get("lat") or row.get("latitude") or 0.0)
            rlng = float(row.get("lng") or row.get("lon") or row.get("longitude") or 0.0)
            if 28.51 <= rlat <= 28.62 and 77.18 <= rlng <= 77.29 and cells:
                inc_count += 1
                nearest = min(cells, key=lambda c: _haversine_m(rlat, rlng, c["lat"], c["lng"]))
                if _haversine_m(rlat, rlng, nearest["lat"], nearest["lng"]) <= 350.0:
                    nearest["pos"] = 1

    base_roc, base_pr, base_lift = _score_ranking(cells, "full_wsi")

    ablation_specs = [
        ("no_impervious", "Impervious Surface Runoff (ESA WorldCover 10m)", "0.25"),
        ("no_terrain", "DEM Depression & TWI Pooling (Copernicus GLO-30)", "0.35"),
        ("no_drain_gap", "OSM Trunk Drain Proximity Deficit", "0.25"),
        ("no_underpass", "Sunken Road Underpass Trap Flag", "0.15"),
    ]
    rows: list[AblationRow] = []
    for key, label, weight_str in ablation_specs:
        ab_roc, _, ab_lift = _score_ranking(cells, key)
        rows.append(
            AblationRow(
                removed_factor=label,
                nominal_weight=weight_str,
                ablated_roc_auc=ab_roc,
                delta_roc_auc=round(ab_roc - base_roc, 3),
                ablated_lift_10_pct=ab_lift,
                delta_lift_10_pct=round(ab_lift - base_lift, 2),
            )
        )

    med_lat = sorted(c["lat"] for c in cells)[len(cells) // 2] if cells else 28.562
    med_lng = sorted(c["lng"] for c in cells)[len(cells) // 2] if cells else 77.232
    quadrants = [
        ("North-West (Safdarjung / Lodhi)", [c for c in cells if c["lat"] >= med_lat and c["lng"] < med_lng]),
        ("North-East (Lajpat / Nizamuddin)", [c for c in cells if c["lat"] >= med_lat and c["lng"] >= med_lng]),
        ("South-West (Hauz Khas / Malviya)", [c for c in cells if c["lat"] < med_lat and c["lng"] < med_lng]),
        ("South-East (GK / Kalkaji / Ashram)", [c for c in cells if c["lat"] < med_lat and c["lng"] >= med_lng]),
    ]
    blocks: list[SpatialBlockFold] = []
    for q_name, subset in quadrants:
        q_roc, _, q_lift = _score_ranking(subset, "full_wsi")
        blocks.append(
            SpatialBlockFold(
                quadrant=q_name,
                cell_count=len(subset),
                positive_cells=sum(int(c["pos"]) for c in subset),
                roc_auc=q_roc,
                lift_top_10_pct=q_lift,
            )
        )

    return AblationReport(
        catchment_slug=slug,
        baseline_roc_auc=base_roc,
        baseline_pr_auc=base_pr,
        baseline_lift_10_pct=base_lift,
        incident_count=inc_count,
        total_cells=len(cells),
        ablations=rows,
        spatial_blocks=blocks,
        notes=(
            f"Leave-one-factor-out sensitivity and 4-quadrant spatial block check evaluated across "
            f"{len(cells)} H3 Res-9 cells and {inc_count} South Delhi waterlogging records."
        ),
    )
