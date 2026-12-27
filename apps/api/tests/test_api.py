import hashlib
import importlib.util
import json
from pathlib import Path

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.dependencies import get_engine
from app.main import app
from app.schemas import ValidationReport
from app.services.simulation import CatchmentEngine, _raster_window_for_wgs84


@pytest.fixture
def test_client(tmp_path: Path):
    df = pd.DataFrame([
        {
            "h3_id": "893da100003ffff",
            "wsi_score": 0.72,
            "ips_score": 0.58,
            "twi_p90": 11.4,
            "sink_max_m": 1.2,
            "impervious_pct": 88.0,
            "nearest_drain_m": 280.0,
            "underpass_trap": True,
            "arterial_road_m": 420.0,
            "park_name": "Jahanpanah City Forest",
            "park_area_sqm": 25000.0,
            "nearest_park_m": 190.0,
        },
        {
            "h3_id": "893da100007ffff",
            "wsi_score": 0.31,
            "ips_score": 0.14,
            "twi_p90": 5.2,
            "sink_max_m": 0.1,
            "impervious_pct": 24.0,
            "nearest_drain_m": 45.0,
            "underpass_trap": False,
            "arterial_road_m": 60.0,
            "park_name": "Deer Park",
            "park_area_sqm": 50000.0,
            "nearest_park_m": 80.0,
        },
    ])
    df.to_parquet(tmp_path / "barapullah_h3_scores.parquet", index=False)

    drains_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"name": "Barapullah Drain", "waterway": "drain"},
                "geometry": {"type": "LineString", "coordinates": [[77.21, 28.54], [77.24, 28.58]]},
            }
        ],
    }
    (tmp_path / "barapullah_drains.geojson").write_text(json.dumps(drains_geojson), encoding="utf-8")

    parks_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"park_name": "Deer Park", "park_area_sqm": 50000.0},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.22, 28.55], [77.225, 28.55], [77.225, 28.555], [77.22, 28.555], [77.22, 28.55]]],
                },
            }
        ],
    }
    (tmp_path / "barapullah_parks.geojson").write_text(json.dumps(parks_geojson), encoding="utf-8")

    zones_geojson = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "zone_id": "Z-001",
                    "contour_band": "High",
                    "area_ha": 1.4,
                    "twi_p90": 11.2,
                    "sink_max_m": 1.1,
                    "impervious_pct": 86.0,
                    "nearest_drain_m": 240.0,
                    "underpass_trap": True,
                    "arterial_road_m": 320.0,
                    "park_name": "Deer Park",
                    "park_area_sqm": 50000.0,
                    "nearest_park_m": 180.0,
                    "twi_n": 0.8,
                    "trap_n": 0.7,
                    "drain_def_n": 0.75,
                    "impact_n": 0.7,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.23, 28.56], [77.232, 28.56], [77.232, 28.562], [77.23, 28.562], [77.23, 28.56]]],
                },
            },
            {
                "type": "Feature",
                "properties": {
                    "zone_id": "Z-BIG",
                    "contour_band": "Critical",
                    "area_ha": 72.5,
                    "twi_p90": 12.0,
                    "sink_max_m": 0.9,
                    "impervious_pct": 80.0,
                    "nearest_drain_m": 300.0,
                    "underpass_trap": False,
                    "arterial_road_m": 500.0,
                    "park_name": "Deer Park",
                    "park_area_sqm": 50000.0,
                    "nearest_park_m": 220.0,
                    "twi_n": 0.85,
                    "trap_n": 0.5,
                    "drain_def_n": 0.8,
                    "impact_n": 0.75,
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.24, 28.57], [77.245, 28.57], [77.245, 28.575], [77.24, 28.575], [77.24, 28.57]]],
                },
            },
        ],
    }
    (tmp_path / "barapullah_waterlogging_zones.geojson").write_text(json.dumps(zones_geojson), encoding="utf-8")

    engine = CatchmentEngine(data_dir=tmp_path)
    app.dependency_overrides[get_engine] = lambda: engine
    backend_options = {"use_uvloop": True} if importlib.util.find_spec("uvloop") else {}
    yield TestClient(app, backend_options=backend_options), tmp_path
    app.dependency_overrides.clear()


def test_health_and_list(test_client):
    client, _ = test_client
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["status"] == "ok"
    assert r.json()["available_catchments"]
    assert "X-Process-Time-Ms" in r.headers
    r_list = client.get("/v1/catchments")
    assert r_list.status_code == 200 and r_list.json()[0]["slug"] == "barapullah"


def test_scenario_delete_cors_preflight(test_client):
    client, _ = test_client
    response = client.options(
        "/v1/workspaces/default/scenarios/SCN-12345678",
        headers={
            "Origin": "http://localhost:3000",
            "Access-Control-Request-Method": "DELETE",
        },
    )
    assert response.status_code == 200
    assert "DELETE" in response.headers["access-control-allow-methods"]


