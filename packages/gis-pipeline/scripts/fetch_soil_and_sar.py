#!/usr/bin/env python3
"""Ingest real soil hydraulic parameters (HYSOGs250m) and query NASA OPERA DSWx SAR granules for a catchment config."""

from __future__ import annotations

import argparse
import hashlib
import json
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path


def query_opera_sar(
    bbox: list[float],
    start_date: str,
    end_date: str,
    defaults: dict,
    limit: int = 25,
) -> list[dict]:
    bbox_str = ",".join(f"{v:.5f}" for v in bbox)
    temporal = f"{start_date}T00:00:00Z,{end_date}T23:59:59Z"
    cmr_url = defaults["cmr_granules_url"]
    records: list[dict] = []

    for short_name in defaults["opera_collections"]:
        params = urllib.parse.urlencode(
            {
                "short_name": short_name,
                "bounding_box": bbox_str,
                "temporal": temporal,
                "page_size": str(limit),
            }
        )
        req = urllib.request.Request(
            f"{cmr_url}?{params}",
            headers={"User-Agent": "DrainScope-GIS-Pipeline/1.0"},
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8"))

        for entry in payload.get("feed", {}).get("entry", []):
            download_links = [
                lnk["href"]
                for lnk in entry.get("links", [])
                if lnk.get("rel", "").endswith("/data#") and str(lnk.get("href", "")).startswith("https://")
            ]
            records.append(
                {
                    "collection": short_name,
                    "granule_id": entry.get("title"),
                    "time_start": entry.get("time_start"),
                    "time_end": entry.get("time_end"),
                    "download_urls": download_links[:4],
                }
            )
    return records


def summarize_hysogs_raster(tif_path: Path, bbox: list[float], defaults: dict) -> dict:
    import numpy as np
    import rasterio
    from rasterio.windows import from_bounds

    ksat_map = {int(k): float(v) for k, v in defaults["hysogs_ksat_mm_hr"].items()}
    label_map = {int(k): str(v) for k, v in defaults["hysogs_labels"].items()}

    with rasterio.open(tif_path) as src:
        window = from_bounds(*bbox, transform=src.transform)
        data = src.read(1, window=window)

    valid_codes = [c for c in np.unique(data).tolist() if int(c) in ksat_map]
    if not valid_codes:
        raise RuntimeError(f"No valid HYSOGs250m codes found inside bbox {bbox} in {tif_path}")

    counts: dict[str, int] = {}
    ksat_vals: list[float] = []
    weights: list[int] = []
    for code in valid_codes:
        cnt = int(np.sum(data == code))
        counts[label_map[int(code)]] = cnt
        ksat_vals.append(ksat_map[int(code)])
        weights.append(cnt)

    return {
        "source_dataset": "NASA ORNL DAAC HYSOGs250m",
        "source_file": str(tif_path),
        "source_sha256": hashlib.sha256(tif_path.read_bytes()).hexdigest(),
        "dominant_hsg": max(counts, key=counts.get),
        "mean_ksat_mm_hr": round(float(np.average(ksat_vals, weights=weights)), 2),
        "group_pixel_counts": counts,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch NASA OPERA SAR manifests and clip HYSOGs250m soil rasters.")
    parser.add_argument("--config", type=Path, default=Path("configs/delhi-ncr.json"))
    parser.add_argument("--defaults", type=Path, default=Path("configs/hydro_defaults.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("data/raw"))
    parser.add_argument("--query-opera-sar", action="store_true")
    parser.add_argument("--event", default="yamuna_2023")
    parser.add_argument("--start", default=None)
    parser.add_argument("--end", default=None)
    parser.add_argument("--hysogs-tif", type=Path, default=None)
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    defaults = json.loads(args.defaults.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = cfg["bbox_wgs84"]
    args.out_dir.mkdir(parents=True, exist_ok=True)

    if args.query_opera_sar:
        ev = defaults["default_sar_events"].get(args.event, {})
        start = args.start or ev.get("start")
        end = args.end or ev.get("end")
        if not start or not end:
            raise SystemExit("Provide --start and --end or a valid --event key from hydro_defaults.json")
        granules = query_opera_sar(bbox, start, end, defaults)
        manifest_path = args.out_dir / f"{slug}_opera_sar_manifest.json"
        manifest_path.write_text(
            json.dumps(
                {
                    "catchment": slug,
                    "bbox_wgs84": bbox,
                    "temporal_window": [start, end],
                    "retrieved_utc": datetime.now(timezone.utc).isoformat(),
                    "granule_count": len(granules),
                    "granules": granules,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        print(f"[OK] Wrote {len(granules)} OPERA DSWx granules to {manifest_path}")

    if args.hysogs_tif is not None:
        summary = summarize_hysogs_raster(args.hysogs_tif, bbox, defaults)
        soil_path = args.out_dir / f"{slug}_soil_summary.json"
        soil_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
        print(f"[OK] Wrote HYSOGs250m K_sat summary ({summary['mean_ksat_mm_hr']} mm/hr) to {soil_path}")


if __name__ == "__main__":
    main()
