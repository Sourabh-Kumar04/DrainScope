from pathlib import Path

from app.schemas import AblationReport, AblationRow, SpatialBlockFold
from app.services.geo_metrics import (
    load_aoi_incidents,
    ranking_metrics,
    tag_positive_cells,
)

ABLATION_SPECS = [
    ("f_imp", "Impervious Surface Runoff (ESA WorldCover 10m)", "0.25", 0.25),
    ("f_terrain", "DEM Depression & TWI Pooling (Copernicus GLO-30)", "0.35", 0.35),
    ("f_drain", "OSM Trunk Drain Proximity Deficit", "0.25", 0.25),
    ("f_trap", "Sunken Road Underpass Trap Flag", "0.15", 0.15),
]


def compute_ablation_report(data_dir: Path, slug: str) -> AblationReport:
    h3_path, inc_path = data_dir / f"{slug}_h3_scores.geojson", data_dir / f"{slug}_incidents.csv"
    if not h3_path.exists() or not inc_path.exists():
        return AblationReport(
            catchment_slug=slug, baseline_roc_auc=0.0, baseline_pr_auc=0.0, baseline_lift_10_pct=0.0,
            incident_count=0, total_cells=0, ablations=[], spatial_blocks=[],
            notes="H3 GeoJSON or incident CSV missing for ablation evaluation.",
        )
    pts = load_aoi_incidents(inc_path)
    cells = tag_positive_cells(h3_path, pts)
    for c in cells:
        for key, _, _, weight in ABLATION_SPECS:
            c[f"ab_{key}"] = max(0.0, c["wsi"] - weight * c[key])

    base_roc, base_pr, base_lift, _ = ranking_metrics(cells, "wsi")
    rows = []
    for key, label, weight_str, _ in ABLATION_SPECS:
        ab_roc, _, ab_lift, _ = ranking_metrics(cells, f"ab_{key}")
        rows.append(AblationRow(
            removed_factor=label, nominal_weight=weight_str,
            ablated_roc_auc=ab_roc, delta_roc_auc=round(ab_roc - base_roc, 3),
            ablated_lift_10_pct=ab_lift, delta_lift_10_pct=round(ab_lift - base_lift, 2),
        ))

    med_lat = sorted(c["lat"] for c in cells)[len(cells) // 2] if cells else 28.562
    med_lng = sorted(c["lng"] for c in cells)[len(cells) // 2] if cells else 77.232
    quads = [
        ("North-West (Safdarjung / Lodhi)", lambda c: c["lat"] >= med_lat and c["lng"] < med_lng),
        ("North-East (Lajpat / Nizamuddin)", lambda c: c["lat"] >= med_lat and c["lng"] >= med_lng),
        ("South-West (Hauz Khas / Malviya)", lambda c: c["lat"] < med_lat and c["lng"] < med_lng),
        ("South-East (GK / Kalkaji / Ashram)", lambda c: c["lat"] < med_lat and c["lng"] >= med_lng),
    ]
    blocks = []
    for q_name, pred in quads:
        sub = [c for c in cells if pred(c)]
        q_roc, _, q_lift, _ = ranking_metrics(sub, "wsi")
        blocks.append(SpatialBlockFold(
            quadrant=q_name, cell_count=len(sub),
            positive_cells=sum(int(c["pos"]) for c in sub), roc_auc=q_roc, lift_top_10_pct=q_lift,
        ))
    return AblationReport(
        catchment_slug=slug, baseline_roc_auc=base_roc, baseline_pr_auc=base_pr, baseline_lift_10_pct=base_lift,
        incident_count=len(pts), total_cells=len(cells), ablations=rows, spatial_blocks=blocks,
        notes=f"Leave-one-factor-out sensitivity and 4-quadrant spatial block check across {len(cells)} H3 Res-9 cells and {len(pts)} South Delhi waterlogging records.",
    )