def test_wgs84_bounds_transform_to_raster_crs():
    pytest.importorskip("rasterio")
    from affine import Affine
    from rasterio.io import MemoryFile
    from rasterio.warp import transform as reproject_xy

    # UTM zone 43N, covering the Barapullah pilot area.
    east, north = reproject_xy("EPSG:4326", "EPSG:32643", [77.23], [28.56])
    transform = Affine(10, 0, east[0] - 5000, 0, -10, north[0] + 5000)
    with MemoryFile() as memfile, memfile.open(
        driver="GTiff", height=1000, width=1000, count=1, dtype="uint8",
        crs="EPSG:32643", transform=transform,
    ) as src:
        window = _raster_window_for_wgs84(src, (77.23, 28.56, 77.232, 28.562))
        assert 0 <= window.col_off < src.width
        assert 0 <= window.row_off < src.height
        assert window.width > 0 and window.height > 0


def test_forecast_requires_configured_catchment(test_client):
    client, _ = test_client
    response = client.get("/v1/catchments/najafgarh/forecast")
    assert response.status_code == 400
    assert "No forecast location configured" in response.json()["detail"]


def test_field_incident_rejects_coordinates_outside_configured_bbox(tmp_path: Path):
    engine = CatchmentEngine(data_dir=tmp_path)
    (tmp_path / "barapullah_config.json").write_text(
        json.dumps({"bbox_wgs84": [77.175, 28.515, 77.275, 28.595]}),
        encoding="utf-8",
    )
    request = {
        "location": "Outside pilot boundary",
        "lat": 28.60,
        "lng": 77.23,
        "observed_depth_cm": 35,
    }
    from app.schemas import FieldIncidentCreate

    with pytest.raises(ValueError, match="outside the configured"):
        engine.report_field_incident("barapullah", FieldIncidentCreate(**request))


def test_checked_in_flow_paths_stay_in_buffered_pilot_extent():
    data_dir = Path(__file__).resolve().parents[1] / "data"
    engine = CatchmentEngine(data_dir=data_dir)
    paths = engine.get_flow_paths("delhi-ncr")
    assert paths.source == "dem_d8"
    assert paths.paths
    for path in paths.paths:
        assert len(path.path) == len(path.timestamps)
        for lng, lat in path.path:
            assert 76.80 <= lng <= 77.62
            assert 28.28 <= lat <= 28.92


def test_validation_report_declares_incident_file_checksum():
    data_dir = Path(__file__).resolve().parents[1] / "data"
    report_data = json.loads((data_dir / "delhi-ncr_validation.json").read_text(encoding="utf-8"))
    report = ValidationReport(**report_data)
    source = data_dir / report.source_file
    assert report.source_sha256
    assert report.source_sha256 == hashlib.sha256(source.read_bytes()).hexdigest()


def test_delhi_ncr_ablation_and_calibration_use_waterlogging_incidents():
    from app.schemas import CalibrateWeightsRequest
    from app.services.ablation import compute_ablation_report
    from app.services.calibration import evaluate_calibrated_weights

    data_dir = Path(__file__).resolve().parents[1] / "data"
    ablation = compute_ablation_report(data_dir, "delhi-ncr")
    assert ablation.incident_count == 65
    assert ablation.total_cells == 41154
    assert len(ablation.ablations) == 4
    assert len(ablation.spatial_blocks) == 4

    cal = evaluate_calibrated_weights(
        data_dir,
        "delhi-ncr",
        CalibrateWeightsRequest(w_terrain=0.25, w_impervious=0.35, w_drain_gap=0.20, w_underpass=0.20),
    )
    assert cal.incident_count == 65
    assert cal.calibrated_roc_auc > 0.5


def test_forecast_rejects_incomplete_72_hour_window(monkeypatch):
    from app.services import forecast

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *_args):
            return False

        def read(self):
            payload = {"hourly": {"time": [f"hour-{i}" for i in range(96)], "precipitation": [0.0] * 96}}
            return json.dumps(payload).encode("utf-8")

    monkeypatch.setattr(forecast.urllib.request, "urlopen", lambda *_args, **_kwargs: FakeResponse())
    forecast._CACHE.pop("delhi-ncr", None)
    result = forecast.get_catchment_forecast("delhi-ncr")
    assert result.source == "fallback_monsoon_reference"
    forecast._CACHE.pop("delhi-ncr", None)


def test_h3_storm_and_nbs_directionality(test_client):
    client, _ = test_client
    r_2yr = client.post("/v1/catchments/barapullah/simulate", json={"storm_return_period": "2yr"})
    r_10yr = client.post("/v1/catchments/barapullah/simulate", json={"storm_return_period": "10yr"})
    assert r_2yr.status_code == 200 and r_10yr.status_code == 200
    assert r_10yr.json()["summary"]["mean_wsi"] > r_2yr.json()["summary"]["mean_wsi"]

    r_nbs = client.post(
        "/v1/catchments/barapullah/simulate",
        json={"storm_return_period": "10yr", "nbs_impervious_reduction_pct": 25.0, "park_detention_enabled": True},
    )
    assert r_nbs.status_code == 200
    assert r_nbs.json()["summary"]["mean_wsi"] < r_10yr.json()["summary"]["mean_wsi"]


