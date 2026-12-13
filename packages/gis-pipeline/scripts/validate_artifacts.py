"""Validate generated GIS outputs and record a reproducible artifact manifest."""

import argparse
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import geopandas as gpd
import numpy as np
import rasterio
from rasterio.warp import transform_bounds
from shapely.geometry import box

REQUIRED_VECTOR_OUTPUTS = ("{slug}_waterlogging_zones.geojson", "{slug}_h3_scores.geojson")
REQUIRED_PARQUET_OUTPUTS = ("{slug}_h3_scores.parquet",)
OPTIONAL_VECTOR_OUTPUTS = (
    "{slug}_drains.geojson",
    "{slug}_parks.geojson",
    "{slug}_underpasses.geojson",
    "{slug}_flow_paths.geojson",
    "{slug}_road_flow.geojson",
    "{slug}_micro_drains.geojson",
)
OPTIONAL_REVIEW_OUTPUTS = (
    "{slug}_micro_drain_frames_review.csv",
    "{slug}_micro_drain_candidates_review.csv",
    "{slug}_micro_drain_review_metrics.json",
)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _read_source_metadata(path: Path) -> dict[str, Any] | None:
    metadata_path = path.with_suffix(path.suffix + ".source.json")
    if not metadata_path.is_file():
        return None
    metadata = json.loads(metadata_path.read_text(encoding="utf-8"))
    for key in ("retrieved_at_utc", "source_timestamp_utc"):
        timestamp = metadata.get(key)
        if timestamp:
            parsed = datetime.fromisoformat(timestamp)
            if parsed.utcoffset() != UTC.utcoffset(None):
                raise ValueError(f"Source timestamp must be UTC: {metadata_path}")
    return metadata


def _validate_osm_source_metadata(sources: dict[str, Any]) -> None:
    for layer_name, metadata in sources.items():
        if not isinstance(metadata, dict):
            raise TypeError(f"OSM source metadata for {layer_name} must be an object")
        for timestamp in metadata.get("source_timestamps_utc", []):
            parsed = datetime.fromisoformat(timestamp)
            if parsed.utcoffset() != UTC.utcoffset(None):
                raise ValueError(
                    f"OSM source timestamp for {layer_name} must be UTC"
                )
        for timestamp in metadata.get("response_observed_at_utc", []):
            parsed = datetime.fromisoformat(timestamp)
            if parsed.utcoffset() != UTC.utcoffset(None):
                raise ValueError(
                    f"OSM response observation timestamp for {layer_name} must be UTC"
                )


def _wgs84_to_projected_bbox(bbox: list[float], crs: str) -> tuple[float, float, float, float]:
    return transform_bounds("EPSG:4326", crs, *bbox, densify_pts=21)


def inspect_raster(
    path: Path,
    expected_crs: str,
    expected_bounds: tuple[float, float, float, float],
    min_valid_fraction: float = 0.5,
) -> dict[str, Any]:
    with rasterio.open(path) as src:
        if src.crs is None:
            raise ValueError(f"Raster has no CRS: {path}")
        if src.crs != rasterio.crs.CRS.from_string(expected_crs):
            raise ValueError(f"Raster CRS {src.crs} does not match configured {expected_crs}: {path}")
        bounds = (src.bounds.left, src.bounds.bottom, src.bounds.right, src.bounds.top)
        if not box(*bounds).buffer(max(src.res) * 0.05).covers(box(*expected_bounds)):
            raise ValueError(f"Raster does not cover the configured catchment bounds: {path}")
        values = src.read(1, masked=True)
        numeric_values = np.asarray(values.astype("float64").filled(np.nan), dtype=np.float64)
        valid = np.asarray(~np.ma.getmaskarray(values)) & np.isfinite(numeric_values)
        valid_fraction = float(valid.mean()) if valid.size else 0.0
        if not valid.any() or valid_fraction < min_valid_fraction:
            raise ValueError(f"Raster has insufficient valid coverage ({valid_fraction:.1%}): {path}")
        res = tuple(round(abs(float(x)), 4) for x in src.res)
        return {
            "path": str(path),
            "sha256": sha256_file(path),
            "crs": src.crs.to_string(),
            "bounds": [round(float(v), 3) for v in bounds],
            "resolution": list(res),
            "width": src.width,
            "height": src.height,
            "nodata": src.nodata,
            "valid_pixel_fraction": round(valid_fraction, 6),
        }


