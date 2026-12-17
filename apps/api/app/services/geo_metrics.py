import csv
import json
from pathlib import Path

from app.services.spatial import load_polygon_geometries


def geom_centroid(geom: dict) -> tuple[float, float]:
    gtype, coords = geom.get("type", ""), geom.get("coordinates", [])
    pts: list[tuple[float, float]] = []
    if gtype == "Point" and len(coords) >= 2:
        pts.append((float(coords[0]), float(coords[1])))
    elif gtype == "Polygon" and coords:
        pts.extend((float(c[0]), float(c[1])) for c in coords[0])
    elif gtype == "MultiPolygon" and coords:
        for poly in coords:
            if poly and poly[0]:
                pts.extend((float(c[0]), float(c[1])) for c in poly[0])
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)) if pts else (0.0, 0.0)


def _point_in_ring(lng: float, lat: float, ring: list[list[float]]) -> bool | None:
    """Ray-cast a WGS84 point against a ring; return None on its boundary."""
    if len(ring) < 4:
        return False
    inside = False
    for index, (x1, y1) in enumerate(ring):
        x2, y2 = ring[(index + 1) % len(ring)]
        cross = (lng - x1) * (y2 - y1) - (lat - y1) * (x2 - x1)
        if abs(cross) < 1e-12 and min(x1, x2) <= lng <= max(x1, x2) and min(y1, y2) <= lat <= max(y1, y2):
            return None
        if (y1 > lat) != (y2 > lat) and lng < (x2 - x1) * (lat - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def _point_in_geometry(lng: float, lat: float, geometry: dict) -> bool:
    """Match the pipeline's point-within-cell labels for Polygon/MultiPolygon GeoJSON."""
    geometry_type = geometry.get("type")
    coordinates = geometry.get("coordinates") or []
    polygons = [coordinates] if geometry_type == "Polygon" else coordinates if geometry_type == "MultiPolygon" else []
    for polygon in polygons:
        if not polygon or _point_in_ring(lng, lat, polygon[0]) is not True:
            continue
        if any(_point_in_ring(lng, lat, hole) is not False for hole in polygon[1:]):
            continue
        return True
    return False


def _slug_from_incidents_path(inc_path: Path) -> str:
    name = inc_path.name
    for suffix in ("_waterlogging_incidents.csv", "_incidents.csv"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    return inc_path.stem


def resolve_incidents_csv(data_dir: Path, slug: str) -> Path:
    """Resolve the canonical historical waterlogging CSV for a catchment slug."""
    config_candidates = [
        data_dir / f"{slug}_config.json",
        data_dir.parent.parent / "configs" / f"{slug}.json",
    ]
    for cfg_path in config_candidates:
        if cfg_path.is_file():
            try:
                cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
                inc_name = cfg.get("validation_incidents_filename")
                if isinstance(inc_name, str) and Path(inc_name).name == inc_name:
                    for cand in (data_dir / inc_name, data_dir.parent / "raw" / inc_name):
                        if cand.is_file():
                            return cand
            except (OSError, json.JSONDecodeError):
                pass
    for name in (f"{slug}_waterlogging_incidents.csv", f"{slug}_incidents.csv"):
        cand = data_dir / name
        if cand.is_file():
            return cand
    return data_dir / f"{slug}_incidents.csv"


def _configured_bbox(inc_path: Path) -> tuple[float, float, float, float]:
    slug = _slug_from_incidents_path(inc_path)
    config_candidates = [
        inc_path.with_name(f"{slug}_config.json"),
        inc_path.parent.parent / "configs" / f"{slug}.json",
    ]
    config_path = next((path for path in config_candidates if path.is_file()), None)
    if config_path is not None:
        config = json.loads(config_path.read_text(encoding="utf-8"))
        bbox = config.get("bbox_wgs84")
        if isinstance(bbox, list) and len(bbox) == 4:
            return tuple(float(value) for value in bbox)
    h3_path = inc_path.with_name(f"{slug}_h3_scores.geojson")
    if h3_path.is_file():
        feats = json.loads(h3_path.read_text(encoding="utf-8")).get("features", [])
        coords = [geom_centroid(f.get("geometry") or {}) for f in feats if f.get("geometry")]
        if coords:
            xs, ys = [c[0] for c in coords], [c[1] for c in coords]
            return (min(xs) - 0.01, min(ys) - 0.01, max(xs) + 0.01, max(ys) + 0.01)
    return (-180.0, -90.0, 180.0, 90.0)


def _configured_boundary(inc_path: Path) -> list[dict] | None:
    slug = _slug_from_incidents_path(inc_path)
    config_candidates = [
        inc_path.with_name(f"{slug}_config.json"),
        inc_path.parent.parent / "configs" / f"{slug}.json",
    ]
    config_path = next((path for path in config_candidates if path.is_file()), None)
    if config_path is None:
        return None
    config = json.loads(config_path.read_text(encoding="utf-8"))
    filename = config.get("catchment_boundary_filename")
    if not filename:
        return None
    if not isinstance(filename, str) or Path(filename).name != filename:
        raise ValueError("catchment_boundary_filename must be a local filename")
    boundary_path = inc_path.parent / filename
    if not boundary_path.is_file():
        raise FileNotFoundError(f"Configured catchment boundary is missing: {filename}")
    return load_polygon_geometries(boundary_path)


def ranking_metrics(cells: list[dict], key: str) -> tuple[float, float, float, float]:
    ordered = sorted(cells, key=lambda c: -float(c[key]))
    n_total = len(ordered)
    n_pos = sum(int(c["pos"]) for c in ordered)
    if n_total == 0 or n_pos == 0:
        return (0.0, 0.0, 0.0, 0.0)
    n_neg = max(1, n_total - n_pos)
    tps = fps = 0
    prev_tpr = prev_fpr = roc_auc = pr_sum = 0.0
    for rank, c in enumerate(ordered, start=1):
        if c["pos"] == 1:
            tps += 1
            pr_sum += tps / rank
        else:
            fps += 1
        tpr, fpr = tps / n_pos, fps / n_neg
        roc_auc += 0.5 * (tpr + prev_tpr) * (fpr - prev_fpr)
        prev_tpr, prev_fpr = tpr, fpr
    hr10 = sum(int(c["pos"]) for c in ordered[: max(1, round(0.10 * n_total))]) / n_pos
    hr20 = sum(int(c["pos"]) for c in ordered[: max(1, round(0.20 * n_total))]) / n_pos
    return (round(roc_auc, 3), round(pr_sum / n_pos, 3), round(hr10 / 0.10, 2), round(100.0 * hr20, 1))


def load_aoi_incidents(
    inc_path: Path,
    extra: list[tuple[float, float]] | None = None,
    bbox: tuple[float, float, float, float] | None = None,
) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    xmin, ymin, xmax, ymax = bbox or _configured_bbox(inc_path)
    boundaries = _configured_boundary(inc_path)

    def inside(lat: float, lng: float) -> bool:
        return (
            xmin <= lng <= xmax
            and ymin <= lat <= ymax
            and (
                boundaries is None
                or any(_point_in_geometry(lng, lat, boundary) for boundary in boundaries)
            )
        )

    if inc_path.exists():
        with inc_path.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                lat = float(row.get("lat") or row.get("latitude") or 0.0)
                lng = float(row.get("lng") or row.get("lon") or row.get("longitude") or 0.0)
                if inside(lat, lng):
                    pts.append((lat, lng))
    for lat, lng in (extra or []):
        if inside(lat, lng):
            pts.append((lat, lng))
    return pts


_H3_INDEX_CACHE: dict[str, tuple[int, int, list[dict], list[tuple[float, float, float, float, dict]]]] = {}


def _geom_bbox(geom: dict) -> tuple[float, float, float, float]:
    gtype, coords = geom.get("type", ""), geom.get("coordinates", [])
    xs: list[float] = []
    ys: list[float] = []
    if gtype == "Point" and len(coords) >= 2:
        xs.append(float(coords[0]))
        ys.append(float(coords[1]))
    elif gtype == "Polygon" and coords:
        for c in coords[0]:
            xs.append(float(c[0]))
            ys.append(float(c[1]))
    elif gtype == "MultiPolygon" and coords:
        for poly in coords:
            if poly and poly[0]:
                for c in poly[0]:
                    xs.append(float(c[0]))
                    ys.append(float(c[1]))
    if not xs:
        return (0.0, 0.0, 0.0, 0.0)
    return (min(xs), min(ys), max(xs), max(ys))


def tag_positive_cells(h3_path: Path, pts: list[tuple[float, float]]) -> list[dict]:
    stat = h3_path.stat()
    cache_key = str(h3_path.resolve())
    cached = _H3_INDEX_CACHE.get(cache_key)
    if cached and cached[0] == stat.st_mtime_ns and cached[1] == stat.st_size:
        base_cells, geom_index = cached[2], cached[3]
    else:
        base_cells = []
        geom_index = []
        features = json.loads(h3_path.read_text(encoding="utf-8")).get("features", [])
        for hf in features:
            hp = hf.get("properties") or {}
            geom = hf.get("geometry") or {}
            clng, clat = geom_centroid(geom)
            minx, miny, maxx, maxy = _geom_bbox(geom)
            wsi = float(hp.get("wsi_score", 0.0))
            twi_n = min(1.0, max(0.0, (float(hp.get("twi_p90", 8.0)) - 6.0) / 10.0))
            sink_n = min(1.0, max(0.0, float(hp.get("sink_max_m", 0.0)) / 1.5))
            base_cells.append({
                "h3_id": hp.get("h3_id"),
                "lat": clat,
                "lng": clng,
                "pos": 0,
                "wsi": wsi,
                "f_terrain": 0.6 * twi_n + 0.4 * sink_n,
                "f_imp": min(1.0, max(0.0, float(hp.get("impervious_pct", 50.0)) / 100.0)),
                "f_drain": min(1.0, max(0.0, float(hp.get("nearest_drain_m", 300.0)) / 800.0)),
                "f_trap": 1.0 if bool(hp.get("underpass_trap", False)) else 0.0,
            })
            geom_index.append((minx, miny, maxx, maxy, geom))
        _H3_INDEX_CACHE.clear()
        _H3_INDEX_CACHE[cache_key] = (stat.st_mtime_ns, stat.st_size, base_cells, geom_index)

    cells = [dict(c) for c in base_cells]
    for lat, lng in pts:
        for cell, (minx, miny, maxx, maxy, geom) in zip(cells, geom_index):
            if minx <= lng <= maxx and miny <= lat <= maxy and _point_in_geometry(lng, lat, geom):
                cell["pos"] = 1
                break
    return cells
