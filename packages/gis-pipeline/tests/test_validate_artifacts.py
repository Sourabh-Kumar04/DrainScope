import json
from pathlib import Path

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import transform_bounds
from shapely.geometry import Point, box

from scripts.extract_flow_paths import prepare_catchment_dem
from scripts.validate_artifacts import validate_and_manifest


def _write_fixture_artifacts(root: Path, *, raster_crs: str = "EPSG:32631") -> tuple[Path, Path, Path]:
    config_path = root / "fixture.json"
    out_dir = root / "data" / "out"
    work_dir = root / "data" / "work" / "fixture"
    raw_dir = root / "data" / "raw"
    out_dir.mkdir(parents=True)
    work_dir.mkdir(parents=True)
    raw_dir.mkdir(parents=True)
    bbox = [0.0, 0.0, 0.01, 0.01]
    config_path.write_text(json.dumps({
        "slug": "fixture",
        "bbox_wgs84": bbox,
        "crs_utm": "EPSG:32631",
        "validation_incidents_filename": "incidents.csv",
        "rasters": {
            "dem_filename": "dem-source.tif",
            "worldcover_filename": "worldcover-source.tif",
            "dem_license": "Test fixture",
        },
    }), encoding="utf-8")

    bounds = transform_bounds("EPSG:4326", "EPSG:32631", *bbox, densify_pts=21)
    if raster_crs != "EPSG:32631":
        bounds = tuple(bbox)
    transform = from_bounds(*bounds, width=40, height=40)
    raster_path = work_dir / "dem_utm.tif"
    with rasterio.open(
        raster_path, "w", driver="GTiff", height=40, width=40, count=1,
        dtype="float32", crs=raster_crs, transform=transform, nodata=-9999,
    ) as dst:
        dst.write(np.full((40, 40), 1.0, dtype=np.float32), 1)

    geographic_transform = from_bounds(*bbox, width=20, height=20)
    for name, dtype, fill in (("dem-source.tif", "float32", 1.0), ("worldcover-source.tif", "uint8", 50)):
        with rasterio.open(
            raw_dir / name, "w", driver="GTiff", height=20, width=20, count=1,
            dtype=dtype, crs="EPSG:4326", transform=geographic_transform, nodata=0 if dtype == "uint8" else -9999,
        ) as dst:
            dst.write(np.full((20, 20), fill, dtype=dtype), 1)
    (raw_dir / "incidents.csv").write_text("lat,lon\n0.005,0.005\n", encoding="utf-8")

    zones = gpd.GeoDataFrame(
        {"zone_id": ["Z1"]}, geometry=[box(0.002, 0.002, 0.004, 0.004)], crs="EPSG:4326"
    )
    zones.to_file(out_dir / "fixture_waterlogging_zones.geojson", driver="GeoJSON")
    h3 = gpd.GeoDataFrame(
        {"h3_id": ["fixture-cell"]}, geometry=[Point(0.003, 0.003)], crs="EPSG:4326"
    )
    h3.to_file(out_dir / "fixture_h3_scores.geojson", driver="GeoJSON")
    h3.to_parquet(out_dir / "fixture_h3_scores.parquet", index=False)
    return config_path, out_dir, work_dir


def test_valid_outputs_include_crs_coverage_hashes_and_provenance(tmp_path: Path):
    config_path, out_dir, work_dir = _write_fixture_artifacts(tmp_path)
    manifest = validate_and_manifest(config_path, out_dir, work_dir)

    assert manifest["catchment_slug"] == "fixture"
    assert len(manifest["input_rasters"]) == 1
    assert len(manifest["source_rasters"]) == 2
    assert manifest["input_rasters"][0]["valid_pixel_fraction"] == 1.0
    assert manifest["vector_outputs"][0]["crs"] == "EPSG:4326"
    assert manifest["tabular_outputs"][0]["feature_count"] == 1
    assert manifest["config"]["sha256"]
    assert manifest["source_files"][0]["path"].endswith("incidents.csv")
    assert len(manifest["source_files"][0]["sha256"]) == 64


def test_raster_with_wrong_crs_is_rejected(tmp_path: Path):
    config_path, out_dir, work_dir = _write_fixture_artifacts(tmp_path, raster_crs="EPSG:4326")
    with pytest.raises(ValueError, match="does not match configured"):
        validate_and_manifest(config_path, out_dir, work_dir)


def test_optional_review_csv_is_hashed_in_manifest(tmp_path: Path):
    config_path, out_dir, work_dir = _write_fixture_artifacts(tmp_path)
    review_path = out_dir / "fixture_micro_drain_frames_review.csv"
    review_path.write_text(
        "image_id,model_status,ground_truth_drain_present\nframe-1,ok,\n",
        encoding="utf-8",
    )

    manifest = validate_and_manifest(config_path, out_dir, work_dir)

    assert manifest["review_outputs"][0]["path"].endswith(review_path.name)
    assert len(manifest["review_outputs"][0]["sha256"]) == 64


def test_flow_dem_is_reprojected_and_cropped_to_configured_extent(tmp_path: Path):
    source = tmp_path / "raw_dem.tif"
    destination = tmp_path / "catchment_dem.tif"
    with rasterio.open(
        source, "w", driver="GTiff", height=100, width=100, count=1,
        dtype="float32", crs="EPSG:4326", transform=from_bounds(77.0, 28.0, 78.0, 29.0, 100, 100),
        nodata=-9999,
    ) as dst:
        dst.write(np.full((100, 100), 200.0, dtype=np.float32), 1)

    prepare_catchment_dem(source, destination, (77.20, 28.55, 77.23, 28.57), "EPSG:32643")
    with rasterio.open(destination) as cropped:
        assert cropped.crs.to_epsg() == 32643
        assert cropped.res == (30.0, 30.0)
        assert cropped.width < 200 and cropped.height < 200
        assert np.ma.count(cropped.read(1, masked=True)) > 0
