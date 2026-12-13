#!/usr/bin/env python3
"""Build a self-contained, polygon-clipped DrainScope catchment for any real boundary."""

from __future__ import annotations

import argparse
import json
import math
import re
from pathlib import Path
from typing import Any

import geopandas as gpd
import osmnx as ox
from shapely.geometry import mapping, shape
from shapely.ops import unary_union


def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")[:48]


def copernicus_tile_url(lat_deg: int, lon_deg: int) -> str:
    ns = "N" if lat_deg >= 0 else "S"
    ew = "E" if lon_deg >= 0 else "W"
    lat_s = f"{abs(lat_deg):02d}"
    lon_s = f"{abs(lon_deg):03d}"
    stem = f"Copernicus_DSM_COG_10_{ns}{lat_s}_00_{ew}{lon_s}_00_DEM"
    return f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{stem}/{stem}.tif"


def worldcover_tile_url(lat_deg: int, lon_deg: int) -> str:
    lat_base = math.floor(lat_deg / 3.0) * 3
    lon_base = math.floor(lon_deg / 3.0) * 3
    ns = "N" if lat_base >= 0 else "S"
    ew = "E" if lon_base >= 0 else "W"
    tile = f"{ns}{abs(lat_base):02d}{ew}{abs(lon_base):03d}"
    return f"/vsicurl/https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{tile}_Map.tif"


def resolve_boundary(place: str | None, boundary_file: Path | None) -> tuple[gpd.GeoDataFrame, str]:
    if boundary_file is not None:
        gdf = gpd.read_file(boundary_file).to_crs("EPSG:4326")
        label = boundary_file.stem.replace("_", " ").title()
    elif place:
        gdf = ox.geocode_to_gdf(place).to_crs("EPSG:4326")
        label = str(gdf.iloc[0].get("display_name") or place).split(",")[0].strip()
    else:
        raise ValueError("Provide either --place or --boundary-file.")

    polys = [g for g in gdf.geometry if g is not None and not g.is_empty and g.geom_type in {"Polygon", "MultiPolygon"}]
    if not polys:
        raise ValueError("Resolved boundary does not contain a valid Polygon or MultiPolygon.")
    merged = unary_union(polys)
    clean = gpd.GeoDataFrame({"name": [label]}, geometry=[merged], crs="EPSG:4326")
    return clean, label