def test_rational_method_small_catchment_cap(test_client):
    client, _ = test_client
    r = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0, "projection_years": 0})
    assert r.status_code == 200
    by_id = {f["properties"]["zone_id"]: f["properties"] for f in r.json()["zones_geojson"]["features"]}

    # Small zone (1.4 ha <= 50 ha): valid Rational Method peak discharge
    assert by_id["Z-001"]["rational_method_valid"] is True
    assert by_id["Z-001"]["peak_flow_lps"] is not None and by_id["Z-001"]["peak_flow_lps"] > 0

    # Large merged zone (72.5 ha > 50 ha): peak flow suppressed
    assert by_id["Z-BIG"]["rational_method_valid"] is False
    assert by_id["Z-BIG"]["peak_flow_lps"] is None
    assert ">50 ha" in by_id["Z-BIG"]["rational_scope_note"]


def test_stress_scenario_monotonicity(test_client):
    client, _ = test_client
    scores = []
    for yr in (0, 2, 5, 10):
        r = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 50.0, "projection_years": yr})
        assert r.status_code == 200
        scores.append(r.json()["summary"]["mean_wsi"])
    assert scores[0] <= scores[1] <= scores[2] <= scores[3]
    assert scores[3] > scores[0]


def test_variable_rainfall_bounds_and_monotonicity(test_client):
    client, _ = test_client
    r_low = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 10.0})
    r_high = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 150.0})
    assert r_low.status_code == 200 and r_high.status_code == 200
    assert r_high.json()["summary"]["mean_wsi"] > r_low.json()["summary"]["mean_wsi"]

    # Out-of-bounds rainfall rejected by Pydantic
    assert client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 5.0}).status_code == 422
    assert client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 200.0}).status_code == 422


def test_localized_target_zone_isolation(test_client):
    client, _ = test_client
    base = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0}).json()
    base_by_id = {f["properties"]["zone_id"]: f["properties"] for f in base["zones_geojson"]["features"]}

    fix = client.post(
        "/v1/catchments/barapullah/zones",
        json={
            "rainfall_mm_hr": 60.0,
            "nbs_impervious_reduction_pct": 30.0,
            "park_detention_enabled": True,
            "target_zone_ids": ["Z-001"],
        },
    ).json()
    fix_by_id = {f["properties"]["zone_id"]: f["properties"] for f in fix["zones_geojson"]["features"]}

    assert fix_by_id["Z-001"]["wsi_score"] < base_by_id["Z-001"]["wsi_score"]
    assert fix_by_id["Z-BIG"]["wsi_score"] == base_by_id["Z-BIG"]["wsi_score"]


def test_validation_endpoint_unvalidated_default(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah/validation")
    assert r.status_code == 200
    body = r.json()
    assert body["validated"] is False
    assert "Unvalidated" in body["status_label"]


def test_validation_endpoint_with_real_report(test_client):
    client, tmp_path = test_client
    report = {
        "catchment_slug": "barapullah",
        "validated": True,
        "status_label": "Validated Screening · AUC 0.81 · Top-10% Lift 2.9x",
        "source_name": "Delhi Traffic Police Waterlogging List",
        "incident_points_in_aoi": 42,
        "positive_cells": 36,
        "total_cells": 716,
        "roc_auc": 0.81,
        "pr_auc": 0.34,
        "lift_top_10_pct": 2.9,
        "lift_top_20_pct": 2.1,
        "hit_rate_top_20_pct": 42.0,
        "evaluated_at_utc": "2026-11-20T00:00:00Z",
        "notes": "Test validation",
    }
    (tmp_path / "barapullah_validation.json").write_text(json.dumps(report), encoding="utf-8")
    r = client.get("/v1/catchments/barapullah/validation")
    assert r.status_code == 200
    body = r.json()
    assert body["validated"] is True
    assert body["roc_auc"] == 0.81
    assert body["lift_top_10_pct"] == 2.9


def test_methodology_endpoint(test_client):
    client, tmp_path = test_client
    r = client.get("/v1/catchments/barapullah/methodology")
    assert r.status_code == 200
    body = r.json()
    assert body["display_wsi_cutoff"] == 0.38
    assert body["rational_method_max_area_ha"] == 50.0
    assert "unverified" in body["dem_source_name"].lower()
    assert "provenance manifest" in body["dem_license_note"].lower()

    (tmp_path / "barapullah_provenance.json").write_text(
        json.dumps({
            "config": {
                "rasters": {
                    "dem_filename": "copernicus_barapullah.tif",
                    "dem_license": "Copernicus GLO-30 DEM (Open Commercial License).",
                }
            },
            "source_rasters": [
                {"path": "data/raw/copernicus_barapullah.tif", "sha256": "abc123"}
            ],
        }),
        encoding="utf-8",
    )
    r_manifest = client.get("/v1/catchments/barapullah/methodology")
    assert r_manifest.status_code == 200
    body_manifest = r_manifest.json()
    assert body_manifest["dem_source_name"] == "Copernicus DEM GLO-30"
    assert "Copernicus" in body_manifest["dem_license_note"]
    assert "OpenStreetMap" in body["osm_drain_caveat"]


def test_missing_optional_overlays_return_empty_fc(test_client):
    client, _ = test_client
    r_up = client.get("/v1/catchments/barapullah/underpasses")
    assert r_up.status_code == 200
    assert r_up.json() == {"type": "FeatureCollection", "features": []}


def test_drains_and_invalid_slug_blocked(test_client):
    client, _ = test_client
    r_drains = client.get("/v1/catchments/barapullah/drains")
    assert r_drains.status_code == 200
    assert len(r_drains.json()["features"]) == 1
    assert client.get("/v1/catchments/..%2Fetc/hexes").status_code in (400, 404)
    assert client.get("/v1/catchments/bad$slug/validation").status_code == 400


def test_osm_drain_name_and_actions_populated(test_client):
    client, _ = test_client
    r = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0})
    feat = r.json()["zones_geojson"]["features"][0]["properties"]
    assert feat["nearest_drain_name"] == "Barapullah Drain"
    assert len(feat["recommended_actions"]) >= 2
    assert any("OSM" in d["label"] for d in feat["drivers"])


