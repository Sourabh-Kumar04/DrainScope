#!/usr/bin/env python3
"""Deterministic maintenance-authority (jurisdiction) lookup builder for a catchment config.

Inputs (all offline; nothing is downloaded):
  1. data/out/{slug}_drains.geojson        : real OSM waterway drain/nallah lines.
  2. data/out/{slug}_road_flow.geojson      : real OSM arterial/collector road lines.
  3. data/out/{slug}_underpasses.geojson    : real OSM layer=-1 underpass dip points.
  4. data/raw/{slug}_municipal_boundaries.geojson (optional): municipal boundary polygons that
     MUST be supplied by the operator (for example from state urban-body open-data portals or
     DataMeet municipal extracts). This script deliberately never downloads boundaries.

Assignment is rule-driven from configs/hydro_defaults.json ("authority_rules"): an ordered list
of {match: {highway|waterway|name|operator substrings}, authority, basis} entries with an
explicit catch-all fallback of "PWD Delhi — Arterial Road". When municipal boundary polygons are
present, polygon membership is preferred and the emitted badge is "Verified Registry"; otherwise
features are badge-labelled "Inferred from OSM Class".

Outputs:
  1. data/out/{slug}_authority.geojson        : Polygon FeatureCollection whose features carry
     exactly properties {authority, badge, basis} — the read-only point-in-polygon contract
     consumed by apps/api CatchmentEngine._authority_lookup.
  2. data/out/{slug}_authority_manifest.json  : output SHA-256 plus rule provenance.

Without supplied municipal boundaries the script emits deterministic ~150 m buffered convex-hull
polygons (UTM projection from the config crs_utm) around every drain/road/underpass feature so
point-in-polygon jurisdiction lookups still resolve.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from pyproj import Transformer
from shapely import transform as shapely_transform
from shapely.geometry import mapping, shape
from shapely.geometry.base import BaseGeometry

USER_AGENT = "DrainScope-GIS-Pipeline/1.0"
WGS84 = "EPSG:4326"
BADGE_VERIFIED = "Verified Registry"
BADGE_INFERRED = "Inferred from OSM Class"
DEFAULT_FALLBACK_AUTHORITY = "PWD Delhi — Arterial Road"
DEFAULT_FALLBACK_BASIS = (
    "Fallback rule: arterial road corridor in NCT Delhi maintained by Public Works Department (PWD) Delhi."
)
BUFFER_M = 150.0

SOURCE_LAYERS = (
    ("drains", "drain"),
    ("road_flow", "road"),
    ("underpasses", "underpass"),
)


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _feature_text(props: dict[str, Any], key: str) -> str:
    return str(props.get(key) or "").casefold()


def rule_matches(rule: dict[str, Any], props: dict[str, Any]) -> bool:
    """A rule matches when any listed field value contains any listed substring (casefold)."""
    match = rule.get("match") or {}
    for key, substrings in match.items():
        value = _feature_text(props, key)
        for substring in substrings or []:
            if substring.casefold() in value:
                return True
    return not match  # empty match dicts are explicit catch-all fallback rules.


def assign_authority(props: dict[str, Any], rules: list[dict[str, Any]]) -> tuple[str, str, str]:
    """Return (authority, badge_basis, matched_rule_index) deterministically."""
    for index, rule in enumerate(rules):
        if rule_matches(rule, props):
            authority = str(rule.get("authority") or DEFAULT_FALLBACK_AUTHORITY)
            basis = str(rule.get("basis") or f"Matched authority_rules[{index}] ({authority}).")
            return authority, basis, str(index)
    return DEFAULT_FALLBACK_AUTHORITY, DEFAULT_FALLBACK_BASIS, "fallback"


def _round_coords(coords: list, precision: int = 6) -> list:
    if isinstance(coords[0], (int, float)):
        return [round(float(coords[0]), precision), round(float(coords[1]), precision)]
    return [_round_coords(part, precision) for part in coords]


def polygon_geometry_mapping(geom: BaseGeometry) -> dict[str, Any] | None:
    if geom is None or geom.is_empty or geom.geom_type != "Polygon":
        return None
    mapped = mapping(geom)
    return {
        "type": "Polygon",
        "coordinates": _round_coords(mapped["coordinates"]),
    }


def buffered_hull_polygon(
    geometry: dict[str, Any],
    crs_utm: str,
    buffer_m: float = BUFFER_M,
) -> dict[str, Any] | None:
    """Deterministic UTM convex hull + buffer polygon around any input geometry."""
    try:
        geom = shape(geometry)
    except (ValueError, KeyError, TypeError):
        return None
    if geom.is_empty:
        return None
    to_utm = Transformer.from_crs(WGS84, crs_utm, always_xy=True)
    to_wgs84 = Transformer.from_crs(crs_utm, WGS84, always_xy=True)
    # interleaved=False: shapely passes (x_arr, y_arr) separately to Transformer.transform,
    # matching the pyproj API (transform(xx, yy) -> (xx_out, yy_out)).
    projected = shapely_transform(geom, to_utm.transform, interleaved=False).convex_hull.buffer(buffer_m)
    return polygon_geometry_mapping(shapely_transform(projected, to_wgs84.transform, interleaved=False))


def load_geojson(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def collect_boundary_polygons(raw_dir: Path, slug: str) -> list[dict[str, Any]]:
    """Read supplied municipal boundaries as [{"geometry", "props"}] polygon entries.

    MultiPolygons are split into member Polygons so every emitted feature stays a Polygon.
    """
    boundary_path = raw_dir / f"{slug}_municipal_boundaries.geojson"
    if not boundary_path.is_file():
        return []
    payload = load_geojson(boundary_path)
    entries: list[dict[str, Any]] = []
    for feature in payload.get("features", []):
        geom = shape((feature or {}).get("geometry") or {})
        if geom.is_empty:
            continue
        candidates = list(geom.geoms) if geom.geom_type == "MultiPolygon" else [geom]
        for poly in candidates:
            if poly.geom_type != "Polygon" or poly.is_empty:
                continue
            entries.append({"geometry": poly, "props": dict((feature or {}).get("properties") or {})})
    return entries


def build_authority_layers(
    config: dict[str, Any],
    defaults: dict[str, Any],
    out_dir: Path,
    raw_dir: Path,
) -> dict[str, Any]:
    slug = config["slug"]
    crs_utm = str(config.get("crs_utm") or "EPSG:32643")
    rules = list(defaults.get("authority_rules") or [])
    boundaries = collect_boundary_polygons(raw_dir, slug)

    features: list[dict[str, Any]] = []
    authority_counts: dict[str, int] = {}
    unmatched_layers: list[str] = []

    def emit(geometry_mapping: dict[str, Any] | None, authority: str, badge: str, basis: str) -> None:
        # Features covered by a boundary polygon are not re-emitted as separate polygons:
        # the verified registry polygon itself is emitted once and handles point-in-polygon
        # lookups for all features it contains.  Only features that produce a real output
        # polygon (geometry_mapping is not None) are counted in authority_counts; covered
        # features are already represented by their boundary polygon's count.
        if geometry_mapping is not None:
            features.append(
                {
                    "type": "Feature",
                    "geometry": geometry_mapping,
                    "properties": {"authority": authority, "badge": badge, "basis": basis},
                }
            )
            authority_counts[authority] = authority_counts.get(authority, 0) + 1

    # Verified registry polygons first (highest lookup precedence in the API contract).
    for boundary in boundaries:
        authority, basis, _rule_index = assign_authority(
            {
                "name": boundary["props"].get("name")
                or boundary["props"].get("authority")
                or boundary["props"].get("operator"),
                "operator": boundary["props"].get("operator") or boundary["props"].get("authority"),
            },
            rules,
        )
        declared = boundary["props"].get("authority")
        if declared:
            authority = str(declared)
            basis = (
                f"Supplied municipal boundary polygon '{boundary['props'].get('name') or authority}' "
                f"declares authority '{authority}'."
            )
        else:
            basis = (
                f"Supplied municipal boundary polygon '{boundary['props'].get('name') or authority}' "
                f"rule-matched to {authority}."
            )
        emit(
            polygon_geometry_mapping(boundary["geometry"]),
            authority,
            BADGE_VERIFIED,
            basis,
        )

    boundary_geoms = [boundary["geometry"] for boundary in boundaries]
    covered_count = 0
    for layer_key, layer_kind in SOURCE_LAYERS:
        layer_path = out_dir / f"{slug}_{layer_key}.geojson"
        if not layer_path.is_file():
            unmatched_layers.append(layer_path.name)
            continue
        payload = load_geojson(layer_path)
        for feature in payload.get("features", []):
            props = dict((feature or {}).get("properties") or {})
            geometry = (feature or {}).get("geometry") or {}
            try:
                geom = shape(geometry)
            except (ValueError, KeyError, TypeError):
                continue
            if geom.is_empty:
                continue
            point = geom.representative_point()
            containing = next((poly for poly in boundary_geoms if poly.contains(point)), None)
            if containing is not None:
                covered_count += 1
                boundary = next(b for b in boundaries if b["geometry"] is containing)
                declared = boundary["props"].get("authority")
                authority, basis, _idx = assign_authority(
                    {
                        "name": boundary["props"].get("name") or declared,
                        "operator": boundary["props"].get("operator") or declared,
                    },
                    rules,
                )
                if declared:
                    authority = str(declared)
                basis = (
                    f"{layer_kind.capitalize()} feature lies inside supplied municipal boundary polygon "
                    f"'{boundary['props'].get('name') or authority}' assigned to {authority}."
                )
                emit(
                    None,
                    authority,
                    BADGE_VERIFIED,
                    basis,
                )
            else:
                authority, basis, _rule_index = assign_authority(props, rules)
                emit(
                    buffered_hull_polygon(geometry, crs_utm),
                    authority,
                    BADGE_INFERRED,
                    f"OSM-class rule: {basis}",
                )

    if not features:
        raise SystemExit(
            f"[ERROR] No authority features could be built for '{slug}': expected at least one of "
            + ", ".join(f"{slug}_{key}.geojson" for key, _kind in SOURCE_LAYERS)
            + f" under {out_dir} (or supplied municipal boundaries in {raw_dir})."
        )

    out_dir.mkdir(parents=True, exist_ok=True)
    output_path = out_dir / f"{slug}_authority.geojson"
    output_path.write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, indent=2) + "\n",
        encoding="utf-8",
    )

    manifest_path = out_dir / f"{slug}_authority_manifest.json"
    input_files = []
    for layer_key, _kind in SOURCE_LAYERS:
        layer_path = out_dir / f"{slug}_{layer_key}.geojson"
        if layer_path.is_file():
            input_files.append({"path": str(layer_path), "sha256": sha256_file(layer_path)})
    boundary_path = raw_dir / f"{slug}_municipal_boundaries.geojson"
    if boundary_path.is_file():
        input_files.append({"path": str(boundary_path), "sha256": sha256_file(boundary_path)})

    manifest = {
        "catchment": slug,
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "municipal_boundaries_supplied": bool(boundaries),
        "municipal_boundary_polygon_count": len(boundaries),
        "boundary_verified_feature_count": covered_count,
        "output": {
            "path": str(output_path),
            "sha256": sha256_file(output_path),
            "feature_count": len(features),
        },
        "input_files": input_files,
        "rules": rules,
        "rule_provenance": {
            "source": "configs/hydro_defaults.json authority_rules",
            "badge_semantics": {
                BADGE_VERIFIED: "Authority derived from a supplied municipal boundary polygon.",
                BADGE_INFERRED: "Authority derived from OSM class/name/operator rule matching only.",
            },
            "buffer_m": BUFFER_M,
            "crs_utm": crs_utm,
            "missing_input_layers": unmatched_layers,
        },
        "authority_counts": authority_counts,
    }
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    script_dir = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(
        description=(
            "Build the deterministic {slug}_authority.geojson jurisdiction lookup from existing "
            "OSM-derived drain/road/underpass layers and optional supplied municipal boundaries."
        )
    )
    parser.add_argument("--config", type=Path, default=Path("configs/delhi-ncr.json"))
    parser.add_argument("--defaults", type=Path, default=Path("configs/hydro_defaults.json"))
    parser.add_argument(
        "--out",
        type=Path,
        default=(script_dir / "../../packages/gis-pipeline/data/out").resolve(),
        help="Output directory holding {slug}_authority.geojson and its manifest.",
    )
    parser.add_argument("--raw-dir", type=Path, default=Path("data/raw"))
    args = parser.parse_args()

    config = json.loads(args.config.read_text(encoding="utf-8"))
    defaults = json.loads(args.defaults.read_text(encoding="utf-8"))
    manifest = build_authority_layers(config, defaults, args.out, args.raw_dir)
    badge = BADGE_VERIFIED if manifest["municipal_boundaries_supplied"] else BADGE_INFERRED
    print(
        f"[OK] Wrote {manifest['output']['feature_count']} authority polygons for "
        f"'{config['slug']}' -> {manifest['output']['path']} (boundary mode: {badge}; "
        f"authorities: {', '.join(sorted(manifest['authority_counts']))})"
    )


if __name__ == "__main__":
    main()
