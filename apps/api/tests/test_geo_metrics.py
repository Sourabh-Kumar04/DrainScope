import json
from pathlib import Path

from app.services.geo_metrics import (
    _point_in_geometry,
    load_aoi_incidents,
    ranking_metrics,
    tag_positive_cells,
)


def test_incident_labels_match_canonical_pipeline_report():
    data_dir = Path(__file__).resolve().parents[1] / "data"
    points = load_aoi_incidents(data_dir / "delhi-ncr_waterlogging_incidents.csv")
    cells = tag_positive_cells(data_dir / "delhi-ncr_h3_scores.geojson", points)
    report = json.loads((data_dir / "delhi-ncr_validation.json").read_text(encoding="utf-8"))

    assert len(points) == report["incident_points_in_aoi"] == 65
    assert sum(cell["pos"] for cell in cells) == report["positive_cells"] == 61
    assert ranking_metrics(cells, "wsi") == (
        report["roc_auc"],
        report["pr_auc"],
        report["lift_top_10_pct"],
        report["hit_rate_top_20_pct"],
    )


def test_incident_loading_uses_configured_pilot_bounds(tmp_path: Path):
    incident_path = tmp_path / "pilot_incidents.csv"
    incident_path.write_text(
        "name,lat,lon\ninside,28.55,77.23\noutside,28.60,77.23\n",
        encoding="utf-8",
    )
    (tmp_path / "pilot_config.json").write_text(
        json.dumps({"bbox_wgs84": [77.20, 28.52, 77.26, 28.58]}),
        encoding="utf-8",
    )

    assert load_aoi_incidents(incident_path) == [(28.55, 77.23)]


def test_point_in_polygon_respects_holes_and_multipolygons():
    polygon = {
        "type": "Polygon",
        "coordinates": [
            [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
            [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]],
        ],
    }
    multipolygon = {
        "type": "MultiPolygon",
        "coordinates": [
            [[[10, 10], [12, 10], [12, 12], [10, 12], [10, 10]]],
            [[[20, 20], [22, 20], [22, 22], [20, 22], [20, 20]]],
        ],
    }

    assert _point_in_geometry(0.5, 0.5, polygon)
    assert not _point_in_geometry(2, 2, polygon)
    assert not _point_in_geometry(1, 2, polygon)
    assert not _point_in_geometry(0, 2, polygon)
    assert _point_in_geometry(21, 21, multipolygon)
    assert not _point_in_geometry(15, 15, multipolygon)