def test_rain_to_flood_threshold_present(test_client):
    client, _ = test_client
    r = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0})
    assert r.status_code == 200
    feat = r.json()["zones_geojson"]["features"][0]["properties"]
    assert 10.0 <= feat["rain_to_flood_mm"] <= 150.0


def test_portfolio_site_screener_inside_and_outside(test_client):
    client, _ = test_client
    payload = {
        "rainfall_mm_hr": 60.0,
        "projection_years": 0,
        "sites": [
            {"name": "Inside Z-001", "lat": 28.561, "lng": 77.231},
            {"name": "Outside AOI", "lat": 19.076, "lng": 72.877},
        ],
    }
    r = client.post("/v1/catchments/barapullah/screen", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert body["total_sites"] == 2
    assert body["in_catchment_count"] == 1
    assert body["sites"][0]["match_type"] == "inside_zone"
    assert body["sites"][0]["matched_zone_id"] == "Z-001"
    assert body["sites"][0]["screening_score_100"] > 50
    assert body["sites"][1]["in_catchment"] is False
    assert body["sites"][1]["match_type"] == "outside_catchment"


def test_incidents_endpoint_reads_csv(test_client):
    client, tmp_path = test_client
    raw_dir = tmp_path.parent / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "delhi_waterlogging_incidents.csv").write_text(
        "name,lat,lon,source\nMoolchand,28.5644,77.2342,Delhi Traffic Police\n",
        encoding="utf-8",
    )
    r = client.get("/v1/catchments/barapullah/incidents")
    assert r.status_code == 200
    feats = r.json()["features"]
    assert len(feats) == 1
    assert feats[0]["properties"]["name"] == "Moolchand"