def inspect_source_raster(path: Path, bbox_wgs84: list[float]) -> dict[str, Any]:
    with rasterio.open(path) as src:
        if src.crs is None:
            raise ValueError(f"Source raster has no CRS: {path}")
        source_bounds_wgs84 = transform_bounds(
            src.crs, "EPSG:4326", *src.bounds, densify_pts=21
        )
        if not box(*source_bounds_wgs84).covers(box(*bbox_wgs84)):
            raise ValueError(f"Source raster does not cover the configured catchment: {path}")
        sampled = src.read(
            1,
            out_shape=(1, min(src.height, 512), min(src.width, 512)),
            masked=True,
        )
        sample_values = sampled.astype("float64").filled(np.nan)
        valid_fraction = float((~np.ma.getmaskarray(sampled) & np.isfinite(sample_values)).mean())
        if valid_fraction < 0.5:
            raise ValueError(f"Source raster has insufficient valid coverage ({valid_fraction:.1%}): {path}")
        result = {
            "path": str(path),
            "sha256": sha256_file(path),
            "crs": src.crs.to_string(),
            "bounds": [round(float(v), 6) for v in src.bounds],
            "bounds_wgs84": [round(float(v), 6) for v in source_bounds_wgs84],
            "resolution": [round(abs(float(v)), 6) for v in src.res],
            "width": src.width,
            "height": src.height,
            "nodata": src.nodata,
            "sampled_valid_pixel_fraction": round(valid_fraction, 6),
        }
    metadata = _read_source_metadata(path)
    if metadata:
        retrieved_at = metadata.get("retrieved_at_utc")
        result["retrieval"] = {
            "source_url": metadata.get("source_url"),
            "retrieved_at_utc": retrieved_at,
            "method": metadata.get("retrieval_method"),
        }
    else:
        result["retrieval"] = {
            "source_url": None,
            "retrieved_at_utc": None,
            "method": None,
        }
    return result


def inspect_vector(
    path: Path,
    bbox_wgs84: list[float],
    *,
    allow_empty: bool = False,
    require_within_extent: bool = False,
) -> dict[str, Any]:
    layer = gpd.read_file(path)
    if layer.crs is None or layer.crs.to_epsg() != 4326:
        raise ValueError(f"Vector output must use EPSG:4326: {path}")
    if layer.empty and not allow_empty:
        raise ValueError(f"Required vector output is empty: {path}")
    if not layer.empty:
        if layer.geometry.isna().any() or layer.geometry.is_empty.any():
            raise ValueError(f"Vector output contains empty geometry: {path}")
        invalid = ~layer.geometry.is_valid
        if invalid.any():
            raise ValueError(f"Vector output contains {int(invalid.sum())} invalid geometries: {path}")
        expected = box(*bbox_wgs84).buffer(0.02)
        # Neighboring parks and drains may cross the rectangular pilot edge; reject
        # detached remote features while allowing those useful edge intersections.
        outside = ~layer.geometry.apply(expected.covers) if require_within_extent else ~layer.geometry.intersects(expected)
        if outside.any():
            qualifier = "outside" if require_within_extent else "detached from"
            raise ValueError(f"Vector output has {int(outside.sum())} feature(s) {qualifier} the buffered catchment extent: {path}")
    result = {
        "path": str(path),
        "sha256": sha256_file(path),
        "crs": layer.crs.to_string(),
        "feature_count": len(layer),
        "geometry_types": sorted(str(value) for value in layer.geom_type.dropna().unique()),
    }
    source_metadata = _read_source_metadata(path)
    if source_metadata is not None:
        result["source_metadata"] = source_metadata
    return result


