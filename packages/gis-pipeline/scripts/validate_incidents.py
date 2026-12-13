"""Validate DrainScope susceptibility outputs against real historical waterlogging incident points.

Computes:
  - ROC-AUC (trapezoidal)
  - PR-AUC (Average Precision)
  - Top-10% and Top-20% Lift (incident capture rate vs random baseline)
  - Hit Rate @ Top-20% susceptibility area

Exports: data/out/{slug}_validation.json (served live by GET /v1/catchments/{slug}/validation).

Usage:
  uv run python scripts/validate_incidents.py \
      --config configs/barapullah.json \
      --incidents data/raw/delhi_waterlogging_incidents.csv \
      --source-name "Delhi Traffic Police Monsoon Waterlogging List"
"""

import argparse
import datetime
import hashlib
import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import Point, box, shape


def compute_roc_auc(y_true: np.ndarray, y_score: np.ndarray) -> float:
    order = np.argsort(-y_score)
    y_t = y_true[order]
    n_pos = int(np.sum(y_t == 1))
    n_neg = int(np.sum(y_t == 0))
    if n_pos == 0 or n_neg == 0:
        return 0.0
    tps = np.cumsum(y_t == 1)
    fps = np.cumsum(y_t == 0)
    tpr = np.concatenate(([0.0], tps / n_pos))
    fpr = np.concatenate(([0.0], fps / n_neg))
    return float(np.trapezoid(tpr, fpr))


def compute_pr_auc(y_true: np.ndarray, y_score: np.ndarray) -> float:
    order = np.argsort(-y_score)
    y_t = y_true[order]
    n_pos = int(np.sum(y_t == 1))
    if n_pos == 0:
        return 0.0
    tps = np.cumsum(y_t == 1)
    ranks = np.arange(1, len(y_t) + 1)
    precision = tps / ranks
    return float(np.sum(precision[y_t == 1]) / n_pos)


def configured_aoi(config: dict, out_dir: Path):
    filename = config.get("catchment_boundary_filename")
    if not filename:
        return box(*config["bbox_wgs84"]), "Configured WGS84 bounding box"
    if not isinstance(filename, str) or Path(filename).name != filename:
        raise ValueError("catchment_boundary_filename must be a local filename")
    boundary_path = out_dir / filename
    if not boundary_path.is_file():
        raise FileNotFoundError(f"Configured catchment boundary is missing: {boundary_path}")
    raw = json.loads(boundary_path.read_text(encoding="utf-8"))
    kind = raw.get("type")
    if kind == "FeatureCollection":
        geometries = [
            feature.get("geometry") for feature in raw.get("features", [])
            if isinstance(feature, dict) and feature.get("geometry")
        ]
    elif kind == "Feature":
        geometries = [raw.get("geometry")]
    else:
        geometries = [raw]
    polygons = [shape(geometry) for geometry in geometries if geometry.get("type") in {"Polygon", "MultiPolygon"}]
    if not polygons or any(geom.is_empty or not geom.is_valid for geom in polygons):
        raise ValueError("Configured catchment boundary must contain valid Polygon/MultiPolygon geometries")
    from shapely.ops import unary_union

    return unary_union(polygons), f"GeoJSON boundary {filename}"