def test_flow_paths_endpoint(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah/flows")
    assert r.status_code == 200
    body = r.json()
    assert body["catchment_slug"] == "barapullah"
    assert len(body["paths"]) > 0
    first = body["paths"][0]
    assert len(first["path"]) == len(first["timestamps"])
    assert len(first["path"]) >= 2


def test_terrain_patch_endpoint(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah/zones/Z-001/terrain")
    assert r.status_code == 200
    body = r.json()
    n = body["grid_size"]
    assert n == 48
    assert len(body["elevations"]) == n * n
    assert len(body["impervious_mask"]) == n * n
    assert len(body["drain_cells"]) >= 1
    assert body["max_elev_m"] > body["min_elev_m"]


def test_terrain_patch_unknown_zone_404(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah/zones/Z-NOPE/terrain")
    assert r.status_code == 404


def test_simulate_2d_endpoint_mass_balance_and_snapshots(test_client, monkeypatch):
    import numpy as np

    from app.schemas import TerrainPatchResponse
    from app.services.simulation import CatchmentEngine

    client, _ = test_client
    n = 24
    ys, xs = np.mgrid[0:n, 0:n]
    elev = 210.0 + 0.3 * np.hypot(xs - (n - 1) / 2.0, ys - (n - 1) / 2.0)
    patch = TerrainPatchResponse(
        catchment_slug="barapullah",
        zone_id="Z-001",
        grid_size=n,
        cell_size_m=20.0,
        center_lat=28.561,
        center_lng=77.231,
        min_elev_m=round(float(elev.min()), 2),
        max_elev_m=round(float(elev.max()), 2),
        elevations=[round(float(v), 3) for v in elev.ravel()],
        impervious_mask=[0.75] * (n * n),
        drain_cells=[],
        underpass_cells=[],
        sink_max_m=1.1,
        impervious_pct=86.0,
        est_ponding_cm=25,
        nearest_drain_name="Barapullah Drain",
        dem_source="synthetic test patch",
        soil_source="Catchment config K_sat prior (12.0 mm/hr)",
        soil_group="Unmapped (config prior)",
        ksat_mm_hr=[12.0] * (n * n),
        manning_n=[0.05] * (n * n),
    )
    monkeypatch.setattr(
        CatchmentEngine,
        "get_terrain_patch",
        lambda self, slug, zone_id, grid_size=48: patch,
    )
    payload = {
        "rainfall_mm_hr": 70.0,
        "duration_sec": 900.0,
        "grid_size": n,
        "boundary_mode": "closed",
        "snapshot_interval_sec": 450.0,
    }
    r = client.post("/v1/catchments/barapullah/zones/Z-001/sim-2d", json=payload)
    assert r.status_code == 200
    body = r.json()
    assert body["grid_size"] == n
    assert body["rainfall_input_kl"] > 0.0
    assert body["infiltrated_kl"] > 0.0
    assert body["mass_balance_error_pct"] < 1.0
    assert len(body["final_depth_cm"]) == n * n
    assert len(body["snapshots"]) == 2
    assert body["snapshots"][0]["t_sec"] < body["snapshots"][1]["t_sec"]

    clogged = dict(payload, drain_clog_pct=90.0)
    r_clogged = client.post(
        "/v1/catchments/barapullah/zones/Z-001/sim-2d", json=clogged
    )
    assert r_clogged.status_code == 200
    assert r_clogged.json()["peak_depth_cm"] >= body["peak_depth_cm"]


def test_viewport_bbox_and_limit_filters_overlays(test_client):
    client, tmp_path = test_client
    parks_extra = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"park_name": "Deer Park", "park_area_sqm": 50000.0},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.22, 28.55], [77.225, 28.55], [77.225, 28.555], [77.22, 28.555], [77.22, 28.55]]],
                },
            },
            {
                "type": "Feature",
                "properties": {"park_name": "Distant Park", "park_area_sqm": 90000.0},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[76.90, 28.20], [76.91, 28.20], [76.91, 28.21], [76.90, 28.21], [76.90, 28.20]]],
                },
            },
        ],
    }
    (tmp_path / "barapullah_parks.geojson").write_text(json.dumps(parks_extra), encoding="utf-8")

    near_bbox = "77.20,28.54,77.26,28.59"
    r_parks = client.get(f"/v1/catchments/barapullah/parks?bbox={near_bbox}")
    assert r_parks.status_code == 200
    assert {f["properties"]["park_name"] for f in r_parks.json()["features"]} == {"Deer Park"}

    far_bbox = "76.85,28.15,76.95,28.25"
    r_far = client.get(f"/v1/catchments/barapullah/parks?bbox={far_bbox}")
    assert r_far.status_code == 200
    assert {f["properties"]["park_name"] for f in r_far.json()["features"]} == {"Distant Park"}

    r_bad = client.get("/v1/catchments/barapullah/parks?bbox=not,a,bbox")
    assert r_bad.status_code == 400

    centers_fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"h3_id": "893da100003ffff"},
                "geometry": {"type": "Point", "coordinates": [77.23, 28.56]},
            },
            {
                "type": "Feature",
                "properties": {"h3_id": "893da100007ffff"},
                "geometry": {"type": "Point", "coordinates": [76.90, 28.20]},
            },
        ],
    }
    (tmp_path / "barapullah_h3_scores.geojson").write_text(json.dumps(centers_fc), encoding="utf-8")

    r_hexes = client.get(
        f"/v1/catchments/barapullah/hexes?bbox={near_bbox}&limit=1"
    )
    assert r_hexes.status_code == 200
    filtered_hexes = r_hexes.json()["hexes"]
    assert len(filtered_hexes) == 1
    assert filtered_hexes[0]["h3_id"] == "893da100003ffff"
    assert filtered_hexes[0]["lng"] == 77.23
    assert filtered_hexes[0]["lat"] == 28.56

    r_zones_bbox = client.post(
        f"/v1/catchments/barapullah/zones?bbox={near_bbox}",
        json={"rainfall_mm_hr": 60.0},
    )
    assert r_zones_bbox.status_code == 200
    assert r_zones_bbox.json()["summary"]["total_hexes"] > 0


def test_basin_registry_endpoint_lists_configured_basins(test_client):
    client, _ = test_client
    r = client.get("/v1/basins")
    assert r.status_code == 200
    entries = r.json()
    assert entries and entries[0]["slug"] == "barapullah"
    assert entries[0]["status"] in {"active_pilot", "schema_ready"}
    assert entries[0]["city"]
    assert entries[0]["dem_source"]


