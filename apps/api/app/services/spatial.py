"""Small GeoJSON boundary helpers shared by API membership checks."""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any


def load_polygon_geometries(path: Path) -> list[dict[str, Any]]:
    """Load polygon members from a GeoJSON geometry, Feature, or FeatureCollection."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise ValueError(f"Could not read catchment boundary GeoJSON: {path.name}") from exc

    if not isinstance(value, dict):
        raise ValueError(  # noqa: TRY004 - malformed file contents are configuration errors.
            f"Catchment boundary GeoJSON must be an object: {path.name}"
        )
    kind = value.get("type")
    if kind == "FeatureCollection":
        features = value.get("features")
        if not isinstance(features, list) or not features:
            raise ValueError(f"Catchment boundary FeatureCollection is empty: {path.name}")
        geometries = []
        for feature in features:
            geometry = feature.get("geometry") if isinstance(feature, dict) else None
            if not isinstance(geometry, dict):
                raise ValueError(  # noqa: TRY004 - malformed file contents are configuration errors.
                    f"Catchment boundary contains a feature without geometry: {path.name}"
                )
            geometries.append(geometry)
    elif kind == "Feature":
        geometry = value.get("geometry")
        if not isinstance(geometry, dict):
            raise ValueError(f"Catchment boundary Feature has no geometry: {path.name}")
        geometries = [geometry]
    else:
        geometries = [value]

    if any(geom.get("type") not in {"Polygon", "MultiPolygon"} for geom in geometries):
        raise ValueError(f"Catchment boundary must contain only Polygon/MultiPolygon geometry: {path.name}")
    if any(not _valid_polygon_geometry(geom) for geom in geometries):
        raise ValueError(f"Catchment boundary must contain valid Polygon/MultiPolygon geometry: {path.name}")
    return geometries


def _valid_polygon_geometry(geometry: dict[str, Any]) -> bool:
    coordinates = geometry.get("coordinates")
    polygons = [coordinates] if geometry.get("type") == "Polygon" else coordinates
    if not isinstance(polygons, list) or not polygons:
        return False
    for polygon in polygons:
        if not isinstance(polygon, list) or not polygon:
            return False
        for ring in polygon:
            if not isinstance(ring, list) or len(ring) < 4 or ring[0] != ring[-1]:
                return False
            for point in ring:
                if not isinstance(point, (list, tuple)) or len(point) < 2:
                    return False
                if any(
                    not isinstance(coordinate, (int, float)) or isinstance(coordinate, bool)
                    for coordinate in point[:2]
                ):
                    return False
                try:
                    lng, lat = float(point[0]), float(point[1])
                except (TypeError, ValueError):
                    return False
                if not (math.isfinite(lng) and math.isfinite(lat) and -180 <= lng <= 180 and -90 <= lat <= 90):
                    return False
            signed_area = sum(
                ring[index][0] * ring[index + 1][1] - ring[index + 1][0] * ring[index][1]
                for index in range(len(ring) - 1)
            )
            if math.isclose(signed_area, 0.0, abs_tol=1e-12):
                return False
    return True


def geometry_bounds(geometries: list[dict[str, Any]]) -> tuple[float, float, float, float]:
    points = [point for geom in geometries for point in _geometry_points(geom)]
    if not points:
        raise ValueError("Catchment boundary has no coordinates")
    lngs, lats = zip(*points, strict=True)
    return min(lngs), min(lats), max(lngs), max(lats)


def point_in_geometries(lng: float, lat: float, geometries: list[dict[str, Any]]) -> bool:
    return any(_point_in_geometry(lng, lat, geom) for geom in geometries)


def _geometry_points(geometry: dict[str, Any]):
    def walk(value):
        if isinstance(value, (list, tuple)) and len(value) >= 2 and all(
            isinstance(coord, (int, float)) for coord in value[:2]
        ):
            yield float(value[0]), float(value[1])
        elif isinstance(value, (list, tuple)):
            for child in value:
                yield from walk(child)

    yield from walk(geometry.get("coordinates", []))


def _on_segment(x: float, y: float, a: list, b: list) -> bool:
    cross = (x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])
    if abs(cross) > 1e-10:
        return False
    return min(a[0], b[0]) - 1e-10 <= x <= max(a[0], b[0]) + 1e-10 and min(a[1], b[1]) - 1e-10 <= y <= max(a[1], b[1]) + 1e-10


def _ring_relation(x: float, y: float, ring: list) -> int:
    """Return 1 inside, 0 outside, or -1 on the ring boundary."""
    inside = False
    for index, first in enumerate(ring[:-1]):
        second = ring[index + 1]
        if _on_segment(x, y, first, second):
            return -1
        if (first[1] > y) != (second[1] > y) and x < (
            (second[0] - first[0]) * (y - first[1]) / (second[1] - first[1]) + first[0]
        ):
            inside = not inside
    return 1 if inside else 0


def _point_in_geometry(x: float, y: float, geometry: dict[str, Any]) -> bool:
    coords = geometry["coordinates"]
    polygons = [coords] if geometry["type"] == "Polygon" else coords
    for polygon in polygons:
        if not polygon:
            continue
        outer = _ring_relation(x, y, polygon[0])
        if outer == 0:
            continue
        if all(_ring_relation(x, y, hole) == 0 for hole in polygon[1:]):
            return True
    return False
