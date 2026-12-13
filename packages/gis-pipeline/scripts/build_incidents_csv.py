#!/usr/bin/env python3
"""Build a geocoded waterlogging incident CSV for any configured catchment."""

import argparse
import csv
import json
import time
from pathlib import Path

import osmnx as ox
import requests


def geocode_in_bbox(queries: list[str], bbox: list[float]) -> tuple[float, float, str] | None:
    for q in queries:
        try:
            lat, lon = ox.geocode(q)
            if bbox[1] <= lat <= bbox[3] and bbox[0] <= lon <= bbox[2]:
                return lat, lon, q
        except (requests.exceptions.RequestException, ValueError, TypeError) as exc:
            print(f"[WARN] Geocoding query failed ({type(exc).__name__}): {q}")
        time.sleep(1.1)
    return None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("configs/barapullah.json"))
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = cfg["bbox_wgs84"]
    region = cfg.get("region_label") or cfg.get("display_name") or slug
    landmarks = cfg.get("landmarks") or []

    rows = []
    for lm in landmarks:
        name = str(lm.get("label") or "").strip()
        if not name:
            continue
        rows.append({
            "name": name,
            "query": f"{name}, {region}",
            "lat": round(float(lm["lat"]), 6),
            "lon": round(float(lm["lng"]), 6),
            "source": f"{region} Landmark Seed",
        })

    out_path = args.out or Path(f"data/raw/{slug}_incidents.csv")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with out_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=["name", "query", "lat", "lon", "source"])
        writer.writeheader()
        writer.writerows(rows)
    print(f"Saved {len(rows)} geocoded incident seeds -> {out_path}")


if __name__ == "__main__":
    main()