def load_incidents(
    path: Path,
    bbox: tuple[float, float, float, float],
    aoi=None,
) -> gpd.GeoDataFrame:
    aoi = aoi if aoi is not None else box(*bbox)
    if path.suffix.lower() in (".geojson", ".json", ".gpkg", ".shp"):
        gdf = gpd.read_file(path).to_crs("EPSG:4326")
        gdf["geometry"] = gdf.geometry.centroid
    else:
        df = pd.read_csv(path)
        cols = {c.lower().strip(): c for c in df.columns}
        lat_col = next((cols[k] for k in ("lat", "latitude", "y") if k in cols), None)
        lon_col = next((cols[k] for k in ("lon", "lng", "longitude", "x") if k in cols), None)
        if not lat_col or not lon_col:
            raise ValueError(f"CSV must contain lat/lon columns. Found: {list(df.columns)}")
        df = df.dropna(subset=[lat_col, lon_col])
        gdf = gpd.GeoDataFrame(
            df,
            geometry=[Point(float(x), float(y)) for x, y in zip(df[lon_col], df[lat_col])],
            crs="EPSG:4326",
        )
    clipped = gdf[gdf.geometry.apply(aoi.covers)].copy().reset_index(drop=True)
    return clipped


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=Path("configs/barapullah.json"))
    parser.add_argument("--incidents", type=Path, required=True, help="CSV or GeoJSON of real waterlogging points")
    parser.add_argument("--source-name", type=str, default="Municipal / Traffic Police Incident Dataset")
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = tuple(cfg["bbox_wgs84"])
    out_dir = Path("data/out")
    aoi, boundary_description = configured_aoi(cfg, out_dir)
    h3_path = out_dir / f"{slug}_h3_scores.geojson"
    if not h3_path.exists():
        raise FileNotFoundError(f"Missing {h3_path}. Run barapullah_pipeline.py first.")

    cells = gpd.read_file(h3_path).to_crs("EPSG:4326")
    if cfg.get("catchment_boundary_filename"):
        # Keep only H3 cells whose representative point belongs to the configured AOI.
        # This prevents bbox-generated edge/outside cells from inflating the denominator.
        cell_points = cells.geometry.representative_point()
        cells = cells.loc[cell_points.apply(aoi.covers)].copy().reset_index(drop=True)
        if cells.empty:
            raise SystemExit(f"No H3 cells fall inside configured boundary for {slug}.")
    incidents = load_incidents(args.incidents, bbox, aoi)
    if len(incidents) < 5:
        raise SystemExit(f"Need at least 5 incidents inside {slug} bbox for meaningful AUC/Lift; found {len(incidents)}.")

    # Spatial join: mark H3 cells containing >= 1 real waterlogging incident
    joined = gpd.sjoin(cells[["h3_id", "wsi_score", "ips_score", "geometry"]], incidents[["geometry"]], how="left", predicate="contains")
    pos_ids = set(joined.dropna(subset=["index_right"])["h3_id"].unique())

    cells["has_incident"] = cells["h3_id"].isin(pos_ids).astype(int)
    y_true = cells["has_incident"].to_numpy()
    y_score = cells["wsi_score"].astype(float).to_numpy()

    roc_auc = round(compute_roc_auc(y_true, y_score), 3)
    pr_auc = round(compute_pr_auc(y_true, y_score), 3)

    n_cells = len(cells)
    n_pos_cells = int(y_true.sum())
    order = np.argsort(-y_score)
    y_sorted = y_true[order]

    top10_n = max(1, round(0.10 * n_cells))
    top20_n = max(1, round(0.20 * n_cells))
    hit_rate_10 = float(y_sorted[:top10_n].sum() / max(n_pos_cells, 1))
    hit_rate_20 = float(y_sorted[:top20_n].sum() / max(n_pos_cells, 1))
    lift_10 = round(hit_rate_10 / 0.10, 2)
    lift_20 = round(hit_rate_20 / 0.20, 2)

    report = {
        "catchment_slug": slug,
        "validated": False,
        "status_label": f"Exploratory In-Sample Fit · AUC {roc_auc:.2f} · Top-10% Lift {lift_10:.1f}x",
        "evaluation_scope": "exploratory_polygon_fit" if cfg.get("catchment_boundary_filename") else "exploratory_bbox_fit",
        "evaluation_boundary": boundary_description,
        "validation_design": "In-sample ranking; no spatial or temporal holdout",
        "source_name": args.source_name,
        "source_file": args.incidents.name,
        "source_sha256": hashlib.sha256(args.incidents.read_bytes()).hexdigest(),
        "incident_points_in_aoi": len(incidents),
        "positive_cells": n_pos_cells,
        "total_cells": int(n_cells),
        "roc_auc": roc_auc,
        "pr_auc": pr_auc,
        "lift_top_10_pct": lift_10,
        "lift_top_20_pct": lift_20,
        "hit_rate_top_20_pct": round(100.0 * hit_rate_20, 1),
        "evaluated_at_utc": datetime.datetime.now(datetime.UTC).isoformat(),
        "notes": f"Exploratory fit only: incident labels and susceptibility scores are evaluated on the same H3 cells, and incidents are clipped to the {boundary_description.lower()}. H3 cells are restricted by representative point when a polygon boundary is configured. These metrics do not establish out-of-sample predictive performance.",
    }

    out_path = out_dir / f"{slug}_validation.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(f"Saved validation report -> {out_path}")


if __name__ == "__main__":
    main()