def validate_and_manifest(
    config_path: Path,
    out_dir: Path,
    work_dir: Path,
    *,
    osm_layer_sources: dict[str, Any] | None = None,
) -> dict[str, Any]:
    config_bytes = config_path.read_bytes()
    config = json.loads(config_bytes)
    slug = config["slug"]
    bbox = [float(v) for v in config["bbox_wgs84"]]
    if len(bbox) != 4 or not (bbox[0] < bbox[2] and bbox[1] < bbox[3]):
        raise ValueError("bbox_wgs84 must contain ordered min longitude, min latitude, max longitude, max latitude")
    osm_layer_sources = osm_layer_sources or {}
    _validate_osm_source_metadata(osm_layer_sources)

    expected_utm_bounds = _wgs84_to_projected_bbox(bbox, config["crs_utm"])
    raster_config = config.get("rasters", {})
    raw_dir = work_dir.parent.parent / "raw"
    dem_options = [
        raw_dir / raster_config.get("dem_filename", ""),
        raw_dir / raster_config.get("dem_fallback_filename", ""),
    ]
    source_dem = next((path for path in dem_options if path.is_file()), None)
    source_worldcover = raw_dir / raster_config.get("worldcover_filename", "")
    if source_dem is None:
        raise ValueError(f"No configured DEM source raster was found in {raw_dir}")
    if not source_worldcover.is_file():
        raise ValueError(f"Configured WorldCover source raster was not found: {source_worldcover}")
    source_rasters = [
        inspect_source_raster(source_dem, bbox),
        inspect_source_raster(source_worldcover, bbox),
    ]
    source_rasters[0]["configured_source"] = (
        raster_config.get("dem_fallback_s3_url")
        if source_dem.name == raster_config.get("dem_fallback_filename")
        else raster_config.get("copernicus_s3_url")
    )
    source_rasters[1]["configured_source"] = raster_config.get("worldcover_s3_url")
    source_rasters[1]["product_year"] = raster_config.get("worldcover_product_year")
    source_files: list[dict[str, str]] = []
    incident_filename = config.get("validation_incidents_filename")
    if incident_filename:
        incident_path = raw_dir / incident_filename
        if not incident_path.is_file():
            raise ValueError(f"Configured validation incident file was not found: {incident_path}")
        source_files.append({"path": str(incident_path), "sha256": sha256_file(incident_path)})
    boundary_filename = config.get("catchment_boundary_filename")
    if boundary_filename:
        if not isinstance(boundary_filename, str) or Path(boundary_filename).name != boundary_filename:
            raise ValueError("catchment_boundary_filename must be a local filename")
        boundary_path = out_dir / boundary_filename
        if not boundary_path.is_file():
            raise ValueError(f"Configured catchment boundary was not found: {boundary_path}")
        boundary = gpd.read_file(boundary_path)
        if boundary.crs is None:
            raise ValueError(f"Configured catchment boundary has no CRS: {boundary_path}")
        boundary = boundary.to_crs("EPSG:4326")
        if boundary.empty or not boundary.geom_type.isin(["Polygon", "MultiPolygon"]).all():
            raise ValueError(f"Configured catchment boundary must contain only Polygon/MultiPolygon features: {boundary_path}")
        if not boundary.geometry.is_valid.all() or boundary.geometry.is_empty.any():
            raise ValueError(f"Configured catchment boundary has invalid/empty geometry: {boundary_path}")
        configured_bbox = config.get("bbox_wgs84")
        if (
            not isinstance(configured_bbox, list)
            or len(configured_bbox) != 4
            or any(
                not isinstance(value, (int, float)) or not np.isfinite(value)
                for value in configured_bbox
            )
            or configured_bbox[0] >= configured_bbox[2]
            or configured_bbox[1] >= configured_bbox[3]
        ):
            raise ValueError("bbox_wgs84 must contain [min_lng, min_lat, max_lng, max_lat]")
        boundary_bounds = boundary.total_bounds
        if (
            boundary_bounds[0] < configured_bbox[0] - 1e-6
            or boundary_bounds[1] < configured_bbox[1] - 1e-6
            or boundary_bounds[2] > configured_bbox[2] + 1e-6
            or boundary_bounds[3] > configured_bbox[3] + 1e-6
        ):
            raise ValueError(
                f"Configured catchment boundary extends beyond bbox_wgs84; "
                f"update the catchment envelope before enabling it: {boundary_path}"
            )
        source_files.append({"path": str(boundary_path), "sha256": sha256_file(boundary_path)})
    rasters: list[dict[str, Any]] = []
    raster_candidates = {
        "dem_utm.tif": (30.0, 0.95),
        "worldcover_utm.tif": (10.0, 0.90),
        "sink_depth.tif": (30.0, 0.01),  # valid sink cells are sparse by definition
        "twi.tif": (30.0, 0.90),
    }
    for name, (nominal_resolution, minimum_coverage) in raster_candidates.items():
        path = work_dir / name
        if not path.exists():
            continue
        info = inspect_raster(path, config["crs_utm"], expected_utm_bounds, minimum_coverage)
        if any(abs(value - nominal_resolution) > nominal_resolution * 0.1 for value in info["resolution"]):
            raise ValueError(f"Raster resolution differs from expected ~{nominal_resolution} m: {path}")
        info["nominal_resolution_m"] = nominal_resolution
        rasters.append(info)
    if not rasters:
        raise ValueError(f"No pipeline rasters found in {work_dir}; cannot validate spatial inputs")

    vectors: list[dict[str, Any]] = []
    required = [out_dir / pattern.format(slug=slug) for pattern in REQUIRED_VECTOR_OUTPUTS]
    required += [out_dir / pattern.format(slug=slug) for pattern in REQUIRED_PARQUET_OUTPUTS]
    missing = [str(path) for path in required if not path.exists()]
    if missing:
        raise ValueError(f"Missing required pipeline output(s): {', '.join(missing)}")

    for pattern in REQUIRED_VECTOR_OUTPUTS:
        vectors.append(inspect_vector(out_dir / pattern.format(slug=slug), bbox, require_within_extent=True))
    for pattern in OPTIONAL_VECTOR_OUTPUTS:
        path = out_dir / pattern.format(slug=slug)
        if path.exists():
            vectors.append(inspect_vector(
                path,
                bbox,
                allow_empty=True,
                require_within_extent=path.name.endswith(("_flow_paths.geojson", "_underpasses.geojson")),
            ))

    parquet_path = out_dir / f"{slug}_h3_scores.parquet"
    parquet = gpd.read_parquet(parquet_path)
    if parquet.crs is None or parquet.crs.to_epsg() != 4326:
        raise ValueError(f"H3 score table must preserve EPSG:4326 CRS metadata: {parquet_path}")
    if parquet.empty:
        raise ValueError(f"H3 score table is empty: {parquet_path}")
    parquet_manifest = {
        "path": str(parquet_path),
        "sha256": sha256_file(parquet_path),
        "crs": parquet.crs.to_string(),
        "feature_count": len(parquet),
    }
    review_outputs = []
    for pattern in OPTIONAL_REVIEW_OUTPUTS:
        path = out_dir / pattern.format(slug=slug)
        if path.is_file():
            review_outputs.append({
                "path": str(path),
                "sha256": sha256_file(path),
                "size_bytes": path.stat().st_size,
            })

    return {
        "schema_version": 1,
        "catchment_slug": slug,
        "generated_at_utc": datetime.now(UTC).isoformat(),
        "config": {
            "path": str(config_path),
            "sha256": hashlib.sha256(config_bytes).hexdigest(),
            "declared_crs": config["crs_utm"],
            "bbox_wgs84": bbox,
            "rasters": config.get("rasters", {}),
        },
        "input_rasters": rasters,
        "source_rasters": source_rasters,
        "osm_layer_sources": osm_layer_sources,
        "source_files": source_files,
        "vector_outputs": vectors,
        "tabular_outputs": [parquet_manifest],
        "review_outputs": review_outputs,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path, default=Path("configs/barapullah.json"))
    parser.add_argument("--out-dir", type=Path, default=Path("data/out"))
    parser.add_argument("--work-dir", type=Path)
    args = parser.parse_args()
    config = json.loads(args.config.read_text(encoding="utf-8"))
    work_dir = args.work_dir or Path("data/work") / config["slug"]
    manifest = validate_and_manifest(args.config, args.out_dir, work_dir)
    manifest_path = args.out_dir / f"{config['slug']}_provenance.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Validated {len(manifest['input_rasters'])} rasters and "
          f"{len(manifest['vector_outputs']) + len(manifest['tabular_outputs']) + len(manifest['review_outputs'])} data artifacts.")
    print(f"Provenance manifest: {manifest_path}")


if __name__ == "__main__":
    main()
