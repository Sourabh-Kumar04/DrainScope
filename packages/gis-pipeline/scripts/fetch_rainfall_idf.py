#!/usr/bin/env python3
"""Deterministic rainfall ingestion for a catchment config.

Outputs (written only after a successful network fetch; failures exit non-zero and
never fabricate rainfall values):
  1. data/raw/{slug}_rainfall_hyetographs.json : per-event 30-min hyetographs (mm/hr steps)
     derived from NASA GPM IMERG v07 half-hourly late-run precipitation for the config bbox.
  2. data/raw/{slug}_rainfall_idf.json         : cited IMD Safdarjung return-period IDF reference
     read from configs/hydro_defaults.json ("idf_curves").
  3. data/out/{slug}_config.json               : hydrology.storm_to_mm mapping refreshed from the
     IDF table (the config-derived artifact consumed by apps/api).
  4. data/raw/{slug}_rainfall_manifest.json    : SHA-256 provenance records for every written file.

Rainfall values come exclusively from the IMERG payload returned by fetch_imerg_series();
tests monkeypatch that function. IDF intensities are cited reference values, not measurements.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import urllib.request
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

USER_AGENT = "DrainScope-GIS-Pipeline/1.0"
HALF_HOUR_SECONDS = 1800

# Cited fallback IDF table (IMD Safdarjung 1-hour return-period intensities, mm/hr).
# Replaced by configs/hydro_defaults.json "idf_curves" whenever that key is present.
IDF_FALLBACK: dict[str, Any] = {
    "station": "IMD Safdarjung",
    "source_url": "https://imdpune.gov.in/",
    "durations_hours": [1],
    "return_periods_mm_hr": {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0},
}

IMERG_SOURCE = "NASA GPM IMERG v07 half-hourly late-run precipitation (GPM_3IMERGHHL.07)"
IDF_SOURCE = "IMD Safdarjung 1-hr return-period intensity table (https://imdpune.gov.in/)"


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _http_get_text(url: str) -> str:
    """Fetch a URL as text. Kept isolated so tests can monkeypatch all network I/O."""
    headers = {"User-Agent": USER_AGENT}
    token = os.environ.get("GESDISC_BEARER_TOKEN")
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=60) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _grid_index(value_deg: float, origin_deg: float, resolution_deg: float, size: int) -> int:
    idx = int(math.floor((value_deg - origin_deg) / resolution_deg))
    return max(0, min(size - 1, idx))


def _bbox_slices(bbox: list[float], grid_resolution_deg: float) -> tuple[tuple[int, int], tuple[int, int]]:
    """Compute IMERG 0.1-deg grid index ranges (lat, lon) covering the config bbox."""
    min_lon, min_lat, max_lon, max_lat = bbox
    lat_lo = _grid_index(min_lat, -90.0, grid_resolution_deg, 1800)
    lat_hi = _grid_index(max_lat, -90.0, grid_resolution_deg, 1800)
    lon_lo = _grid_index(min_lon, -180.0, grid_resolution_deg, 3600)
    lon_hi = _grid_index(max_lon, -180.0, grid_resolution_deg, 3600)
    return (lat_lo, lat_hi), (lon_lo, lon_hi)


def parse_ascii_grid(text: str) -> list[list[float]]:
    """Parse an OPeNDAP '.ascii' grid response into a rectangular nested float list."""
    # Payloads look like:
    #   Dataset { ... } name;
    #   ---------------------------------------------
    #   precipitation.precipitation[i][j] = v, v, ...;
    data_section = text.split("-" * 20, 1)[-1]
    row_chunks: list[str] = []
    for raw_line in data_section.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("Dataset"):
            continue
        if "=" in line:
            line = line.split("=", 1)[1]
        elif line.startswith("/") or ("[" in line and "," in line):
            line = line.split(",", 1)[1]
        row_chunks.append(line)
    numbers = re.findall(r"[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?|NaN", "\n".join(row_chunks))
    values: list[float] = []
    for token in numbers:
        try:
            values.append(float(token))
        except ValueError:
            continue
    if not values:
        raise ValueError("IMERG ASCII payload contained no parseable precipitation values")
    dims = re.search(r"\[lat=(\d+)\]\[lon=(\d+)\]", text)
    rows = int(dims.group(1)) if dims else 0
    cols = int(dims.group(2)) if dims else 0
    if rows and cols and rows * cols == len(values):
        return [values[r * cols : (r + 1) * cols] for r in range(rows)]
    return [values]


def _grid_mean_mm(grid: list[list[float]]) -> float | None:
    cells = [v for row in grid for v in row if v is not None and math.isfinite(v) and v >= 0.0]
    if not cells:
        return None
    return sum(cells) / len(cells)


def fetch_imerg_series(
    bbox: list[float],
    start_date: str,
    end_date: str,
    defaults: dict[str, Any],
    step_limit: int = 48,
) -> list[dict[str, Any]]:
    """Fetch bbox-mean IMERG half-hourly precipitation accumulations (mm per 30 min).

    Raises RuntimeError on any transport or parse failure so callers can fail loudly
    instead of writing partial or fabricated hyetographs.
    """
    imerg_cfg = defaults.get("imerg") or {}
    base_url = str(
        imerg_cfg.get("base_url")
        or "https://opendap.earthdata.nasa.gov/collections/C2723754845-GES_DISC/granules/GPM_3IMERGHHL.07%3A"
    )
    file_pattern = str(
        imerg_cfg.get("file_pattern")
        or "3B-HHR-L.MS.MRG.3IMERG.{date}-S{start_hhmmss}-E{end_hhmmss}.{minute_of_day:04d}.V07B.HDF5"
    )
    grid_resolution = float(imerg_cfg.get("grid_resolution_deg") or 0.1)
    variable = str(imerg_cfg.get("variable") or "precipitation")

    series: list[dict[str, Any]] = []
    (lat_lo, lat_hi), (lon_lo, lon_hi) = _bbox_slices(bbox, grid_resolution)

    day = datetime.strptime(start_date, "%Y-%m-%d").replace(tzinfo=UTC)
    last = datetime.strptime(end_date, "%Y-%m-%d").replace(tzinfo=UTC)
    while day <= last and len(series) < step_limit:
        date_str = day.strftime("%Y%m%d")
        doy_str = day.strftime("%j")
        for step in range(48):
            if len(series) >= step_limit:
                break
            start_seconds = step * HALF_HOUR_SECONDS
            end_seconds = start_seconds + HALF_HOUR_SECONDS - 1
            start_dt = day + timedelta(seconds=start_seconds)
            end_dt = day + timedelta(seconds=end_seconds)
            filename = file_pattern.format(
                date=date_str,
                start_hhmmss=start_dt.strftime("%H%M%S"),
                end_hhmmss=end_dt.strftime("%H%M%S"),
                minute_of_day=step * 30,
                start_seconds=f"{start_seconds:06d}",
                end_seconds=f"{end_seconds:06d}",
                index=step,
            )
            if base_url.endswith("%3A"):
                granule_url = f"{base_url}{filename}"
                constraint = f".ascii?{variable}%5B0:0%5D%5B{lon_lo}:{lon_hi}%5D%5B{lat_lo}:{lat_hi}%5D"
            else:
                granule_url = f"{base_url}/{day.strftime('%Y')}/{doy_str}/{filename}"
                constraint = f".ascii?{variable}%5B0:0%5D%5B{lon_lo}:{lon_hi}%5D%5B{lat_lo}:{lat_hi}%5D"
            try:
                payload = _http_get_text(granule_url + constraint)
            except Exception as exc:  # noqa: BLE001 - transport failures must fail loudly.
                raise RuntimeError(f"IMERG request failed for {granule_url}: {exc}") from exc
            try:
                mean_mm = _grid_mean_mm(parse_ascii_grid(payload))
            except ValueError as exc:
                raise RuntimeError(f"IMERG payload unparsable for {granule_url}: {exc}") from exc
            if mean_mm is None:
                continue
            series.append(
                {
                    "time_utc": (day + timedelta(seconds=start_seconds)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                    "precip_mm": mean_mm,
                    "granule_url": granule_url,
                }
            )
        day += timedelta(days=1)

    if not series:
        raise RuntimeError(
            f"IMERG fetch returned no usable half-hourly steps for bbox {bbox} window "
            f"{start_date}..{end_date}"
        )
    return series


def derive_hyetograph(
    event: dict[str, str],
    series: list[dict[str, Any]],
) -> dict[str, Any]:
    """Build the deterministic per-event 30-min hyetograph from fetched IMERG steps."""
    start = datetime.strptime(event["start"], "%Y-%m-%d").replace(tzinfo=UTC)
    end = datetime.strptime(event["end"], "%Y-%m-%d").replace(tzinfo=UTC) + timedelta(days=1)
    window = sorted(
        (
            entry
            for entry in series
            if start <= datetime.strptime(entry["time_utc"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC) < end
        ),
        key=lambda entry: entry["time_utc"],
    )
    steps_mm_hr = [round(float(entry["precip_mm"]) * 2.0, 3) for entry in window]
    times = [entry["time_utc"] for entry in window]
    peak_1h_mm_hr = 0.0
    for i in range(len(steps_mm_hr) - 1):
        peak_1h_mm_hr = max(peak_1h_mm_hr, (steps_mm_hr[i] + steps_mm_hr[i + 1]) / 2.0)
    return {
        "label": event["label"],
        "start": event["start"],
        "end": event["end"],
        "steps_mm_hr": steps_mm_hr,
        "step_times_utc": times,
        "peak_1h_mm_hr": round(peak_1h_mm_hr, 3),
    }


def resolve_idf_reference(defaults: dict[str, Any]) -> dict[str, Any]:
    idf = defaults.get("idf_curves") or IDF_FALLBACK
    return {
        "station": str(idf.get("station") or IDF_FALLBACK["station"]),
        "source_url": str(idf.get("source_url") or IDF_FALLBACK["source_url"]),
        "durations_hours": [float(d) for d in (idf.get("durations_hours") or IDF_FALLBACK["durations_hours"])],
        "return_periods_mm_hr": {
            str(period): float(value)
            for period, value in (idf.get("return_periods_mm_hr") or IDF_FALLBACK["return_periods_mm_hr"]).items()
        },
    }


def resolve_events(args_events: str | None, defaults: dict[str, Any]) -> list[dict[str, str]]:
    if args_events:
        raw = json.loads(args_events)
        if not isinstance(raw, list) or not raw:
            raise ValueError("--events must be a non-empty JSON list of {label,start,end}")
        events = [
            {"label": str(item["label"]), "start": str(item["start"]), "end": str(item["end"])} for item in raw
        ]
    else:
        events = [
            {"label": str(label), "start": str(window["start"]), "end": str(window["end"])}
            for label, window in (defaults.get("default_sar_events") or {}).items()
        ]
    if not events:
        raise ValueError("No storm windows configured; pass --events or add hydro_defaults.default_sar_events")
    return events


def emit_config_storm_to_mm(out_dir: Path, slug: str, idf: dict[str, Any]) -> Path | None:
    config_path = out_dir / f"{slug}_config.json"
    if not config_path.is_file():
        return None
    config = json.loads(config_path.read_text(encoding="utf-8"))
    config.setdefault("hydrology", {})["storm_to_mm"] = dict(idf["return_periods_mm_hr"])
    config["hydrology"]["storm_to_mm_source"] = {
        "station": idf["station"],
        "source_url": idf["source_url"],
    }
    config_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    return config_path


def update_manifest(manifest_path: Path, slug: str, records: list[dict[str, str]], summary: dict[str, Any]) -> None:
    manifest: dict[str, Any] = {}
    if manifest_path.is_file():
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            manifest = {}
    existing = {entry["path"]: entry for entry in manifest.get("files", [])}
    for record in records:
        existing[record["path"]] = record
    manifest.update(
        {
            "catchment": slug,
            "generated_at_utc": datetime.now(UTC).isoformat(),
            "files": [existing[key] for key in sorted(existing)],
            "events": summary.get("events", []),
            "idf": summary.get("idf", {}),
            "sources": [IMERG_SOURCE, IDF_SOURCE],
        }
    )
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")


def run_ingestion(
    config_path: Path,
    defaults_path: Path,
    raw_dir: Path,
    out_dir: Path,
    events_json: str | None = None,
    step_limit: int = 48,
    idf_only: bool = False,
) -> dict[str, Any]:
    cfg = json.loads(config_path.read_text(encoding="utf-8"))
    defaults = json.loads(defaults_path.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = cfg["bbox_wgs84"]
    events = resolve_events(events_json, defaults)
    idf = resolve_idf_reference(defaults)

    idf_payload = {
        "slug": slug,
        "station": idf["station"],
        "return_periods_mm_hr": dict(idf["return_periods_mm_hr"]),
        "source_url": idf["source_url"],
    }
    idf_path = raw_dir / f"{slug}_rainfall_idf.json"

    if idf_only:
        raw_dir.mkdir(parents=True, exist_ok=True)
        idf_path.write_text(json.dumps(idf_payload, indent=2) + "\n", encoding="utf-8")
        config_written = emit_config_storm_to_mm(out_dir, slug, idf)
        update_manifest(
            raw_dir / f"{slug}_rainfall_manifest.json",
            slug,
            [{"path": str(idf_path), "sha256": sha256_file(idf_path), "source": IDF_SOURCE}]
            + (
                [{"path": str(config_written), "sha256": sha256_file(config_written), "source": "config-derived storm_to_mm mapping"}]
                if config_written
                else []
            ),
            {"idf": idf_payload, "events": []},
        )
        return {"idf": idf_payload, "events": [], "hyetographs_path": None}

    hyetographs: list[dict[str, Any]] = []
    for event in events:
        try:
            series = fetch_imerg_series(bbox, event["start"], event["end"], defaults, step_limit=step_limit)
        except Exception as exc:  # noqa: BLE001 - network ingestion must fail loudly.
            print(
                f"[ERROR] IMERG fetch failed for storm window '{event['label']}' "
                f"({event['start']}..{event['end']}, bbox {bbox}): {exc}\n"
                "Refusing to fabricate rainfall values; no rainfall outputs written. "
                "Re-run with --idf-only for the cited IDF reference, or fix GES DISC credentials "
                "(set GESDISC_BEARER_TOKEN) / network access and retry."
            )
            raise SystemExit(2) from exc
        hyetographs.append(derive_hyetograph(event, series))

    raw_dir.mkdir(parents=True, exist_ok=True)
    out_dir.mkdir(parents=True, exist_ok=True)
    hyetographs_payload = {"slug": slug, "events": hyetographs}
    hyetographs_path = raw_dir / f"{slug}_rainfall_hyetographs.json"
    hyetographs_path.write_text(json.dumps(hyetographs_payload, indent=2) + "\n", encoding="utf-8")
    idf_path.write_text(json.dumps(idf_payload, indent=2) + "\n", encoding="utf-8")
    config_written = emit_config_storm_to_mm(out_dir, slug, idf)

    records = [
        {"path": str(hyetographs_path), "sha256": sha256_file(hyetographs_path), "source": IMERG_SOURCE},
        {"path": str(idf_path), "sha256": sha256_file(idf_path), "source": IDF_SOURCE},
    ]
    if config_written:
        records.append(
            {
                "path": str(config_written),
                "sha256": sha256_file(config_written),
                "source": "config-derived storm_to_mm mapping refreshed from the IDF table",
            }
        )
    event_summary = [
        {
            "label": hyetograph["label"],
            "start": hyetograph["start"],
            "end": hyetograph["end"],
            "fetched_steps": len(hyetograph["steps_mm_hr"]),
            "peak_1h_mm_hr": hyetograph["peak_1h_mm_hr"],
        }
        for hyetograph in hyetographs
    ]
    update_manifest(
        raw_dir / f"{slug}_rainfall_manifest.json",
        slug,
        records,
        {"events": event_summary, "idf": idf_payload},
    )
    return {"idf": idf_payload, "events": event_summary, "hyetographs_path": hyetographs_path}


def main() -> None:
    parser = argparse.ArgumentParser(
        description=(
            "Fetch NASA GPM IMERG v07 half-hourly storm hyetographs and emit the cited IMD "
            "Safdarjung IDF reference for a catchment config (fails loudly instead of "
            "fabricating rainfall values)."
        )
    )
    parser.add_argument("--config", type=Path, default=Path("configs/delhi-ncr.json"))
    parser.add_argument("--defaults", type=Path, default=Path("configs/hydro_defaults.json"))
    parser.add_argument(
        "--events",
        default=None,
        help='Optional JSON list of storm windows, e.g. \'[{"label":"yamuna_2023","start":"2023-07-08","end":"2023-07-08"}]\'',
    )
    parser.add_argument("--raw-dir", type=Path, default=Path("data/raw"))
    parser.add_argument("--out-dir", type=Path, default=Path("data/out"))
    parser.add_argument(
        "--step-limit",
        type=int,
        default=48,
        help="Maximum IMERG half-hourly granules fetched per run (default: first day of each window).",
    )
    parser.add_argument(
        "--idf-only",
        action="store_true",
        help="Emit only the cited IDF reference and storm_to_mm mapping (no network rainfall fetch).",
    )
    args = parser.parse_args()

    result = run_ingestion(
        args.config,
        args.defaults,
        args.raw_dir,
        args.out_dir,
        events_json=args.events,
        step_limit=args.step_limit,
        idf_only=args.idf_only,
    )
    if result["hyetographs_path"] is None:
        print(f"[OK] Wrote cited IDF reference for {result['idf']['station']} (no rainfall fetch performed).")
    else:
        print(
            f"[OK] Wrote {len(result['events'])} storm hyetograph(s) and the IDF reference; "
            f"peak intensities: "
            + ", ".join(f"{event['label']}={event['peak_1h_mm_hr']} mm/hr" for event in result["events"])
        )


if __name__ == "__main__":
    main()
