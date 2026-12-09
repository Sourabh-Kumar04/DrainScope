import csv
import json
import math
from pathlib import Path


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = math.sin(math.radians(lat2 - lat1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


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
    return (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)) if pts else (77.232, 28.562)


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


def load_aoi_incidents(inc_path: Path, extra: list[tuple[float, float]] | None = None) -> list[tuple[float, float]]:
    pts: list[tuple[float, float]] = []
    if inc_path.exists():
        with inc_path.open("r", encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                lat = float(row.get("lat") or row.get("latitude") or 0.0)
                lng = float(row.get("lng") or row.get("lon") or row.get("longitude") or 0.0)
                if 28.51 <= lat <= 28.62 and 77.18 <= lng <= 77.29:
                    pts.append((lat, lng))
    for lat, lng in (extra or []):
        if 28.51 <= lat <= 28.62 and 77.18 <= lng <= 77.29:
            pts.append((lat, lng))
    return pts


def tag_positive_cells(h3_path: Path, pts: list[tuple[float, float]]) -> list[dict]:
    cells: list[dict] = []
    for hf in json.loads(h3_path.read_text(encoding="utf-8")).get("features", []):
        hp = hf.get("properties") or {}
        clng, clat = geom_centroid(hf.get("geometry") or {})
        wsi = float(hp.get("wsi_score", 0.0))
        twi_n = min(1.0, max(0.0, (float(hp.get("twi_p90", 8.0)) - 6.0) / 10.0))
        sink_n = min(1.0, max(0.0, float(hp.get("sink_max_m", 0.0)) / 1.5))
        cells.append({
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
    for lat, lng in pts:
        if cells:
            near = min(cells, key=lambda c: haversine_m(lat, lng, c["lat"], c["lng"]))
            if haversine_m(lat, lng, near["lat"], near["lng"]) <= 350.0:
                near["pos"] = 1
    return cells
