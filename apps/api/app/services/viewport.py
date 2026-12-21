"""Deterministic WGS84 viewport bounding-box filtering for city-scale GeoJSON & H3 responses."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any


def parse_bbox(raw: str | None) -> tuple[float, float, float, float] | None:
    """Parse `min_lng,min_lat,max_lng,max_lat` query string into a validated WGS84 tuple."""
    if raw is None or not raw.strip():
        return None
    parts = [p.strip() for p in raw.split(",")]
    if len(parts) != 4:
        raise ValueError("bbox must contain 4 comma-separated floats: min_lng,min_lat,max_lng,max_lat")
    try:
        min_lng, min_lat, max_lng, max_lat = (float(p) for p in parts)
    except ValueError as exc:
        raise ValueError("bbox values must be valid numbers") from exc

    if not (-180.0 <= min_lng < max_lng <= 180.0 and -90.0 <= min_lat < max_lat <= 90.0):
        raise ValueError("bbox must be valid WGS84 coordinates with min < max")
    return (min_lng, min_lat, max_lng, max_lat)


def bbox_intersects(a: Sequence[float], b: Sequence[float]) -> bool:
    return not (a[2] < b[0] or a[0] > b[2] or a[3] < b[1] or a[1] > b[3])


def _iter_xy(coords: Any):
    if not isinstance(coords, (list, tuple)) or not coords:
        return
    if isinstance(coords[0], (int, float)) and len(coords) >= 2:
        yield float(coords[0]), float(coords[1])
    else:
        for item in coords:
            yield from _iter_xy(item)


def feature_bbox(feature: dict[str, Any]) -> tuple[float, float, float, float] | None:
    props = feature.get("properties") or {}
    cached = props.get("bbox") or props.get("_bbox")
    if isinstance(cached, (list, tuple)) and len(cached) == 4:
        return (float(cached[0]), float(cached[1]), float(cached[2]), float(cached[3]))

    geom = feature.get("geometry") or {}
    xs: list[float] = []
    ys: list[float] = []
    for x, y in _iter_xy(geom.get("coordinates")):
        xs.append(x)
        ys.append(y)
    if not xs:
        return None
    return (min(xs), min(ys), max(xs), max(ys))


def filter_features_by_bbox(
    features: list[dict[str, Any]],
    bbox: tuple[float, float, float, float] | None,
    limit: int | None = None,
    sort_key: str | None = None,
) -> list[dict[str, Any]]:
    if bbox is None:
        matched = list(features)
    else:
        matched = [
            f for f in features
            if (fb := feature_bbox(f)) is not None and bbox_intersects(fb, bbox)
        ]

    if limit is not None and limit > 0 and len(matched) > limit:
        if sort_key:
            matched.sort(
                key=lambda f: float((f.get("properties") or {}).get(sort_key, 0.0)),
                reverse=True,
            )
        matched = matched[:limit]
    return matched


def filter_hexes_by_bbox(
    hexes: list[Any],
    bbox: tuple[float, float, float, float] | None,
    limit: int | None = None,
) -> list[Any]:
    if bbox is None:
        matched = list(hexes)
    else:
        min_lng, min_lat, max_lng, max_lat = bbox
        matched = []
        for hx in hexes:
            lng = hx["lng"] if isinstance(hx, dict) else getattr(hx, "lng", None)
            lat = hx["lat"] if isinstance(hx, dict) else getattr(hx, "lat", None)
            if lng is not None and lat is not None and min_lng <= lng <= max_lng and min_lat <= lat <= max_lat:
                matched.append(hx)

    if limit is not None and limit > 0 and len(matched) > limit:
        matched.sort(
            key=lambda hx: float(hx.get("ips_score", 0.0) if isinstance(hx, dict) else getattr(hx, "ips_score", 0.0)),
            reverse=True,
        )
        matched = matched[:limit]
    return matched
