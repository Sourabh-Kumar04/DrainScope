"""Click-anywhere location inspector endpoint tests."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.dependencies import get_engine
from app.main import app
from app.services.simulation import CatchmentEngine


@pytest.fixture
def inspect_client(tmp_path: Path):
    config = {
        "slug": "barapullah",
        "display_name": "Barapullah",
        "region_label": "South Delhi",
        "bbox_wgs84": [77.175, 28.515, 77.275, 28.595],
        "default_rainfall_mm_hr": 60,
        "wsi_weights": {"twi": 0.25, "trap": 0.2, "runoff": 0.2, "drain_deficit": 0.2, "storm": 0.15},
        "risk_tier_thresholds": {"critical": 0.68, "high": 0.52, "moderate": 0.38},
        "hydrology": {"default_rainfall_mm_hr": 60.0, "storm_to_mm": {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0}},
        "sandbox": {"k_sat_pervious_mm_hr": 12.0, "soil_group": "B (config prior)"},
        "brief": {"nearby_incident_radius_m": 1500, "nearby_incident_limit": 8},
    }
    (tmp_path / "barapullah_config.json").write_text(json.dumps(config), encoding="utf-8")

    drains = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"name": "Barapullah Drain", "waterway": "drain"},
                "geometry": {"type": "LineString", "coordinates": [[77.21, 28.54], [77.24, 28.58]]},
            }
        ],
    }
    (tmp_path / "barapullah_drains.geojson").write_text(json.dumps(drains), encoding="utf-8")

    parks = {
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
    (tmp_path / "barapullah_parks.geojson").write_text(json.dumps(parks), encoding="utf-8")

    zones = {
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
            }
        ],
    }
    (tmp_path / "barapullah_waterlogging_zones.geojson").write_text(json.dumps(zones), encoding="utf-8")

    raw_dir = tmp_path.parent / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    (raw_dir / "delhi_waterlogging_incidents.csv").write_text(
        "name,lat,lon,source\nMoolchand Underpass,28.5644,77.2342,Delhi Traffic Police\n",
        encoding="utf-8",
    )

    engine = CatchmentEngine(data_dir=tmp_path)
    app.dependency_overrides[get_engine] = lambda: engine
    yield TestClient(app), tmp_path
    app.dependency_overrides.clear()


def test_inspect_inside_zone_returns_full_drawer(inspect_client):
    client, _ = inspect_client
    r = client.get(
        "/v1/catchments/barapullah/inspect",
        params={"lat": 28.561, "lng": 77.231, "rainfall_mm_hr": 60.0},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["in_catchment"] is True
    assert body["matched_zone_id"] == "Z-001"
    assert body["matched_hotspot_id"]
    assert body["risk_tier"] in {"Low", "Moderate", "High", "Critical"}
    assert body["est_ponding_cm"] >= 0
    assert body["screening_score_100"] > 0
    assert body["soil_group"]
    assert body["ksat_mm_hr"] > 0.0
    assert len(body["projections"]) == 3
    assert {p["projection_years"] for p in body["projections"]} == {2, 5, 10}
    assert body["responsible_authority"]["badge"] == "Inferred from OSM Class"
    assert len(body["recommended_solutions"]) >= 2
    assert any(s["kind"] == "engineering" for s in body["recommended_solutions"])
    incidents = body["nearby_incidents"]
    assert incidents and incidents[0]["name"] == "Moolchand Underpass"
    assert incidents[0]["source"] == "Delhi Traffic Police"
    assert incidents[0]["sar_flood_mask_overlap"] is False
    assert body["sar_mask_available"] is False


def test_inspect_outside_boundary_omits_predictions(inspect_client):
    client, _ = inspect_client
    r = client.get(
        "/v1/catchments/barapullah/inspect",
        params={"lat": 19.076, "lng": 72.877},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["in_catchment"] is False
    assert body["matched_zone_id"] is None
    assert body["risk_tier"] is None
    assert body["recommended_solutions"] == []
    assert body["responsible_authority"]["name"]


def test_inspect_verified_authority_registry_and_sar_overlap(inspect_client):
    client, tmp_path = inspect_client
    authority = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {
                    "authority": "PWD Delhi — Arterial Road",
                    "basis": "Drainage Master Plan jurisdiction polygon",
                },
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.22, 28.55], [77.24, 28.55], [77.24, 28.57], [77.22, 28.57], [77.22, 28.55]]],
                },
            }
        ],
    }
    (tmp_path / "barapullah_authority.geojson").write_text(json.dumps(authority), encoding="utf-8")
    sar_mask = {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "properties": {"label": "Observed SAR Water Gain (Jul 2023)"},
                "geometry": {
                    "type": "Polygon",
                    "coordinates": [[[77.23, 28.56], [77.24, 28.56], [77.24, 28.57], [77.23, 28.57], [77.23, 28.56]]],
                },
            }
        ],
    }
    (tmp_path / "barapullah_sar_flood_mask.geojson").write_text(json.dumps(sar_mask), encoding="utf-8")

    r = client.get(
        "/v1/catchments/barapullah/inspect",
        params={"lat": 28.561, "lng": 77.231},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["responsible_authority"]["badge"] == "Verified Registry"
    assert body["responsible_authority"]["name"] == "PWD Delhi — Arterial Road"
    assert body["sar_mask_available"] is True
    assert body["nearby_incidents"][0]["sar_flood_mask_overlap"] is True


def test_inspect_rejects_out_of_bounds_query_params(inspect_client):
    client, _ = inspect_client
    r = client.get(
        "/v1/catchments/barapullah/inspect",
        params={"lat": 95.0, "lng": 77.23},
    )
    assert r.status_code == 422
