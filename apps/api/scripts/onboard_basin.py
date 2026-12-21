#!/usr/bin/env python3
"""Validate a candidate city/basin dataset before registering it in DrainScope.

Usage:
    python scripts/onboard_basin.py --slug mumbai-mithi --data-dir ./data
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REQUIRED_CONFIG_KEYS = ("slug", "display_name", "center_wgs84", "bbox_wgs84")
OPTIONAL_GEOJSON_SUFFIXES = (
    "drains.geojson",
    "parks.geojson",
    "underpasses.geojson",
    "incidents.geojson",
    "micro_drains.geojson",
    "sar_flood_mask.geojson",
)


def _check_wgs84_pair(pair: object, label: str) -> list[str]:
    if not isinstance(pair, list) or len(pair) != 2:
        return [f"{label} must be [lng, lat]"]
    lng, lat = pair
    if not isinstance(lng, (int, float)) or not isinstance(lat, (int, float)):
        return [f"{label} values must be numeric"]
    if not (-180 <= lng <= 180 and -90 <= lat <= 90):
        return [f"{label} out of WGS84 range: {pair}"]
    return []


def validate_basin(slug: str, data_dir: Path) -> tuple[bool, list[str], list[str]]:
    errors: list[str] = []
    notes: list[str] = []

    cfg_path = data_dir / f"{slug}_config.json"
    if not cfg_path.exists():
        alt_cfg = data_dir / slug / "config.json"
        if alt_cfg.exists():
            cfg_path = alt_cfg
        else:
            return False, [f"Missing basin config JSON ({cfg_path} or {alt_cfg})"], notes

    try:
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        return False, [f"Invalid JSON in {cfg_path}: {exc}"], notes

    for key in REQUIRED_CONFIG_KEYS:
        if key not in cfg:
            errors.append(f"Config missing required key: '{key}'")

    if "center_wgs84" in cfg:
        errors.extend(_check_wgs84_pair(cfg["center_wgs84"], "center_wgs84"))

    bbox = cfg.get("bbox_wgs84")
    if isinstance(bbox, list) and len(bbox) == 4:
        min_lng, min_lat, max_lng, max_lat = bbox
        if not (min_lng < max_lng and min_lat < max_lat):
            errors.append(f"bbox_wgs84 must satisfy min < max: {bbox}")
    elif "bbox_wgs84" in cfg:
        errors.append("bbox_wgs84 must be [min_lng, min_lat, max_lng, max_lat]")

    for suffix in OPTIONAL_GEOJSON_SUFFIXES:
        candidate = data_dir / f"{slug}_{suffix}"
        if not candidate.exists():
            notes.append(f"Optional layer absent: {candidate.name}")
            continue
        try:
            payload = json.loads(candidate.read_text(encoding="utf-8"))
            feats = payload.get("features") if isinstance(payload, dict) else None
            if payload.get("type") != "FeatureCollection" or not isinstance(feats, list):
                errors.append(f"{candidate.name} is not a valid GeoJSON FeatureCollection")
            else:
                notes.append(f"OK {candidate.name}: {len(feats)} features")
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(f"Failed to read {candidate.name}: {exc}")

    return len(errors) == 0, errors, notes


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate a new DrainScope basin dataset.")
    parser.add_argument("--slug", required=True, help="Basin slug (e.g. mumbai-mithi)")
    parser.add_argument("--data-dir", type=Path, default=Path("data"), help="API data directory")
    args = parser.parse_args()

    ok, errors, notes = validate_basin(args.slug, args.data_dir)
    print(f"Basin Onboarding Check: {args.slug}")
    for note in notes:
        print(f"  - {note}")
    if not ok or errors:
        print("Errors:")
        for err in errors:
            print(f"  ! {err}")
        return 1
    print("Status: READY")
    return 0


if __name__ == "__main__":
    sys.exit(main())
