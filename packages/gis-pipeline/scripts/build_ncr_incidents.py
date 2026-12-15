#!/usr/bin/env python3
"""Ingest, optionally geocode, and clip verified waterlogging incident CSVs for a unified catchment config."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import time
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def _in_bbox(lng: float, lat: float, bbox: list[float]) -> bool:
    return bbox[0] <= lng <= bbox[2] and bbox[1] <= lat <= bbox[3]


def _geocode(place_name: str, city_hint: str, bbox: list[float], nominatim_url: str) -> tuple[float, float] | None:
    params = urllib.parse.urlencode(
        {
            "q": f"{place_name}, {city_hint}",
            "format": "json",
            "limit": "1",
            "bounded": "1",
            "viewbox": f"{bbox[0]},{bbox[3]},{bbox[2]},{bbox[1]}",
        }
    )
    req = urllib.request.Request(
        f"{nominatim_url}?{params}",
        headers={"User-Agent": "DrainScope-Incident-Builder/1.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        items = json.loads(resp.read().decode("utf-8"))
    if not items:
        return None
    return float(items[0]["lon"]), float(items[0]["lat"])


def main() -> None:
    parser = argparse.ArgumentParser(description="Clip and geocode cited waterlogging records into the configured catchment CSV.")
    parser.add_argument("--input", type=Path, required=True)
    parser.add_argument("--config", type=Path, default=Path("configs/delhi-ncr.json"))
    parser.add_argument("--defaults", type=Path, default=Path("configs/hydro_defaults.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("../../apps/api/data"))
    parser.add_argument("--geocode", action="store_true")
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    defaults = json.loads(args.defaults.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = cfg["bbox_wgs84"]
    default_hint = cfg["geocode_hint"]
    nominatim_url = defaults["nominatim_url"]
    delay_sec = float(defaults["nominatim_delay_sec"])

    validated_rows: list[dict] = []
    rejected = 0

    with args.input.open("r", encoding="utf-8", newline="") as fh:
        for row in csv.DictReader(fh):
            name = (row.get("name") or "").strip()
            source = (row.get("source") or "").strip()
            if not name or not source:
                rejected += 1
                continue

            raw_lat = (row.get("lat") or "").strip()
            raw_lng = (row.get("lng") or row.get("lon") or "").strip()
            if raw_lat and raw_lng:
                lat, lng = float(raw_lat), float(raw_lng)
            elif args.geocode:
                coords = _geocode(name, (row.get("city") or default_hint).strip(), bbox, nominatim_url)
                time.sleep(delay_sec)
                if coords is None:
                    rejected += 1
                    continue
                lng, lat = coords
            else:
                rejected += 1
                continue

            if not _in_bbox(lng, lat, bbox):
                rejected += 1
                continue

            validated_rows.append(
                {
                    "name": name,
                    "lat": round(lat, 6),
                    "lon": round(lng, 6),
                    "source": source,
                    "source_url": (row.get("source_url") or "").strip(),
                    "observed_date": (row.get("observed_date") or "").strip(),
                }
            )

    args.out_dir.mkdir(parents=True, exist_ok=True)
    out_csv = args.out_dir / cfg["validation_incidents_filename"]
    with out_csv.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=["name", "lat", "lon", "source", "source_url", "observed_date"])
        writer.writeheader()
        writer.writerows(validated_rows)

    sha = hashlib.sha256(out_csv.read_bytes()).hexdigest()
    (args.out_dir / f"{slug}_incidents_manifest.json").write_text(
        json.dumps(
            {
                "catchment": slug,
                "row_count": len(validated_rows),
                "sha256": sha,
                "generated_utc": datetime.now(timezone.utc).isoformat(),
                "sources": sorted({r["source"] for r in validated_rows}),
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"[OK] {slug}: wrote {len(validated_rows)} verified incidents -> {out_csv} (rejected={rejected}, sha256={sha[:12]})")


if __name__ == "__main__":
    main()