def extract_real_landmarks(boundary_gdf: gpd.GeoDataFrame, limit: int = 8) -> list[dict[str, Any]]:
    poly = boundary_gdf.geometry.iloc[0]
    landmarks: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    tag_queries = [
        ({"railway": ["station", "subway_entrance"]}, "Transit Hub"),
        ({"amenity": ["hospital"]}, "Medical Facility"),
        ({"highway": ["motorway_junction"]}, "Major Interchange"),
        ({"waterway": ["drain", "canal", "river"]}, "Drainage Channel"),
    ]
    for tags, fallback_sub in tag_queries:
        if len(landmarks) >= limit:
            break
        try:
            feats = ox.features_from_polygon(poly, tags=tags)
        except Exception:
            continue
        if feats.empty:
            continue
        feats = feats.to_crs("EPSG:4326")
        for _, row in feats.iterrows():
            raw_name = row.get("name")
            if not isinstance(raw_name, str) or not raw_name.strip():
                continue
            name = raw_name.strip()
            if name.lower() in seen_names:
                continue
            pt = row.geometry.representative_point()
            if not poly.covers(pt):
                continue
            seen_names.add(name.lower())
            landmarks.append({
                "label": name,
                "subtitle": fallback_sub,
                "lng": round(float(pt.x), 6),
                "lat": round(float(pt.y), 6),
                "zoom": 14.8,
            })
            if len(landmarks) >= limit:
                break
    return landmarks


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--place", type=str, help='Nominatim place query, e.g. "New Delhi, Delhi, India"')
    parser.add_argument("--boundary-file", type=Path, help="Local GeoJSON Polygon/MultiPolygon path")
    parser.add_argument("--slug", type=str, help="Optional URL slug override")
    parser.add_argument("--out-dir", type=Path, default=Path("data/out"))
    parser.add_argument("--config-dir", type=Path, default=Path("configs"))
    args = parser.parse_args()

    boundary_gdf, display_name = resolve_boundary(args.place, args.boundary_file)
    slug = slugify(args.slug or display_name)
    poly = boundary_gdf.geometry.iloc[0]
    min_lng, min_lat, max_lng, max_lat = [round(float(v), 6) for v in poly.bounds]
    rep_pt = poly.representative_point()
    utm_crs = boundary_gdf.estimate_utm_crs().to_string()
    area_km2 = round(float(boundary_gdf.to_crs("EPSG:6933").geometry.area.sum() / 1_000_000.0), 2)

    args.out_dir.mkdir(parents=True, exist_ok=True)
    args.config_dir.mkdir(parents=True, exist_ok=True)

    boundary_filename = f"{slug}_boundary.geojson"
    boundary_out = args.out_dir / boundary_filename
    boundary_fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"slug": slug, "name": display_name, "area_km2": area_km2},
                "geometry": mapping(poly),
            }
        ],
    }
    boundary_out.write_text(json.dumps(boundary_fc, indent=2) + "\n", encoding="utf-8")

    landmarks = extract_real_landmarks(boundary_gdf)
    lat_tiles = range(math.floor(min_lat), math.floor(max_lat) + 1)
    lon_tiles = range(math.floor(min_lng), math.floor(max_lng) + 1)
    copernicus_urls = [copernicus_tile_url(la, lo) for la in lat_tiles for lo in lon_tiles]
    worldcover_urls = sorted({worldcover_tile_url(la, lo) for la in lat_tiles for lo in lon_tiles})

    config: dict[str, Any] = {
        "slug": slug,
        "display_name": display_name,
        "region_label": args.place or display_name,
        "area_km2": area_km2,
        "center_wgs84": [round(float(rep_pt.x), 6), round(float(rep_pt.y), 6)],
        "bbox_wgs84": [min_lng, min_lat, max_lng, max_lat],
        "catchment_boundary_filename": boundary_filename,
        "buffer_deg": 0.015,
        "crs_utm": utm_crs,
        "h3_resolution": 9,
        "burn_depth_m": 2.5,
        "min_zone_area_ha": 0.4,
        "smooth_sigma": 1.15,
        "rational_method_max_area_ha": 50.0,
        "display_wsi_cutoff": 0.38,
        "rainfall_presets_mm_hr": [25, 60, 100, 140],
        "default_rainfall_mm_hr": 60,
        "wsi_weights": {
            "twi": 0.25,
            "trap": 0.20,
            "runoff": 0.20,
            "drain_deficit": 0.20,
            "storm": 0.15,
        },
        "wsi_weights": {
                "twi": 0.25,
                "trap": 0.2,
                "runoff": 0.2,
                "drain_deficit": 0.2,
                "storm": 0.15
        },
        "ips_weights": {
                "exposure": 0.55,
                "nbs_feasibility": 0.25,
                "baseline_priority": 0.2
        },
        "risk_tier_thresholds": {
                "critical": 0.68,
                "high": 0.52,
                "moderate": 0.38
        },
        "hydrology": {
                "storm_to_mm": {
                        "2yr": 35.0,
                        "5yr": 60.0,
                        "10yr": 100.0
                },
                "rainfall_min_mm_hr": 10,
                "rainfall_max_mm_hr": 150,
                "rainfall_step_mm_hr": 5,
                "default_rainfall_mm_hr": 60,
                "rainfall_presets_mm_hr": [
                        25,
                        60,
                        100,
                        140
                ],
                "park_detention_multiplier": 0.72,
                "park_search_radius_m": 350.0,
                "park_min_area_sqm": 2500.0,
                "park_storage_depth_m": 0.3,
                "park_runoff_capture_coeff": 0.15,
                "ponding_rain_coeff": 0.42,
                "ponding_underpass_bonus_cm": 18.0,
                "ponding_min_cm": 8.0,
                "ponding_max_cm": 115.0,
                "screener_nearby_radius_m": 220.0,
                "screener_nearby_scale": 0.85,
                "screener_outside_zones_score": 22,
                "screener_outside_zones_onset_mm": 140.0,
                "worldcover_impervious_map": {
                        "50": 0.92,
                        "60": 0.55,
                        "80": 0.95
                },
                "default_impervious_fraction": 0.16,
                "fallback_elevation_m": 216.0
        },
        "sandbox": {
                "grid_size": 48,
                "cell_size_m": 20.0,
                "storm_duration_sec": 3600,
                "k_sat_pervious_mm_hr": 12.0,
                "k_bioswale_mm_hr": 150.0,
                "bioswale_depth_m": 0.45,
                "pump_rate_lps": 450.0,
                "drain_carve_m": 0.35,
                "underpass_carve_m": 0.95
        },
        "ui": {
                "incident_driver_tags": [
                        "Silted Roadside Grate",
                        "Underpass Sump Overflow",
                        "Main Drain Backwater",
                        "Road Dip Pooling"
                ],
                "default_incident_depth_cm": 35,
                "default_capex_inr_per_kl": 3200,
                "nbs_sensitivity_delta_pct": 10,
                "max_nbs_pct": 40,
                "calibration_presets": [
                        {
                                "label": "Equal Weights",
                                "w_terrain": 0.35,
                                "w_impervious": 0.25,
                                "w_drain_gap": 0.25,
                                "w_underpass": 0.15
                        },
                        {
                                "label": "Impervious + Underpass Focus",
                                "w_terrain": 0.1,
                                "w_impervious": 0.45,
                                "w_drain_gap": 0.1,
                                "w_underpass": 0.35
                        }
                ]
        },
        "rasters": {
            "dem_filename": f"copernicus_{slug}.tif",
            "dem_fallback_filename": f"fabdem_{slug}.tif",
            "worldcover_filename": f"worldcover_{slug}.tif",
            "worldcover_product_year": 2021,
            "copernicus_s3_urls": copernicus_urls,
            "worldcover_s3_urls": worldcover_urls,
        },
        "landmarks": landmarks,
    }

    cfg_path = args.config_dir / f"{slug}.json"
    cfg_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    (args.out_dir / f"{slug}_config.json").write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")

    print(f"[OK] Built real-boundary catchment '{slug}' ({display_name})")
    print(f"     Area: {area_km2} km² · UTM: {utm_crs} · BBox: {[min_lng, min_lat, max_lng, max_lat]}")
    print(f"     Landmarks extracted: {len(landmarks)} · Boundary: {boundary_out}")


if __name__ == "__main__":
    main()