def test_catchment_meta_exposes_config_physics(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments")
    assert r.status_code == 200
    meta = r.json()[0]
    assert set(meta["wsi_weights"]) >= {"twi", "trap", "runoff", "drain_deficit", "storm"}
    assert set(meta["risk_tier_thresholds"]) >= {"critical", "high", "moderate"}
    assert isinstance(meta["hydrology"], dict)
    assert isinstance(meta["sandbox"], dict)
    assert isinstance(meta["ui"], dict)


def test_terrain_patch_returns_physics_parity_arrays(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah/zones/Z-001/terrain")
    assert r.status_code == 200
    body = r.json()
    n = body["grid_size"]
    assert len(body["ksat_mm_hr"]) == n * n
    assert len(body["manning_n"]) == n * n
    assert body["soil_source"]
    assert all(v > 0.0 for v in body["ksat_mm_hr"])
    assert all(0.0 < v <= 0.35 for v in body["manning_n"])
    assert body["drain_capacity_mm_hr"] > 0.0
    assert body["storm_duration_sec"] >= 60.0


def test_canonical_routes_and_cache_headers(test_client):
    client, _ = test_client
    r_basins = client.get("/v1/basins")
    assert r_basins.status_code == 200
    assert r_basins.headers.get("cache-control") == "public, max-age=300"

    r_legacy_basins = client.get("/v1/workspaces/basins/registry")
    assert r_legacy_basins.status_code == 404

    r_drains = client.get("/v1/catchments/barapullah/drains")
    assert r_drains.status_code == 200
    assert r_drains.headers.get("cache-control") == "public, max-age=120"

    schema = client.get("/openapi.json").json()
    paths = schema["paths"]
    assert "/v1/street/depth" in paths
    assert "/v1/basins" in paths
    assert "post" in paths["/v1/catchments/{slug}/reports"]
    assert "/v1/workspaces/basins/registry" not in paths
    assert "/v1/catchments/street/depth-flood" not in paths
    assert "/v1/catchments/{slug}/incidents/report" not in paths


def test_new_insights_routes(test_client):
    client, _ = test_client
    r_cmp = client.post(
        "/v1/catchments/barapullah/compare",
        json={
            "baseline": {"rainfall_mm_hr": 60.0},
            "candidate": {"rainfall_mm_hr": 60.0, "nbs_impervious_reduction_pct": 20.0},
            "top_k": 5,
        },
    )
    assert r_cmp.status_code == 200
    cmp_body = r_cmp.json()
    assert "delta" in cmp_body and "mean_wsi_delta" in cmp_body["delta"]

    r_exp = client.get("/v1/catchments/barapullah/export?layer=underpasses&format=csv")
    assert r_exp.status_code == 200
    assert "text/csv" in r_exp.headers.get("content-type", "")
    assert r_exp.headers.get("cache-control") == "private, no-store"
    assert r_exp.headers.get("x-content-type-options") == "nosniff"

    r_exp_geo = client.get("/v1/catchments/barapullah/export?layer=drains&format=geojson")
    assert r_exp_geo.status_code == 200
    assert r_exp_geo.json()["type"] == "FeatureCollection"

    r_search = client.get("/v1/catchments/barapullah/search?q=barapullah")
    assert r_search.status_code == 200
    assert "results" in r_search.json()

    r_alerts = client.get("/v1/catchments/barapullah/alerts")
    assert r_alerts.status_code == 200
    assert r_alerts.json()["alert_level"] in {"normal", "watch", "advisory", "warning"}


def test_short_canonical_routes_and_security_headers(test_client):
    client, _ = test_client
    r_cmp = client.post(
        "/v1/catchments/barapullah/compare",
        json={"baseline": {"rainfall_mm_hr": 60.0}, "candidate": {"rainfall_mm_hr": 80.0}},
    )
    assert r_cmp.status_code == 200
    assert r_cmp.headers.get("x-content-type-options") == "nosniff"
    assert r_cmp.headers.get("x-frame-options") == "DENY"
    assert r_cmp.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert "geolocation=()" in r_cmp.headers.get("permissions-policy", "")
    assert client.get("/v1/catchments/barapullah/sources").status_code == 200
    assert client.get("/v1/catchments/barapullah/flows").status_code == 200
    assert client.get("/v1/catchments/barapullah/micro").status_code == 200

    paths = client.get("/openapi.json").json()["paths"]
    for short_path in (
        "/v1/street/depth",
        "/v1/catchments/{slug}/compare",
        "/v1/catchments/{slug}/zones",
        "/v1/catchments/{slug}/reports",
        "/v1/catchments/{slug}/reports/{report_id}/review",
        "/v1/catchments/{slug}/sources",
        "/v1/catchments/{slug}/sar",
        "/v1/catchments/{slug}/flows",
        "/v1/catchments/{slug}/micro",
        "/v1/catchments/{slug}/zones/{zone_id}/terrain",
        "/v1/catchments/{slug}/zones/{zone_id}/sim-2d",
    ):
        assert short_path in paths, f"Missing short route {short_path}"

    for legacy_path in (
        "/v1/street/depth-flood",
        "/v1/catchments/{slug}/scenarios/compare",
        "/v1/catchments/{slug}/zones/simulate",
        "/v1/catchments/{slug}/incidents/reports",
        "/v1/catchments/{slug}/data-sources",
        "/v1/catchments/{slug}/sar-flood-mask",
        "/v1/catchments/{slug}/flow-paths",
        "/v1/catchments/{slug}/micro-drains",
        "/v1/catchments/{slug}/zones/{zone_id}/terrain-patch",
        "/v1/catchments/{slug}/zones/{zone_id}/simulate-2d",
    ):
        assert legacy_path not in paths, f"Legacy route should be removed: {legacy_path}"


def test_zone_history_route(test_client):
    client, _ = test_client
    zones = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0}).json()
    zid = zones["zones_geojson"]["features"][0]["properties"]["zone_id"]
    r = client.get(f"/v1/catchments/barapullah/zones/{zid}/history")
    assert r.status_code == 200
    body = r.json()
    assert body["zone_id"] == zid
    assert isinstance(body["nearby_incidents"], list)
    assert client.get("/v1/catchments/barapullah/zones/MISSING-ZONE/history").status_code == 404


