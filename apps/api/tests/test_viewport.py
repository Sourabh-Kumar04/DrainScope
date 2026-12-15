import pytest

from app.services.viewport import (
    bbox_intersects,
    filter_features_by_bbox,
    filter_hexes_by_bbox,
    parse_bbox,
)


def test_parse_bbox_valid_and_invalid():
    assert parse_bbox(None) is None
    assert parse_bbox("") is None
    assert parse_bbox("76.9,28.4,77.3,28.7") == (76.9, 28.4, 77.3, 28.7)

    for bad in ("77.3,28.4,76.9,28.7", "76.9,28.4,77.3", "abc,28.4,77.3,28.7", "-200,0,10,10"):
        with pytest.raises(ValueError):
            parse_bbox(bad)


def test_filter_features_by_bbox_and_priority_limit():
    feats = [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [77.01, 28.45]}, "properties": {"ips_score": 0.4}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [77.02, 28.46]}, "properties": {"ips_score": 0.9}},
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [77.50, 28.80]}, "properties": {"ips_score": 0.99}},
    ]
    bbox = (76.95, 28.40, 77.10, 28.50)
    assert bbox_intersects(bbox, (77.0, 28.44, 77.03, 28.47))

    out = filter_features_by_bbox(feats, bbox, limit=1, sort_key="ips_score")
    assert len(out) == 1
    assert out[0]["properties"]["ips_score"] == 0.9


def test_filter_hexes_by_bbox():
    hexes = [
        {"h3_id": "a", "lng": 77.21, "lat": 28.61, "ips_score": 0.72},
        {"h3_id": "b", "lng": 77.22, "lat": 28.62, "ips_score": 0.88},
        {"h3_id": "c", "lng": 76.85, "lat": 28.35, "ips_score": 0.95},
    ]
    out = filter_hexes_by_bbox(hexes, (77.15, 28.55, 77.30, 28.68), limit=1)
    assert [h["h3_id"] for h in out] == ["b"]
