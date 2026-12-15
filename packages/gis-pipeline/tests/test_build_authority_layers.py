import hashlib
import json
from pathlib import Path

import pytest
from shapely.geometry import Point, shape

from scripts.build_authority_layers import assign_authority, build_authority_layers

RULES = [
    {
        "match": {"waterway": ["drain", "canal", "nallah"]},
        "authority": "I&FC Delhi — Drainage Division",
        "basis": "OSM waterway trunk drain.",
    },
    {
        "match": {"highway": ["motorway"], "name": ["nh-"]},
        "authority": "NHAI — National Highway Authority of India",
        "basis": "Motorway / NH-numbered corridor.",
    },
    {
        "match": {"highway": ["residential", "living_street", "unclassified", "service"]},
        "authority": "MCD — Municipal Corporation of Delhi",
        "basis": "Residential/internal street class.",
    },
    {"match": {}, "authority": "PWD Delhi — Arterial Road", "basis": "Fallback arterial corridor rule."},
]


def _write_layers(out_dir: Path, slug: str) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    layers = {
        "drains": [
            {"type": "LineString", "coordinates": [[77.20, 28.56], [77.21, 28.565]]},
        ],
        "road_flow": [
            {"type": "LineString", "coordinates": [[77.22, 28.57], [77.23, 28.575]]},
            {"type": "LineString", "coordinates": [[77.24, 28.575], [77.245, 28.578]]},
        ],
        "underpasses": [
            {"type": "Point", "coordinates": [77.225, 28.568]},
        ],
    }
    props = {
        "drains": [{"name": "Barapullah Nallah", "waterway": "drain"}],
        "road_flow": [
            {"id": "RD-001", "kind": "road", "highway": "primary", "name": "NH-48 Master Corridor"},
            {"id": "RD-002", "kind": "road", "highway": "residential", "name": "Colony Lane"},
        ],
        "underpasses": [{"name": "Minto Bridge Underpass Dip"}],
    }
    for layer, geometries in layers.items():
        features = [
            {"type": "Feature", "geometry": geometry, "properties": properties}
            for geometry, properties in zip(geometries, props[layer], strict=True)
        ]
        (out_dir / f"{slug}_{layer}.geojson").write_text(
            json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8"
        )


def _write_fixture(root: Path, *, with_boundaries: bool) -> tuple[Path, dict, Path, Path]:
    config_path = root / "fixture.json"
    config_path.write_text(
        json.dumps({"slug": "fixture", "bbox_wgs84": [77.0, 28.5, 77.4, 28.7], "crs_utm": "EPSG:32643"}),
        encoding="utf-8",
    )
    config = json.loads(config_path.read_text(encoding="utf-8"))
    out_dir = root / "data" / "out"
    raw_dir = root / "data" / "raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    _write_layers(out_dir, "fixture")

    if with_boundaries:
        boundary = {
            "type": "FeatureCollection",
            "features": [
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Polygon",
                        "coordinates": [[[77.19, 28.55], [77.215, 28.55], [77.215, 28.57], [77.19, 28.57], [77.19, 28.55]]],
                    },
                    "properties": {"name": "South Delhi Municipal Zone", "authority": "MCD — Municipal Corporation of Delhi"},
                }
            ],
        }
        (raw_dir / "fixture_municipal_boundaries.geojson").write_text(
            json.dumps(boundary), encoding="utf-8"
        )
    defaults = {"authority_rules": RULES}
    return config_path, defaults, out_dir, raw_dir


def test_authority_rule_assignment_for_drain_and_road_classes():
    drain = assign_authority({"name": "Barapullah Nallah", "waterway": "drain"}, RULES)
    assert drain[0] == "I&FC Delhi — Drainage Division"
    assert "waterway" in drain[1]

    arterial = assign_authority({"kind": "road", "highway": "primary", "name": "NH-48 Master Corridor"}, RULES)
    assert arterial[0] == "NHAI — National Highway Authority of India"

    colony = assign_authority({"kind": "road", "highway": "residential", "name": "Colony Lane"}, RULES)
    assert colony[0] == "MCD — Municipal Corporation of Delhi"

    underpass = assign_authority({"name": "Minto Bridge Underpass Dip"}, RULES)
    assert underpass[0] == "PWD Delhi — Arterial Road"
    assert "Fallback" in underpass[1]


def test_shipped_rules_cover_required_ncr_authorities():
    defaults = json.loads(Path("configs/hydro_defaults.json").read_text(encoding="utf-8"))
    authorities = {rule["authority"].split(" —")[0] for rule in defaults["authority_rules"]}
    required = {"PWD Delhi", "MCD", "NDMC", "I&FC Delhi", "DDA", "NHAI", "GMDA", "MCG", "NOIDA", "GNIDA", "GNN", "FMDA"}
    assert required <= authorities
    fallback = defaults["authority_rules"][-1]
    assert fallback["match"] == {}
    assert fallback["authority"] == "PWD Delhi — Arterial Road"