def test_zone_history_finds_below_cutoff_zone(test_client):
    client, _ = test_client
    zones = client.post(
        "/v1/catchments/barapullah/zones",
        json={"rainfall_mm_hr": 10.0, "include_below_cutoff_zones": True},
    ).json()
    zid = zones["zones_geojson"]["features"][0]["properties"]["zone_id"]
    r = client.get(f"/v1/catchments/barapullah/zones/{zid}/history")
    assert r.status_code == 200
    assert r.json()["zone_id"] == zid


def test_single_catchment_meta_endpoint(test_client):
    client, _ = test_client
    r = client.get("/v1/catchments/barapullah")
    assert r.status_code == 200
    assert r.json()["slug"] == "barapullah"
    assert client.get("/v1/catchments/does-not-exist").status_code == 404


def test_search_finds_parks_landmarks_and_deduplicates(test_client):
    import json

    client, tmp_path = test_client
    parks = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"park_name": "Deer Park", "park_area_sqm": 50000.0},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.19, 28.55], [77.20, 28.55], [77.20, 28.56], [77.19, 28.56], [77.19, 28.55]]],
                },
            },
            {
                "type": "Feature",
                "properties": {"park_name": "Deer Park", "park_area_sqm": 12000.0},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.191, 28.551], [77.192, 28.551], [77.192, 28.552], [77.191, 28.552], [77.191, 28.551]]],
                },
            },
        ],
    }
    (tmp_path / "barapullah_parks.geojson").write_text(json.dumps(parks))
    cfg_path = tmp_path / "barapullah_config.json"
    cfg = json.loads(cfg_path.read_text()) if cfg_path.exists() else {}
    cfg["landmarks"] = [
        {"label": "ITO Crossing", "subtitle": "Ring Rd", "lat": 28.6289, "lng": 77.241, "zoom": 14.8},
    ]
    cfg_path.write_text(json.dumps(cfg))

    r_park = client.get("/v1/catchments/barapullah/search?q=deer")
    assert r_park.status_code == 200
    assert r_park.json()["total"] == 1
    assert r_park.json()["results"][0]["name"] == "Deer Park"
    assert r_park.json()["results"][0]["layer"] == "park"

    r_lm = client.get("/v1/catchments/barapullah/search?q=ito")
    assert r_lm.status_code == 200
    assert r_lm.json()["results"][0]["name"] == "ITO Crossing"


def test_drain_clog_pct_increases_mean_wsi(test_client):
    client, _ = test_client
    base = client.post(
        "/v1/catchments/barapullah/zones",
        json={"rainfall_mm_hr": 60.0, "drain_clog_pct": 0.0},
    ).json()
    clogged = client.post(
        "/v1/catchments/barapullah/zones",
        json={"rainfall_mm_hr": 60.0, "drain_clog_pct": 80.0},
    ).json()
    assert base["summary"]["drain_clog_pct"] == 0.0
    assert clogged["summary"]["drain_clog_pct"] == 80.0
    assert clogged["summary"]["mean_wsi"] >= base["summary"]["mean_wsi"]


def test_zone_history_sar_polygon_containment(test_client):
    import json

    client, tmp_path = test_client
    zones = client.post("/v1/catchments/barapullah/zones", json={"rainfall_mm_hr": 60.0}).json()
    feat = zones["zones_geojson"]["features"][0]
    zid = feat["properties"]["zone_id"]
    cx = feat["properties"]["centroid_lng"]
    cy = feat["properties"]["centroid_lat"]
    sar_fc = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"source": "test_sar"},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [
                        [
                            [cx - 0.01, cy - 0.01],
                            [cx + 0.01, cy - 0.01],
                            [cx + 0.01, cy + 0.01],
                            [cx - 0.01, cy + 0.01],
                            [cx - 0.01, cy - 0.01],
                        ]
                    ],
                },
            }
        ],
    }
    (tmp_path / "barapullah_sar_flood_mask.geojson").write_text(json.dumps(sar_fc))
    r = client.get(f"/v1/catchments/barapullah/zones/{zid}/history")
    assert r.status_code == 200
    assert r.json()["sar_mask_available"] is True
    assert r.json()["sar_overlap_detected"] is True


def test_hyetographs_endpoint(test_client):
    import json

    client, tmp_path = test_client
    empty_res = client.get("/v1/catchments/barapullah/hyetographs")
    assert empty_res.status_code == 200
    assert empty_res.json() == {"slug": "barapullah", "events": []}

    payload = {
        "slug": "barapullah",
        "events": [
            {
                "label": "test_storm",
                "start": "2024-06-28",
                "end": "2024-06-29",
                "steps_mm_hr": [9.5, 11.1, 6.7],
                "step_times_utc": ["2024-06-28T00:00:00Z", "2024-06-28T00:30:00Z", "2024-06-28T01:00:00Z"],
                "peak_1h_mm_hr": 10.3,
            }
        ],
    }
    (tmp_path / "barapullah_rainfall_hyetographs.json").write_text(json.dumps(payload))
    res = client.get("/v1/catchments/barapullah/hyetographs")
    assert res.status_code == 200
    data = res.json()
    assert data["slug"] == "barapullah"
    assert len(data["events"]) == 1
    assert data["events"][0]["label"] == "test_storm"
    assert data["events"][0]["peak_1h_mm_hr"] == 10.3


def test_sar_manifest_endpoint(test_client):
    import json

    client, tmp_path = test_client
    empty_res = client.get("/v1/catchments/barapullah/sar/manifest")
    assert empty_res.status_code == 200
    assert empty_res.json()["granule_count"] == 0
    assert empty_res.json()["polygon_mask_ready"] is False

    manifest = {
        "catchment": "barapullah",
        "temporal_window": ["2023-07-08", "2023-07-20"],
        "granule_count": 1,
        "granules": [
            {
                "collection": "OPERA_L3_DSWX-HLS_V1",
                "granule_id": "OPERA_L3_DSWx-HLS_T43RFM_20230708",
                "time_start": "2023-07-08T05:41:12Z",
                "time_end": "2023-07-08T05:41:12Z",
            }
        ],
    }
    (tmp_path / "barapullah_opera_sar_manifest.json").write_text(json.dumps(manifest))
    res = client.get("/v1/catchments/barapullah/sar/manifest")
    assert res.status_code == 200
    data = res.json()
    assert data["granule_count"] == 1
    assert data["temporal_window"] == ["2023-07-08", "2023-07-20"]
    assert data["granules"][0]["collection"] == "OPERA_L3_DSWX-HLS_V1"


def test_zones_include_geometry_false(test_client):
    client, _ = test_client
    res = client.post(
        "/v1/catchments/barapullah/zones?include_geometry=false",
        json={"rainfall_mm_hr": 60.0},
    )
    assert res.status_code == 200
    feats = res.json()["zones_geojson"]["features"]
    assert len(feats) > 0
    assert all(f["geometry"] is None for f in feats)
    assert all("zone_id" in f["properties"] for f in feats)


def test_gemini_429_retries_fallback_and_marks_structured(monkeypatch):
    import json
    import urllib.error

    from app.services import gemini_brief

    seen_urls: list[str] = []
    valid_text = json.dumps(
        {
            "executive_summary": "Zone Z-1 screens as High risk under the 60 mm/hr rainfall scenario.",
            "field_checklist": ["Inspect storm grates", "Verify outfall clearance"],
            "cause_assessment": ["Low-lying road trap"],
            "prevention_actions": ["Pre-monsoon desilting"],
            "historical_summary": "No incidents recorded.",
            "documented_temporary_fixes": "Not found.",
            "responsible_authority": "Not identified.",
        }
    )

    def fake_request(url, payload, headers, timeout):
        seen_urls.append(url)
        if "gemini-3.5-flash-lite" in url:
            raise urllib.error.HTTPError(url, 429, "Rate Limited", None, None)
        return {
            "candidates": [
                {
                    "content": {"parts": [{"text": valid_text}]},
                    "groundingMetadata": {},
                }
            ]
        }

    monkeypatch.setattr(gemini_brief, "_request_json", fake_request)
    res = gemini_brief._gemini_generate("fake-key", "gemini-3.5-flash-lite", "sys", "prompt")
    assert res is not None
    assert any("gemini-3.8-flash" in u for u in seen_urls)
    assert res["synthesis_mode"] == "gemini_structured"