def test_output_schema_without_municipal_boundaries(tmp_path: Path):
    _config_path, defaults, out_dir, raw_dir = _write_fixture(tmp_path, with_boundaries=False)

    manifest = build_authority_layers(
        {"slug": "fixture", "crs_utm": "EPSG:32643"}, defaults, out_dir, raw_dir
    )

    payload = json.loads((out_dir / "fixture_authority.geojson").read_text(encoding="utf-8"))
    assert payload["type"] == "FeatureCollection"
    assert len(payload["features"]) == 4
    authorities = set()
    for feature in payload["features"]:
        assert feature["geometry"]["type"] == "Polygon"
        assert set(feature["properties"]) == {"authority", "badge", "basis"}
        assert feature["properties"]["badge"] == "Inferred from OSM Class"
        assert feature["properties"]["basis"].startswith("OSM-class rule:")
        authorities.add(feature["properties"]["authority"])
    assert authorities == {
        "I&FC Delhi — Drainage Division",
        "NHAI — National Highway Authority of India",
        "MCD — Municipal Corporation of Delhi",
        "PWD Delhi — Arterial Road",
    }

    # Buffered ~150 m hull polygons must contain the source geometries they proxy.
    for geometry in [
        {"type": "LineString", "coordinates": [[77.20, 28.56], [77.21, 28.565]]},
        {"type": "LineString", "coordinates": [[77.22, 28.57], [77.23, 28.575]]},
        {"type": "LineString", "coordinates": [[77.24, 28.575], [77.245, 28.578]]},
        {"type": "Point", "coordinates": [77.225, 28.568]},
    ]:
        geom = shape(geometry)
        point = geom.representative_point()
        assert any(
            shape(feature["geometry"]).contains(Point(point.x, point.y))
            for feature in payload["features"]
        )

    assert manifest["municipal_boundaries_supplied"] is False
    assert manifest["output"]["feature_count"] == 4
    assert manifest["output"]["sha256"] == hashlib.sha256(
        (out_dir / "fixture_authority.geojson").read_bytes()
    ).hexdigest()
    assert {entry["path"] for entry in manifest["input_files"]} == {
        str(out_dir / "fixture_drains.geojson"),
        str(out_dir / "fixture_road_flow.geojson"),
        str(out_dir / "fixture_underpasses.geojson"),
    }
    for entry in manifest["input_files"]:
        assert hashlib.sha256(Path(entry["path"]).read_bytes()).hexdigest() == entry["sha256"]


def test_verified_registry_badge_when_municipal_boundaries_present(tmp_path: Path):
    _config_path, defaults, out_dir, raw_dir = _write_fixture(tmp_path, with_boundaries=True)

    manifest = build_authority_layers(
        {"slug": "fixture", "crs_utm": "EPSG:32643"}, defaults, out_dir, raw_dir
    )

    payload = json.loads((out_dir / "fixture_authority.geojson").read_text(encoding="utf-8"))
    verified = [f for f in payload["features"] if f["properties"]["badge"] == "Verified Registry"]
    inferred = [f for f in payload["features"] if f["properties"]["badge"] == "Inferred from OSM Class"]
    assert len(verified) == 1
    assert verified[0]["properties"]["authority"] == "MCD — Municipal Corporation of Delhi"
    assert "declares authority" in verified[0]["properties"]["basis"]

    # The drain endpoint (77.20, 28.56) lies inside the supplied boundary polygon: it must resolve
    # via the verified polygon instead of a buffered hull.
    assert shape(verified[0]["geometry"]).contains(Point(77.20, 28.56))

    inferred_authorities = {f["properties"]["authority"] for f in inferred}
    assert inferred_authorities == {
        "NHAI — National Highway Authority of India",
        "MCD — Municipal Corporation of Delhi",
        "PWD Delhi — Arterial Road",
    }

    assert manifest["municipal_boundaries_supplied"] is True
    assert manifest["boundary_verified_feature_count"] == 1
    assert manifest["authority_counts"]["MCD — Municipal Corporation of Delhi"] == 2


def test_missing_input_layers_fail_loudly(tmp_path: Path):
    config_path = tmp_path / "fixture.json"
    config_path.write_text(json.dumps({"slug": "fixture", "crs_utm": "EPSG:32643"}), encoding="utf-8")
    with pytest.raises(SystemExit, match="No authority features"):
        build_authority_layers(
            {"slug": "fixture", "crs_utm": "EPSG:32643"},
            {"authority_rules": RULES},
            tmp_path / "data" / "out",
            tmp_path / "data" / "raw",
        )
