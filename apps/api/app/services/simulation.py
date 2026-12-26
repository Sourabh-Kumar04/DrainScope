import csv
import datetime
import json
import logging
import math
import re
from collections import OrderedDict
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd

from app.schemas import (
    AblationReport,
    BasinRegistryEntry,
    BriefCitation,
    CalibrateWeightsRequest,
    CalibrateWeightsResponse,
    CatchmentForecastResponse,
    CatchmentHyetographsResponse,
    CatchmentMeta,
    CatchmentResponse,
    CatchmentSummary,
    FieldIncidentCreate,
    FieldIncidentRecord,
    FieldIncidentReviewRequest,
    FlowPathItem,
    FlowPathsResponse,
    GeoJSONFeatureCollection,
    HexFeature,
    Hydro2DSnapshot,
    HyetographEvent,
    InspectedAuthority,
    InspectedIncidentRecord,
    InspectedProjection,
    InspectedSolution,
    LocationInspectionResponse,
    MethodologyReport,
    OrganicZonesResponse,
    PortfolioScreenResponse,
    RiskTier,
    SarGranuleItem,
    SarManifestResponse,
    ScreenedSiteResult,
    ScreenRequest,
    Simulate2DRequest,
    Simulate2DResponse,
    SimulationRequest,
    StormReturnPeriod,
    TerrainPatchResponse,
    ValidationReport,
    ZoneBriefRequest,
    ZoneBriefResponse,
)
from app.services.hydro_2d import Hydro2DConfig, run_hydro_2d
from app.services.spatial import (
    geometry_bounds,
    load_polygon_geometries,
    point_in_geometries,
)

logger = logging.getLogger(__name__)

SLUG_RE = re.compile(r"^[a-z0-9_-]{2,64}$")
STORM_TO_MM = {"2yr": 35.0, "5yr": 60.0, "10yr": 100.0}
BAND_OFFSETS = {"Moderate": 0.0, "High": 0.08, "Critical": 0.16}

DEFAULT_DISPLAY_CUTOFF = 0.38
DEFAULT_RATIONAL_MAX_HA = 50.0
DEFAULT_WSI_WEIGHTS = {
    "twi": 0.25,
    "trap": 0.20,
    "runoff": 0.20,
    "drain_deficit": 0.20,
    "storm_load": 0.15,
}
DEFAULT_STRESS_SCENARIOS: dict[str, dict] = {
    "0": {
        "label": "Baseline",
        "imp_creep": 0.0,
        "rain_mult": 1.00,
        "drain_decay": 1.00,
        "rationale": "Current baseline from 30m DEM, ESA WorldCover 2021, and OSM trunk drains.",
    },
    "2": {
        "label": "+2 Yr Stress",
        "imp_creep": 2.5,
        "rain_mult": 1.04,
        "drain_decay": 1.05,
        "rationale": "Illustrative near-term infill (+2.5% paved), +4% storm intensity, 5% drain siltation.",
    },
    "5": {
        "label": "+5 Yr Stress",
        "imp_creep": 6.0,
        "rain_mult": 1.10,
        "drain_decay": 1.12,
        "rationale": "Illustrative medium-term densification (+6% paved), +10% storm intensity, 12% drain siltation.",
    },
    "10": {
        "label": "+10 Yr Stress",
        "imp_creep": 11.5,
        "rain_mult": 1.18,
        "drain_decay": 1.22,
        "rationale": "Illustrative high-stress scenario (+11.5% paved), +18% extreme rain, 22% unmaintained drain loss.",
    },
}

FileSignature = tuple[tuple[str, int | None, int | None], ...]


def _file_signature(paths: list[Path]) -> FileSignature:
    signature = []
    for path in paths:
        try:
            stat = path.stat()
        except OSError:
            signature.append((str(path), None, None))
        else:
            signature.append((str(path), stat.st_mtime_ns, stat.st_size))
    return tuple(signature)


def _validate_slug(slug: str) -> str:
    if not SLUG_RE.match(slug):
        raise ValueError(
            f"Invalid catchment slug '{slug}'. Must match {SLUG_RE.pattern}"
        )
    return slug


def _minmax(series: pd.Series) -> pd.Series:
    s = series.fillna(series.median())
    lo, hi = s.quantile(0.02), s.quantile(0.98)
    if hi - lo == 0:
        return pd.Series(0.0, index=series.index)
    return ((s.clip(lo, hi) - lo) / (hi - lo)).clip(0.0, 1.0)


def _risk_tier(wsi: float, thresholds: dict[str, float] | None = None) -> RiskTier:
    t = thresholds or {}
    if wsi >= float(t.get("critical", 0.68)):
        return "Critical"
    if wsi >= float(t.get("high", 0.52)):
        return "High"
    if wsi >= float(t.get("moderate", 0.38)):
        return "Moderate"
    return "Low"


def _resolve_rainfall(
    req: SimulationRequest, storm_map: dict[str, float] | None = None
) -> tuple[float, StormReturnPeriod]:
    smap = storm_map or STORM_TO_MM
    if req.rainfall_mm_hr is not None:
        mm = float(req.rainfall_mm_hr)
        p2, p5 = float(smap.get("2yr", 35.0)), float(smap.get("5yr", 60.0))
        mid_low, mid_high = (p2 + p5) / 2.0, (p5 + float(smap.get("10yr", 100.0))) / 2.0
        period: StormReturnPeriod = "2yr" if mm <= mid_low else ("5yr" if mm <= mid_high else "10yr")
        return mm, period
    period = req.storm_return_period or "5yr"
    return float(smap.get(period) or smap.get("5yr", 60.0)), period


def _rainfall_to_scalar_base(mm_hr: float) -> float:
    return float(min(1.0, max(0.10, (mm_hr / 110.0) ** 0.75)))


def _rainfall_to_scalar(mm_hr: float) -> float:
    """Preserves 10-100 mm/hr calibration exactly; extends smoothly above 100 mm/hr
    so +5/+10 yr stress multipliers never flatline between 100 and 150 mm/hr."""
    if mm_hr <= 100.0:
        return _rainfall_to_scalar_base(mm_hr)
    at_100 = _rainfall_to_scalar_base(100.0)
    return min(1.40, at_100 + 0.28 * ((mm_hr - 100.0) / 80.0))


def _rain_to_flood_mm(
    static_wsi: float, rain_mult: float, threshold: float = 0.52
) -> float:
    """Analytical inverse of storm_scalar: mm/hr required to cross High susceptibility (WSI >= 0.52)."""
    needed_scalar = (threshold - static_wsi) / 0.15
    if needed_scalar <= 0.10:
        return 10.0
    if needed_scalar >= 1.0:
        return 150.0
    effective_mm = 110.0 * (needed_scalar ** (1.0 / 0.75))
    raw_mm = effective_mm / max(rain_mult, 0.5)
    return round(min(150.0, max(10.0, raw_mm)), 0)


def _clean_sink_m(value: object) -> float:
    """DEM nodata sentinel guard: clamp outside (-50, 500) m to 0.0."""
    try:
        v = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0.0
    return round(v, 2) if -50.0 < v < 500.0 else 0.0


def _raster_window_for_wgs84(src, bounds_wgs84: tuple[float, float, float, float]):
    """Return a raster window for WGS84 bounds, transforming to the raster CRS."""
    if src.crs is None:
        raise ValueError(f"Raster has no CRS: {src.name}")
    from rasterio.warp import transform_bounds
    from rasterio.windows import from_bounds

    min_lng, min_lat, max_lng, max_lat = bounds_wgs84
    bounds = transform_bounds(
        "EPSG:4326",
        src.crs,
        min_lng,
        min_lat,
        max_lng,
        max_lat,
        densify_pts=21,
    )
    return from_bounds(*bounds, transform=src.transform)


def _haversine_m(p1: list[float], p2: list[float]) -> float:
    lon1, lat1 = math.radians(p1[0]), math.radians(p1[1])
    lon2, lat2 = math.radians(p2[0]), math.radians(p2[1])
    dlat = lat2 - lat1
    dlon = lon2 - lon1
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    )
    return 6371000.0 * 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _point_in_ring(x: float, y: float, ring: list) -> bool:
    inside = False
    n = len(ring)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = ring[i][0], ring[i][1]
        xj, yj = ring[j][0], ring[j][1]
        if ((yi > y) != (yj > y)) and (
            x < (xj - xi) * (y - yi) / ((yj - yi) or 1e-12) + xi
        ):
            inside = not inside
        j = i
    return inside


def _point_in_geom(lng: float, lat: float, geom: dict) -> bool:
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    if gtype == "Polygon" and coords:
        if not _point_in_ring(lng, lat, coords[0]):
            return False
        for hole in coords[1:]:
            if _point_in_ring(lng, lat, hole):
                return False
        return True
    if gtype == "MultiPolygon":
        for poly in coords:
            if (
                poly
                and _point_in_ring(lng, lat, poly[0])
                and not any(_point_in_ring(lng, lat, h) for h in poly[1:])
            ):
                return True
    return False


def _iter_coords(geom: dict):
    gtype = geom.get("type")
    coords = geom.get("coordinates", [])
    if gtype == "Point":
        if len(coords) >= 2:
            yield coords[0], coords[1]
    elif gtype in ("LineString", "MultiPoint"):
        for pt in coords:
            if len(pt) >= 2:
                yield pt[0], pt[1]
    elif gtype in ("Polygon", "MultiLineString"):
        for ring in coords:
            for pt in ring:
                if len(pt) >= 2:
                    yield pt[0], pt[1]
    elif gtype == "MultiPolygon":
        for poly in coords:
            for ring in poly:
                for pt in ring:
                    if len(pt) >= 2:
                        yield pt[0], pt[1]


def _geom_bbox_and_centroid(geom: dict) -> tuple[list[float], list[float]]:
    xs: list[float] = []
    ys: list[float] = []
    for x, y in _iter_coords(geom):
        xs.append(float(x))
        ys.append(float(y))
    if not xs:
        return [0.0, 0.0, 0.0, 0.0], [0.0, 0.0]
    minx, maxx = min(xs), max(xs)
    miny, maxy = min(ys), max(ys)
    cx = round((sum(xs) / len(xs) + (minx + maxx) / 2.0) / 2.0, 6)
    cy = round((sum(ys) / len(ys) + (miny + maxy) / 2.0) / 2.0, 6)
    return [round(minx, 6), round(miny, 6), round(maxx, 6), round(maxy, 6)], [cx, cy]


def _nearest_anchor(origin: list[float], candidates: list[dict]) -> dict | None:
    if not candidates:
        return None
    ox, oy = origin
    best = None
    best_d2 = float("inf")
    for item in candidates:
        cx, cy = item["coord"]
        dx = cx - ox
        dy = cy - oy
        d2 = dx * dx + dy * dy
        if d2 < best_d2:
            best_d2 = d2
            best = item
    return best


def _build_diagnosis(
    twi_n: float,
    trap_n: float,
    runoff_n: float,
    drain_def_eff: float,
    impervious_pct: float,
    nearest_drain_m: float,
    nearest_drain_name: str,
    sink_max_m: float,
    underpass_trap: bool,
    area_ha: float,
    park_name: str,
    nearest_park_m: float,
    park_offset_pct: int,
) -> tuple[str, str, list[dict], list[str]]:
    raw_drivers = [
        ("concrete", "Concrete Runoff", 0.20 * runoff_n),
        ("pooling", "Terrain Pooling", 0.25 * twi_n),
        ("drain_gap", "Mapped Drain Gap (OSM)", 0.20 * drain_def_eff),
        ("trap", "Underpass / Dip Trap", 0.20 * trap_n),
    ]
    total = sum(v for _, _, v in raw_drivers) or 1.0
    ranked = sorted(
        [
            {"key": k, "label": lbl, "pct": round(100.0 * v / total)}
            for k, lbl, v in raw_drivers
        ],
        key=lambda d: d["pct"],
        reverse=True,
    )

    top_keys = {ranked[0]["key"], ranked[1]["key"]}
    if underpass_trap:
        headline = "Road Underpass Dip + Surface Runoff Trap"
    elif top_keys == {"concrete", "drain_gap"}:
        headline = "Heavy Concrete Cover Far From Mapped Trunk Drains"
    elif top_keys == {"concrete", "pooling"}:
        headline = "Paved Low-Spot With High Water Pooling"
    elif top_keys == {"pooling", "drain_gap"}:
        headline = "Natural Depression Far From Mapped Trunk Drains"
    elif "trap" in top_keys:
        headline = "Localized Low-Spot Bottleneck"
    else:
        headline = f"{ranked[0]['label']} + {ranked[1]['label']}"

    parts: list[str] = []
    if impervious_pct >= 70.0:
        parts.append(f"{impervious_pct:.0f}% concrete cover blocks ground absorption")
    else:
        parts.append(f"{impervious_pct:.0f}% paved surface generates surface runoff")

    if underpass_trap:
        parts.append("a sunken road underpass (layer=-1) traps stormwater")
    elif nearest_drain_m >= 180.0:
        parts.append(
            f"the nearest OSM-mapped trunk drain ({nearest_drain_name}) is {nearest_drain_m:.0f} m away"
        )
    elif sink_max_m >= 0.8:
        parts.append(f"a {sink_max_m:.1f} m DEM depression holds standing water")
    else:
        parts.append("flat slope slows runoff drainage")

    summary = f"{parts[0].capitalize()} while {parts[1]}, across a ~{area_ha:.2f} ha screening pocket."

    actions: list[str] = []
    if underpass_trap:
        actions.append(
            "Install dual-float sump pumps, trash screens & high-water warning sensors at the underpass dip."
        )
    if nearest_drain_m >= 150.0:
        actions.append(
            f"Field-verify unmapped roadside drains first; if absent, connect via a {nearest_drain_m:.0f} m feeder culvert to {nearest_drain_name}."
        )
    else:
        actions.append(
            f"Desilt inlet grates and kerbside catch-pits feeding into {nearest_drain_name} ({nearest_drain_m:.0f} m away)."
        )
    if nearest_park_m <= 350.0 and park_name != "None mapped":
        actions.append(
            f"Evaluate a 30 cm shallow bioswale at {park_name} (screening capacity ~{park_offset_pct}% of 1-hr zone runoff).".replace(
                "(screening capacity ~0% of 1-hr zone runoff)",
                "(screening capacity <1% of 1-hr zone runoff)",
            )
        )
    elif impervious_pct >= 70.0:
        actions.append(
            "Retrofit roadside parking bays and colony lanes with permeable paver blocks & recharge trenches."
        )

    return headline, summary, ranked, actions[:3]


_TERRARIUM_TILE_CACHE: dict[tuple[int, int, int], np.ndarray] = {}
_TERRARIUM_MISS_CACHE: dict[tuple[int, int, int], float] = {}


def _fetch_terrarium_tile(
    z: int, x: int, y: int, *, timeout: float = 5.0, use_miss_cache: bool = False
) -> np.ndarray | None:
    import time

    key = (z, x, y)
    if key in _TERRARIUM_TILE_CACHE:
        return _TERRARIUM_TILE_CACHE[key]
    if use_miss_cache:
        missed_at = _TERRARIUM_MISS_CACHE.get(key)
        if missed_at is not None and (time.monotonic() - missed_at) < 30.0:
            return None
    try:
        import io
        import urllib.request

        from PIL import Image

        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        req = urllib.request.Request(url, headers={"User-Agent": "DrainScope/1.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read()
        rgb = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), dtype=np.float64)
        elev = (rgb[:, :, 0] * 256.0 + rgb[:, :, 1] + rgb[:, :, 2] / 256.0) - 32768.0
        if len(_TERRARIUM_TILE_CACHE) >= 64:
            _TERRARIUM_TILE_CACHE.pop(next(iter(_TERRARIUM_TILE_CACHE)), None)
        _TERRARIUM_TILE_CACHE[key] = elev
        _TERRARIUM_MISS_CACHE.pop(key, None)
        return elev
    except Exception:  # noqa: BLE001 - tile/network/decoder failures use the offline terrain fallback.
        if use_miss_cache:
            _TERRARIUM_MISS_CACHE[key] = time.monotonic()
        return None


def _sample_aws_terrarium_dem(
    min_lng: float,
    min_lat: float,
    max_lng: float,
    max_lat: float,
    n: int,
    z: int = 14,
    *,
    min_relief: float = 0.05,
    timeout: float = 5.0,
    use_miss_cache: bool = False,
) -> np.ndarray | None:
    scale = (2**z) * 256.0
    lats = np.linspace(max_lat, min_lat, n)
    lngs = np.linspace(min_lng, max_lng, n)
    lat_rads = np.radians(lats)
    px = (lngs + 180.0) / 360.0 * scale
    py = (
        (1.0 - np.log(np.tan(lat_rads) + 1.0 / np.cos(lat_rads)) / math.pi)
        / 2.0
        * scale
    )

    tx_min, tx_max = (
        math.floor(px.min() / 256.0),
        math.floor(px.max() / 256.0),
    )
    ty_min, ty_max = (
        math.floor(py.min() / 256.0),
        math.floor(py.max() / 256.0),
    )
    if (tx_max - tx_min + 1) * (ty_max - ty_min + 1) > 9:
        return None

    mosaic = np.zeros(
        ((ty_max - ty_min + 1) * 256, (tx_max - tx_min + 1) * 256), dtype=np.float64
    )
    for ty in range(ty_min, ty_max + 1):
        for tx in range(tx_min, tx_max + 1):
            tile = _fetch_terrarium_tile(
                z, tx, ty, timeout=timeout, use_miss_cache=use_miss_cache
            )
            if tile is None:
                return None
            r0, c0 = (ty - ty_min) * 256, (tx - tx_min) * 256
            mosaic[r0 : r0 + 256, c0 : c0 + 256] = tile

    lx = np.clip(px - tx_min * 256.0, 0.0, mosaic.shape[1] - 1.001)
    ly = np.clip(py - ty_min * 256.0, 0.0, mosaic.shape[0] - 1.001)
    ix = np.floor(lx).astype(int)
    iy = np.floor(ly).astype(int)
    fx = (lx - ix)[None, :]
    fy = (ly - iy)[:, None]

    v00 = mosaic[np.ix_(iy, ix)]
    v01 = mosaic[np.ix_(iy, ix + 1)]
    v10 = mosaic[np.ix_(iy + 1, ix)]
    v11 = mosaic[np.ix_(iy + 1, ix + 1)]
    grid = (v00 * (1.0 - fx) + v01 * fx) * (1.0 - fy) + (
        v10 * (1.0 - fx) + v11 * fx
    ) * fy
    return (
        grid
        if np.isfinite(grid).all() and (grid.max() - grid.min()) >= min_relief
        else None
    )


class CatchmentEngine:
    """Deterministic DuckDB + Pandas engine for screening susceptibility, NbS scenarios & site screening."""

    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir)
        self._cache: dict[str, tuple[FileSignature, pd.DataFrame]] = {}
        self._zones_cache: dict[str, tuple[FileSignature, list[dict]]] = {}
        self._flow_paths_cache: dict[str, tuple[FileSignature, FlowPathsResponse]] = {}
        self._drain_anchors_cache: dict[str, tuple[FileSignature, list[dict]]] = {}
        self._park_anchors_cache: dict[str, tuple[FileSignature, list[dict]]] = {}
        self._underpass_anchors_cache: dict[str, tuple[FileSignature, list[dict]]] = {}
        self._config_cache: dict[
            str, tuple[str | None, int | None, int | None, dict]
        ] = {}
        self._boundary_cache: dict[
            str, tuple[str, int, int, list[dict]] | None
        ] = {}
        self._cell_center_cache: dict[
            str, tuple[FileSignature, dict[str, list[float]]]
        ] = {}
        self._cell_center_arrays_cache: dict[
            str, tuple[FileSignature, list[str], np.ndarray]
        ] = {}
        self._meta_cache: dict[str, tuple[FileSignature, CatchmentMeta]] = {}
        self._authority_cache: dict[
            str, tuple[FileSignature, list[tuple[tuple[float, float, float, float], dict, dict]]]
        ] = {}
        self._sim_zones_cache: OrderedDict[tuple, OrganicZonesResponse] = OrderedDict()

    def _load_config(self, slug: str) -> dict:
        slug = _validate_slug(slug)
        candidates = [
            self.data_dir.parent.parent / "configs" / f"{slug}.json",
            self.data_dir / f"{slug}_config.json",
        ]
        for c in candidates:
            if c.is_file():
                stat = c.stat()
                cached = self._config_cache.get(slug)
                signature = (str(c), stat.st_mtime_ns, stat.st_size)
                if cached and cached[:3] == signature:
                    return cached[3]
                cfg = json.loads(c.read_text(encoding="utf-8"))
                self._config_cache[slug] = (*signature, cfg)
                return cfg
        cached = self._config_cache.get(slug)
        if cached and cached[0] is None:
            return cached[3]
        self._config_cache[slug] = (None, None, None, {})
        return {}

    def _get_brief_citations(self, slug: str) -> list[BriefCitation]:
        cfg = self._load_config(slug)
        manifest_path = self.data_dir / f"{slug}_provenance.json"
        manifest: dict = {}
        if manifest_path.is_file():
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                manifest = {}

        road_flow_record = next(
            (
                item
                for item in manifest.get("vector_outputs", [])
                if Path(str(item.get("path", ""))).name == f"{slug}_road_flow.geojson"
            ),
            None,
        )
        road_source_metadata = (road_flow_record or {}).get("source_metadata") or {}
        osm_layer_sources = manifest.get("osm_layer_sources") or {}
        osm_snapshot_details = []
        for layer_name in ("drains", "parks", "underpasses"):
            layer_metadata = osm_layer_sources.get(layer_name) or {}
            snapshots = layer_metadata.get("source_timestamps_utc") or []
            if snapshots:
                dates = ", ".join(
                    str(timestamp).replace("T", " ").removesuffix("Z")
                    for timestamp in snapshots
                )
                osm_snapshot_details.append(f"{layer_name}: {dates} UTC")
            else:
                osm_snapshot_details.append(f"{layer_name}: date not recorded")
        osm_snapshot_note = "OSM query snapshots (UTC): " + "; ".join(
            osm_snapshot_details
        )

        # The manifest describes the artifacts being served. Prefer its build
        # configuration over the current pipeline config, which may have changed
        # since those outputs were generated.
        raster_cfg = (
            (manifest.get("config") or {}).get("rasters")
            or cfg.get("rasters")
            or {}
        )
        input_rasters = manifest.get("source_rasters") or []

        def find_input(filename: str | None) -> dict | None:
            if not filename:
                return None
            return next(
                (item for item in input_rasters if Path(str(item.get("path", ""))).name == filename),
                None,
            )

        configured_dem = raster_cfg.get("dem_filename")
        fallback_dem = raster_cfg.get("dem_fallback_filename")
        dem_record = find_input(configured_dem) or find_input(fallback_dem)
        dem_filename = Path(str(dem_record.get("path", ""))).name if dem_record else None
        dem_license_note = str(raster_cfg.get("dem_license", "")).split("Note:", 1)[0].strip()
        if dem_record is not None and configured_dem and dem_filename == configured_dem:
            dem_source = BriefCitation(
                supports="Terrain pooling and elevation-derived factors",
                source_name="Copernicus DEM GLO-30",
                url="https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM",
                source_file=str(dem_record.get("path")),
                source_sha256=dem_record.get("sha256"),
                retrieved_at_utc=(dem_record.get("retrieval") or {}).get("retrieved_at_utc"),
                note="; ".join(filter(None, (
                    dem_license_note,
                    "Raster retrieval date was not recorded for this artifact."
                    if not (dem_record.get("retrieval") or {}).get("retrieved_at_utc")
                    else "",
                ))),
            )
        elif dem_record is not None and fallback_dem and dem_filename == fallback_dem:
            dem_source = BriefCitation(
                supports="Terrain pooling and elevation-derived factors",
                source_name="FABDEM v1-2 (configured DEM fallback)",
                url="https://data.bris.ac.uk/data/dataset/25wfy0f9ukoge2gs7a5mpq2j7",
                note=(
                    "FABDEM v1-2 is CC BY-NC-SA 4.0; commercial use requires separate licensing. "
                    + (
                        "Raster retrieval date was not recorded for this artifact."
                        if not (dem_record.get("retrieval") or {}).get("retrieved_at_utc")
                        else ""
                    )
                ),
                source_file=str(dem_record.get("path")),
                source_sha256=dem_record.get("sha256"),
                retrieved_at_utc=(dem_record.get("retrieval") or {}).get("retrieved_at_utc"),
            )
        else:
            dem_source = BriefCitation(
                supports="Terrain pooling and elevation-derived factors",
                source_name="30 m DEM input (exact product unverified)",
                note="No matching source raster was present in the provenance manifest for this deployment.",
            )

        worldcover_record = find_input(raster_cfg.get("worldcover_filename"))
        worldcover_source = BriefCitation(
            supports="Impervious-cover and land-cover factors",
            source_name="ESA WorldCover 2021",
            url="https://esa-worldcover.org/en/data-access",
            source_file=str(worldcover_record.get("path")) if worldcover_record else None,
            source_sha256=worldcover_record.get("sha256") if worldcover_record else None,
            product_year=raster_cfg.get("worldcover_product_year"),
            retrieved_at_utc=(worldcover_record.get("retrieval") or {}).get("retrieved_at_utc")
            if worldcover_record
            else None,
            note=(
                "Exact input checksum is included when the GIS provenance manifest is available."
                if not worldcover_record
                else "Raster retrieval date was not recorded for this artifact."
                if not (worldcover_record.get("retrieval") or {}).get("retrieved_at_utc")
                else ""
            ),
        )

        return [
            BriefCitation(
                supports="Risk tier, scenario thresholds, and deterministic screening assumptions",
                source_name="DrainScope model methodology",
                url=f"/v1/catchments/{slug}/methodology",
                note="Model-derived estimates; this is a screening result, not a parcel-level flood forecast.",
            ),
            dem_source,
            worldcover_source,
            BriefCitation(
                supports="Mapped trunk drains, parks, and nearby feature distances",
                source_name="OpenStreetMap contributors and license",
                url="https://www.openstreetmap.org/copyright",
                note=(
                    "OSM completeness varies; unmapped local drains may be absent. "
                    + osm_snapshot_note
                    + " "
                    + (
                        "Road-flow paths use the Overpass snapshot recorded below."
                        if road_source_metadata.get("source_timestamp_utc")
                        else "Road-flow snapshot date is not recorded for this build."
                    )
                ),
                retrieved_at_utc=road_source_metadata.get("retrieved_at_utc"),
                source_timestamp_utc=road_source_metadata.get("source_timestamp_utc"),
            ),
        ]

    def get_data_sources(self, slug: str) -> list[BriefCitation]:
        """Return source provenance for the artifacts currently served."""
        return self._get_brief_citations(_validate_slug(slug))

    def _get_data_attribution(self, slug: str) -> str:
        """Describe the actual raster and vector sources for downloadable data."""
        citations = self._get_brief_citations(slug)
        dem = next(
            citation for citation in citations
            if citation.supports == "Terrain pooling and elevation-derived factors"
        )
        worldcover = next(
            citation for citation in citations
            if citation.supports == "Impervious-cover and land-cover factors"
        )
        dem_text = f"DEM: {dem.source_name}"
        if dem.note:
            dem_text += f" ({dem.note})"
        return (
            f"{dem_text}; {worldcover.source_name} (CC BY 4.0); "
            "OpenStreetMap contributors (ODbL)."
        )

    def _wsi_weights(self, slug: str) -> dict[str, float]:
        w = self._load_config(slug).get("wsi_weights") or {}
        return {
            "twi": float(w.get("twi", 0.25)),
            "trap": float(w.get("trap", 0.20)),
            "runoff": float(w.get("runoff", 0.20)),
            "drain_deficit": float(w.get("drain_deficit", 0.20)),
            "storm": float(w.get("storm", 0.15)),
        }

    def _ips_weights(self, slug: str) -> dict[str, float]:
        w = self._load_config(slug).get("ips_weights") or {}
        return {
            "exposure": float(w.get("exposure", 0.55)),
            "nbs_feasibility": float(w.get("nbs_feasibility", 0.25)),
            "baseline_priority": float(w.get("baseline_priority", 0.20)),
        }

    def _tier_thresholds(self, slug: str) -> dict[str, float]:
        t = self._load_config(slug).get("risk_tier_thresholds") or {}
        return {
            "critical": float(t.get("critical", 0.68)),
            "high": float(t.get("high", 0.52)),
            "moderate": float(t.get("moderate", 0.38)),
        }

    def _hydro_cfg(self, slug: str) -> dict:
        return self._load_config(slug).get("hydrology") or {}

    def _sandbox_cfg(self, slug: str) -> dict:
        return self._load_config(slug).get("sandbox") or {}

    def _soil_summary(self, slug: str) -> dict:
        """Return per-catchment soil priors: real HYSOGs250m clip when present, else config prior."""
        raw_dir = self.data_dir.parent / "raw"
        soil_json = raw_dir / f"{slug}_soil_summary.json"
        if soil_json.exists():
            try:
                meta = json.loads(soil_json.read_text(encoding="utf-8"))
                return {
                    "ksat_mm_hr": float(meta["mean_ksat_mm_hr"]),
                    "soil_group": str(meta.get("dominant_hsg") or "?"),
                    "soil_source": (
                        f"{meta.get('source_dataset', 'HYSOGs250m')} (HSG {meta.get('dominant_hsg', '?')})"
                    ),
                }
            except (OSError, json.JSONDecodeError, KeyError, ValueError):
                logger.warning("Ignoring unreadable soil summary for '%s'.", slug)
        sb = self._sandbox_cfg(slug)
        ksat_val = float(sb.get("k_sat_pervious_mm_hr", 12.0))
        return {
            "ksat_mm_hr": ksat_val,
            "soil_group": str(sb.get("soil_group", "Unmapped (config prior)")),
            "soil_source": f"Catchment config K_sat prior ({ksat_val} mm/hr)",
        }

    def _get_scenarios(self, slug: str) -> dict[str, dict]:
        cfg = self._load_config(slug)
        return cfg.get("stress_scenarios") or DEFAULT_STRESS_SCENARIOS

    def _get_display_cutoff(self, slug: str) -> float:
        cfg = self._load_config(slug)
        return float(cfg.get("display_wsi_cutoff", DEFAULT_DISPLAY_CUTOFF))

    def _get_rational_max_ha(self, slug: str) -> float:
        cfg = self._load_config(slug)
        return float(cfg.get("rational_method_max_area_ha", DEFAULT_RATIONAL_MAX_HA))

    def _get_bbox(self, slug: str) -> tuple[float, float, float, float]:
        cfg = self._load_config(slug)
        b = cfg.get("bbox_wgs84")
        if b and len(b) == 4:
            return (float(b[0]), float(b[1]), float(b[2]), float(b[3]))
        boundary = self._get_boundary_geometries(slug)
        if boundary is not None:
            return geometry_bounds(boundary)
        for suffix in ("_h3_scores.geojson", "_waterlogging_zones.geojson"):
            gpath = self.data_dir / f"{slug}{suffix}"
            if gpath.is_file():
                raw = json.loads(gpath.read_text(encoding="utf-8"))
                xs: list[float] = []
                ys: list[float] = []
                for feat in raw.get("features", []):
                    for x, y in _iter_coords((feat or {}).get("geometry") or {}):
                        xs.append(x)
                        ys.append(y)
                if xs and ys:
                    return (min(xs), min(ys), max(xs), max(ys))
        raise ValueError(f"No spatial extent configured for catchment '{slug}'.")

    def _get_boundary_geometries(self, slug: str) -> list[dict] | None:
        slug = _validate_slug(slug)
        filename = self._load_config(slug).get("catchment_boundary_filename")
        if not filename:
            self._boundary_cache[slug] = None
            return None
        if not isinstance(filename, str) or Path(filename).name != filename:
            raise ValueError("catchment_boundary_filename must be a local filename")
        boundary_path = self.data_dir / filename
        if not boundary_path.is_file():
            raise FileNotFoundError(f"Configured catchment boundary is missing: {filename}")
        stat = boundary_path.stat()
        cached = self._boundary_cache.get(slug)
        signature = (str(boundary_path), stat.st_mtime_ns, stat.st_size)
        if cached and cached[:3] == signature:
            return cached[3]
        geometries = load_polygon_geometries(boundary_path)
        boundary_bounds = geometry_bounds(geometries)
        configured_bbox = self._get_bbox(slug)
        if any(
            boundary_bounds[index] < configured_bbox[index] - 1e-6
            or boundary_bounds[index + 2] > configured_bbox[index + 2] + 1e-6
            for index in (0, 1)
        ):
            raise ValueError(
                "Configured catchment boundary extends beyond bbox_wgs84; "
                "update the catchment envelope before enabling this polygon."
            )
        self._boundary_cache[slug] = (*signature, geometries)
        return geometries

    def _is_inside_catchment(self, slug: str, lng: float, lat: float) -> bool:
        boundary = self._get_boundary_geometries(slug)
        if boundary is None:
            min_lng, min_lat, max_lng, max_lat = self._get_bbox(slug)
            return min_lng <= lng <= max_lng and min_lat <= lat <= max_lat
        min_lng, min_lat, max_lng, max_lat = geometry_bounds(boundary)
        return (
            min_lng <= lng <= max_lng
            and min_lat <= lat <= max_lat
            and point_in_geometries(lng, lat, boundary)
        )

    def _filter_zones_to_boundary(self, slug: str, features: list[dict]) -> list[dict]:
        boundary = self._get_boundary_geometries(slug)
        if boundary is None:
            return features
        min_lng, min_lat, max_lng, max_lat = geometry_bounds(boundary)

        def inside(lng: float, lat: float) -> bool:
            return (
                min_lng <= lng <= max_lng
                and min_lat <= lat <= max_lat
                and point_in_geometries(lng, lat, boundary)
            )

        return [
            feature
            for feature in features
            if inside(
                float(feature.get("properties", {}).get("_centroid", [0.0, 0.0])[0]),
                float(feature.get("properties", {}).get("_centroid", [0.0, 0.0])[1]),
            )
        ]

    def _load_cell_centers(self, slug: str) -> dict[str, list[float]]:
        slug = _validate_slug(slug)
        centers_parquet = self.data_dir / f"{slug}_h3_centers.parquet"
        geojson_path = self.data_dir / f"{slug}_h3_scores.geojson"
        if centers_parquet.is_file():
            signature = _file_signature([centers_parquet])
            cached = self._cell_center_cache.get(slug)
            if cached and cached[0] == signature:
                return cached[1]
            import pyarrow.parquet as pq

            tbl = pq.read_table(centers_parquet, columns=["h3_id", "lng", "lat"])
            ids = [str(v) for v in tbl["h3_id"].to_pylist()]
            lngs = tbl["lng"].to_numpy(zero_copy_only=False)
            lats = tbl["lat"].to_numpy(zero_copy_only=False)
            coords = np.column_stack([lngs, lats]).astype(np.float64, copy=False)
            centers = {
                hid: [float(lng), float(lat)]
                for hid, lng, lat in zip(ids, lngs.tolist(), lats.tolist())
            }
            self._cell_center_cache[slug] = (signature, centers)
            self._cell_center_arrays_cache[slug] = (signature, ids, coords)
            return centers

        if not geojson_path.is_file():
            raise FileNotFoundError(
                f"Cell geometry '{geojson_path.name}' is required when a catchment polygon is configured."
            )
        signature = _file_signature([geojson_path])
        cached = self._cell_center_cache.get(slug)
        if cached and cached[0] == signature:
            return cached[1]
        try:
            raw = json.loads(geojson_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError) as exc:
            raise ValueError(f"Could not read cell geometry file: {geojson_path.name}") from exc
        centers: dict[str, list[float]] = {}
        ids_list: list[str] = []
        coords_list: list[list[float]] = []
        for feature in raw.get("features", []):
            properties = (feature or {}).get("properties") or {}
            h3_id = properties.get("h3_id")
            geometry = (feature or {}).get("geometry") or {}
            if not isinstance(h3_id, str) or not h3_id:
                continue
            _bbox, center = _geom_bbox_and_centroid(geometry)
            centers[h3_id] = center
            ids_list.append(h3_id)
            coords_list.append(center)
        if not centers:
            raise ValueError(f"Cell geometry file has no indexed cells: {geojson_path.name}")
        self._cell_center_cache[slug] = (signature, centers)
        self._cell_center_arrays_cache[slug] = (
            signature,
            ids_list,
            np.asarray(coords_list, dtype=np.float64),
        )
        return centers

    def _filter_cells_to_boundary(self, slug: str, frame: pd.DataFrame) -> pd.DataFrame:
        boundary = self._get_boundary_geometries(slug)
        if boundary is None:
            return frame
        centers = self._load_cell_centers(slug)
        min_lng, min_lat, max_lng, max_lat = geometry_bounds(boundary)
        known_ids = frame["h3_id"].astype(str)
        missing = sorted(set(known_ids) - centers.keys())
        if missing:
            raise ValueError(
                f"Cell geometry is missing {len(missing)} H3 IDs required for polygon membership."
            )
        inside = known_ids.map(
            lambda h3_id: (
                min_lng <= centers[h3_id][0] <= max_lng
                and min_lat <= centers[h3_id][1] <= max_lat
                and point_in_geometries(
                    centers[h3_id][0], centers[h3_id][1], boundary
                )
            )
        )
        return frame.loc[inside].reset_index(drop=True)

    def get_catchment_meta(self, slug: str) -> CatchmentMeta:
        slug = _validate_slug(slug)
        cfg = self._load_config(slug)
        sig_paths = [
            self.data_dir / f"{slug}_config.json",
            self.data_dir.parent.parent / "configs" / f"{slug}.json",
            self.data_dir / f"{slug}_h3_scores.parquet",
            self.data_dir / f"{slug}_waterlogging_zones.geojson",
            self.data_dir / f"{slug}_parks.geojson",
            self.data_dir / f"{slug}_drains.geojson",
        ]
        bfile = cfg.get("catchment_boundary_filename")
        if isinstance(bfile, str) and Path(bfile).name == bfile:
            sig_paths.append(self.data_dir / bfile)
        meta_sig = _file_signature(sig_paths)
        cached_meta = self._meta_cache.get(slug)
        if cached_meta and cached_meta[0] == meta_sig:
            return cached_meta[1]

        df = self._filter_cells_to_boundary(slug, self._load_catchment(slug))
        drains_exists = (self.data_dir / f"{slug}_drains.geojson").exists()
        bbox = list(self._get_bbox(slug))
        boundary = self._get_boundary_geometries(slug)
        if boundary is not None:
            bbox = list(geometry_bounds(boundary))
        center = cfg.get("center_wgs84")
        if not (isinstance(center, list) and len(center) == 2):
            center = [round((bbox[0] + bbox[2]) / 2.0, 6), round((bbox[1] + bbox[3]) / 2.0, 6)]
        area_km2 = float(cfg.get("area_km2") or 0.0)
        if area_km2 <= 0.0:
            lat_mid = math.radians((bbox[1] + bbox[3]) / 2.0)
            w_km = (bbox[2] - bbox[0]) * 111.32 * math.cos(lat_mid)
            h_km = (bbox[3] - bbox[1]) * 110.57
            area_km2 = round(max(0.1, w_km * h_km), 2)
        zones_path = self.data_dir / f"{slug}_waterlogging_zones.geojson"
        zone_count = 0
        if zones_path.is_file():
            try:
                if boundary is not None:
                    zone_count = len(self._filter_zones_to_boundary(slug, self._load_zones(slug)))
                else:
                    zone_count = len(json.loads(zones_path.read_text(encoding="utf-8")).get("features", []))
            except (OSError, json.JSONDecodeError, ValueError, KeyError):
                zone_count = 0
        parks_path = self.data_dir / f"{slug}_parks.geojson"
        park_count = 0
        if parks_path.is_file():
            try:
                park_count = len(self._read_geojson_file(slug, "parks").features)
            except (OSError, json.JSONDecodeError, ValueError, KeyError):
                park_count = 0
        presets = cfg.get("rainfall_presets_mm_hr")
        if not (isinstance(presets, list) and presets):
            presets = [25, 60, 100, 140]
        meta = CatchmentMeta(
            slug=slug,
            display_name=str(cfg.get("display_name") or slug.replace("-", " ").title()),
            region_label=str(cfg.get("region_label") or cfg.get("display_name") or slug.replace("-", " ").title()),
            area_km2=round(area_km2, 2),
            center_wgs84=[float(center[0]), float(center[1])],
            bbox_wgs84=[round(float(v), 6) for v in bbox],
            boundary_type="polygon" if boundary is not None else "bbox",
            hex_count=len(df),
            zone_count=zone_count,
            park_count=park_count,
            has_drains_layer=drains_exists,
            default_rainfall_mm_hr=int(cfg.get("default_rainfall_mm_hr") or 60),
            rainfall_presets_mm_hr=[int(v) for v in presets],
            landmarks=cfg.get("landmarks") or [],
            wsi_weights=self._wsi_weights(slug),
            ips_weights=self._ips_weights(slug),
            risk_tier_thresholds=self._tier_thresholds(slug),
            hydrology=self._hydro_cfg(slug),
            sandbox=self._sandbox_cfg(slug),
            ui=cfg.get("ui") or {},
            viewport=cfg.get("viewport") or {},
        )
        self._meta_cache[slug] = (meta_sig, meta)
        return meta

    def get_boundary_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        slug = _validate_slug(slug)
        cfg = self._load_config(slug)
        filename = cfg.get("catchment_boundary_filename")
        if filename:
            boundary_path = self.data_dir / filename
            if not boundary_path.is_file():
                raise FileNotFoundError(f"Configured boundary '{filename}' not found.")
            raw = json.loads(boundary_path.read_text(encoding="utf-8"))
            if raw.get("type") == "FeatureCollection":
                return GeoJSONFeatureCollection(features=raw.get("features") or [])
            if raw.get("type") == "Feature":
                return GeoJSONFeatureCollection(features=[raw])
            return GeoJSONFeatureCollection(features=[{"type": "Feature", "properties": {"slug": slug}, "geometry": raw}])
        min_lng, min_lat, max_lng, max_lat = self._get_bbox(slug)
        ring = [[min_lng, min_lat], [max_lng, min_lat], [max_lng, max_lat], [min_lng, max_lat], [min_lng, min_lat]]
        return GeoJSONFeatureCollection(features=[{
            "type": "Feature",
            "properties": {"slug": slug, "boundary_type": "bbox"},
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        }])

    def list_catchments(self) -> list[CatchmentMeta]:
        if not self.data_dir.exists():
            return []
        metas = []
        for p in sorted(self.data_dir.glob("*_h3_scores.parquet")):
            slug = p.name.removesuffix("_h3_scores.parquet")
            if not SLUG_RE.match(slug):
                continue
            metas.append(self.get_catchment_meta(slug))
        return metas

    def get_validation_report(self, slug: str) -> ValidationReport:
        slug = _validate_slug(slug)
        path = self.data_dir / f"{slug}_validation.json"
        if path.exists():
            raw = json.loads(path.read_text(encoding="utf-8"))
            return ValidationReport(**raw)
        return ValidationReport(
            catchment_slug=slug,
            validated=False,
            status_label="Unvalidated Screening Susceptibility",
            notes=(
                "No historical waterlogging incident dataset has been scored against this catchment yet. "
                "Run `packages/gis-pipeline/scripts/validate_incidents.py` with geocoded Delhi incident points "
                "to compute ROC-AUC, PR-AUC, and Top-10%/20% Lift."
            ),
        )

    def get_methodology_report(self, slug: str) -> MethodologyReport:
        slug = _validate_slug(slug)
        cfg = self._load_config(slug)
        dem_citation = next(
            citation for citation in self._get_brief_citations(slug)
            if citation.supports == "Terrain pooling and elevation-derived factors"
        )
        dem_license = dem_citation.note or "License details are not recorded for this build."
        return MethodologyReport(
            catchment_slug=slug,
            dem_resolution_m=30,
            boundary_source=(
                "configured_polygon"
                if self._get_boundary_geometries(slug) is not None
                else "exploratory_bbox"
            ),
            dem_source_name=dem_citation.source_name,
            spatial_uncertainty_note=(
                "Organic contours are Gaussian-smoothed (sigma=1.15) from a 30m DEM for visual readability. "
                "Treat boundaries as ±30m screening susceptibility zones, not parcel-exact flood lines."
            ),
            dem_license_note=dem_license,
            osm_drain_caveat=(
                "Drain proximity uses OpenStreetMap waterway tags (primarily trunk drains and nallahs). "
                "Minor kerbside and colony storm drains are frequently unmapped in OSM."
            ),
            display_wsi_cutoff=self._get_display_cutoff(slug),
            rational_method_max_area_ha=self._get_rational_max_ha(slug),
            wsi_weights=cfg.get("weights_wsi") or DEFAULT_WSI_WEIGHTS,
            stress_scenarios=self._get_scenarios(slug),
        )

    def get_forecast(self, slug: str) -> CatchmentForecastResponse:
        slug = _validate_slug(slug)
        from app.services.forecast import get_catchment_forecast

        coords = None
        try:
            meta = self.get_catchment_meta(slug)
            coords = (meta.center_wgs84[1], meta.center_wgs84[0], meta.region_label or meta.display_name)
        except FileNotFoundError:
            coords = None
        return get_catchment_forecast(slug, coords=coords)

    def get_ablation_report(self, slug: str) -> AblationReport:
        slug = _validate_slug(slug)
        from app.services.ablation import compute_ablation_report

        return compute_ablation_report(self.data_dir, slug)

    def calibrate_weights(
        self,
        slug: str,
        req: CalibrateWeightsRequest,
        workspace_id: str = "default",
    ) -> CalibrateWeightsResponse:
        slug = _validate_slug(slug)
        from app.routers.workspaces import get_scenario_store
        from app.services.calibration import evaluate_calibrated_weights

        extra = [
            (r.lat, r.lng)
            for r in get_scenario_store().list_field_incidents(
                slug, workspace_id, review_status="approved"
            )
            if r.consent_to_calibration
            and r.observed_at_utc is not None
        ]
        return evaluate_calibrated_weights(self.data_dir, slug, req, extra_points=extra)

    def report_field_incident(
        self,
        slug: str,
        req: FieldIncidentCreate,
        workspace_id: str = "default",
    ) -> FieldIncidentRecord:
        slug = _validate_slug(slug)
        if not self._is_inside_catchment(slug, req.lng, req.lat):
            raise ValueError(
                f"Incident coordinate is outside the configured {slug} pilot boundary."
            )
        if req.observed_at_utc and req.observed_at_utc > datetime.datetime.now(
            datetime.UTC
        ):
            raise ValueError("Incident observation time cannot be in the future.")
        from app.routers.workspaces import get_scenario_store

        return get_scenario_store().add_field_incident(slug, req, workspace_id)

    def list_field_incident_reports(
        self,
        slug: str,
        workspace_id: str,
        review_status: str = "pending",
    ) -> list[FieldIncidentRecord]:
        slug = _validate_slug(slug)
        from app.routers.workspaces import get_scenario_store

        return get_scenario_store().list_field_incidents(
            slug, workspace_id, review_status=review_status
        )

    def review_field_incident(
        self,
        slug: str,
        report_id: str,
        req: FieldIncidentReviewRequest,
        workspace_id: str,
        reviewer_subject: str,
    ) -> FieldIncidentRecord | None:
        slug = _validate_slug(slug)
        from app.routers.workspaces import get_scenario_store

        return get_scenario_store().review_field_incident(
            slug,
            workspace_id,
            report_id,
            req.review_status,
            reviewer_subject,
        )

    def list_basin_registry(self) -> list[BasinRegistryEntry]:
        entries: list[BasinRegistryEntry] = []
        for meta in self.list_catchments():
            rasters = (self._load_config(meta.slug).get("rasters") or {})
            entries.append(
                BasinRegistryEntry(
                    slug=meta.slug,
                    name=meta.region_label or meta.display_name,
                    city=meta.display_name,
                    area_km2=meta.area_km2,
                    status="active_pilot" if meta.zone_count > 0 else "schema_ready",
                    dem_source=str(
                        rasters.get("dem_filename")
                        or rasters.get("dem_fallback_filename")
                        or "30m DEM (see provenance manifest)"
                    ),
                    notes=f"{meta.hex_count} cells · {meta.zone_count} zones · {meta.park_count} parks ({meta.boundary_type})",
                )
            )
        return entries

    def get_incidents_geojson(
        self, slug: str, workspace_id: str = "default"
    ) -> GeoJSONFeatureCollection:
        base_fc = self._base_incidents_geojson(slug)
        from app.routers.workspaces import get_scenario_store

        reports = get_scenario_store().list_field_incidents(
            slug, workspace_id, review_status="approved"
        )
        extra_features = [
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [r.lng, r.lat]},
                "properties": {
                    "id": r.id,
                    "location": r.location,
                    "reported_at_utc": r.reported_at_utc,
                    "observed_at_utc": (
                        r.observed_at_utc.isoformat() if r.observed_at_utc else None
                    ),
                    "source": f"Field Report ({r.driver_tag}, ~{r.observed_depth_cm} cm)",
                    "source_type": r.source_type,
                    "source_reference": r.source_reference,
                    "image_url": r.image_url,
                    "image_credit": r.image_credit,
                    "consent_to_calibration": r.consent_to_calibration,
                    "note": r.reporter_note,
                },
            }
            for r in reports
            if self._is_inside_catchment(slug, r.lng, r.lat)
        ]
        return GeoJSONFeatureCollection(
            features=[*extra_features, *self._clip_incident_features(slug, base_fc.features)]
        )

    def _clip_incident_features(self, slug: str, features: list[dict]) -> list[dict]:
        if self._get_boundary_geometries(slug) is None:
            return features
        clipped = []
        for feature in features:
            geometry = (feature or {}).get("geometry") or {}
            coordinates = geometry.get("coordinates") or []
            if geometry.get("type") == "Point" and len(coordinates) >= 2:
                try:
                    lng, lat = float(coordinates[0]), float(coordinates[1])
                except (TypeError, ValueError):
                    continue
                if self._is_inside_catchment(slug, lng, lat):
                    clipped.append(feature)
        return clipped

    def _base_incidents_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        slug = _validate_slug(slug)
        # Prefer explicit GeoJSON if present
        gj_path = self.data_dir / f"{slug}_incidents.geojson"
        if gj_path.exists():
            raw = json.loads(gj_path.read_text(encoding="utf-8"))
            return GeoJSONFeatureCollection(features=raw.get("features", []))

        cfg = self._load_config(slug)
        configured_name = cfg.get("validation_incidents_filename")
        csv_candidates: list[Path] = []
        if isinstance(configured_name, str) and Path(configured_name).name == configured_name:
            csv_candidates.extend([
                self.data_dir / configured_name,
                self.data_dir.parent / "raw" / configured_name,
            ])
        csv_candidates.extend([
            self.data_dir / f"{slug}_waterlogging_incidents.csv",
            self.data_dir / f"{slug}_incidents.csv",
            self.data_dir.parent / "raw" / "delhi_waterlogging_incidents.csv",
        ])
        for csv_path in csv_candidates:
            if csv_path.exists():
                features: list[dict] = []
                with csv_path.open("r", encoding="utf-8") as f:
                    reader = csv.DictReader(f)
                    for idx, row in enumerate(reader, start=1):
                        try:
                            lat = float(row.get("lat") or row.get("latitude") or "")
                            lon = float(
                                row.get("lon")
                                or row.get("lng")
                                or row.get("longitude")
                                or ""
                            )
                        except ValueError:
                            continue
                        props: dict = {
                            "id": f"INC-{idx:02d}",
                            "name": row.get("name") or f"Incident {idx}",
                            "source": row.get("source") or "Historical Waterlogging Record",
                        }
                        if row.get("source_url"):
                            props["source_reference"] = row["source_url"]
                        if row.get("observed_date"):
                            props["date"] = row["observed_date"]
                        features.append(
                            {
                                "type": "Feature",
                                "geometry": {
                                    "type": "Point",
                                    "coordinates": [lon, lat],
                                },
                                "properties": props,
                            }
                        )
                return GeoJSONFeatureCollection(features=features)
        return GeoJSONFeatureCollection(features=[])

    def _centroid_anchors(
        self, slug: str, layer: str, name_key: str, default_name: str, extra_fn=None
    ) -> list[dict]:
        out: list[dict] = []
        for f in self._read_geojson_file(slug, layer).features:
            props = f.get("properties", {}) or {}
            _, centroid = _geom_bbox_and_centroid(f.get("geometry", {}))
            item = {"coord": centroid, "name": str(props.get(name_key) or default_name)}
            if extra_fn:
                item.update(extra_fn(props))
            out.append(item)
        return out

    def _load_anchors(self, slug: str) -> tuple[list[dict], list[dict], list[dict]]:
        drain_signature = _file_signature([self.data_dir / f"{slug}_drains.geojson"])
        cached_drains = self._drain_anchors_cache.get(slug)
        if not cached_drains or cached_drains[0] != drain_signature:
            dpts: list[dict] = []
            for f in self.get_drains_geojson(slug).features:
                props = f.get("properties", {}) or {}
                raw_name = props.get("name")
                wtype = str(props.get("waterway") or "drain").title()
                name = (
                    str(raw_name).strip()
                    if raw_name and str(raw_name).lower() != "none"
                    else f"Mapped {wtype} (OSM)"
                )
                pts = list(_iter_coords(f.get("geometry", {})))
                for x, y in pts[:: max(1, len(pts) // 8)]:
                    dpts.append(
                        {
                            "coord": [round(float(x), 6), round(float(y), 6)],
                            "name": name,
                        }
                    )
            self._drain_anchors_cache[slug] = (drain_signature, dpts)
        park_signature = _file_signature([self.data_dir / f"{slug}_parks.geojson"])
        cached_parks = self._park_anchors_cache.get(slug)
        if not cached_parks or cached_parks[0] != park_signature:
            parks = self._centroid_anchors(
                slug,
                "parks",
                "park_name",
                "Public Park",
                lambda p: {"area_sqm": float(p.get("park_area_sqm") or 0.0)},
            )
            self._park_anchors_cache[slug] = (park_signature, parks)
        underpass_signature = _file_signature([self.data_dir / f"{slug}_underpasses.geojson"])
        cached_underpasses = self._underpass_anchors_cache.get(slug)
        if not cached_underpasses or cached_underpasses[0] != underpass_signature:
            underpasses = self._centroid_anchors(
                slug, "underpasses", "name", "Road Underpass Dip"
            )
            self._underpass_anchors_cache[slug] = (underpass_signature, underpasses)
        return (
            self._drain_anchors_cache[slug][1],
            self._park_anchors_cache[slug][1],
            self._underpass_anchors_cache[slug][1],
        )

    def _load_catchment(self, slug: str) -> pd.DataFrame:
        slug = _validate_slug(slug)
        parquet_path = self.data_dir / f"{slug}_h3_scores.parquet"
        if not parquet_path.exists():
            raise FileNotFoundError(
                f"Dataset '{parquet_path.name}' not found in '{self.data_dir}'. "
                f"Run `packages/gis-pipeline/scripts/run_pipeline.py --config configs/{slug}.json` to generate real telemetry."
            )
        signature = _file_signature([parquet_path])
        cached = self._cache.get(slug)
        if cached and cached[0] == signature:
            return cached[1]

        con = duckdb.connect()
        try:
            df = con.execute(
                f"""
                SELECT
                    CAST(h3_id AS VARCHAR) AS h3_id,
                    CAST(wsi_score AS DOUBLE) AS wsi_score,
                    CAST(ips_score AS DOUBLE) AS ips_score,
                    COALESCE(CAST(twi_p90 AS DOUBLE), 0.0) AS twi_p90,
                    COALESCE(CAST(sink_max_m AS DOUBLE), 0.0) AS sink_max_m,
                    COALESCE(CAST(impervious_pct AS DOUBLE), 0.0) AS impervious_pct,
                    COALESCE(CAST(nearest_drain_m AS DOUBLE), 500.0) AS nearest_drain_m,
                    COALESCE(CAST(underpass_trap AS BOOLEAN), FALSE) AS underpass_trap,
                    COALESCE(CAST(arterial_road_m AS DOUBLE), 0.0) AS arterial_road_m,
                    COALESCE(CAST(park_name AS VARCHAR), 'None mapped') AS park_name,
                    COALESCE(CAST(park_area_sqm AS DOUBLE), 0.0) AS park_area_sqm,
                    COALESCE(CAST(nearest_park_m AS DOUBLE), 999.0) AS nearest_park_m
                FROM read_parquet('{parquet_path.as_posix()}')
                """
            ).df()
        finally:
            con.close()

        df["twi_n"] = _minmax(df["twi_p90"])
        df["trap_n"] = (
            0.5 * _minmax(df["sink_max_m"]) + 0.5 * df["underpass_trap"].astype(float)
        ).clip(0, 1)
        df["drain_def_n"] = _minmax(df["nearest_drain_m"])
        df["exposure_n"] = _minmax(df["arterial_road_m"])
        df["nbs_feas_n"] = (1.0 - _minmax(df["nearest_park_m"])).clip(0, 1)
        w = self._wsi_weights(slug)
        iw = self._ips_weights(slug)
        hcfg = self._hydro_cfg(slug)
        base_runoff = (df["impervious_pct"] / 100.0).clip(0.0, 1.0)
        base_storm = _rainfall_to_scalar(float(hcfg.get("default_rainfall_mm_hr", 60.0)))
        df["base_wsi"] = (
            (
                w["twi"] * df["twi_n"]
                + w["trap"] * df["trap_n"]
                + w["runoff"] * base_runoff
                + w["drain_deficit"] * df["drain_def_n"]
                + w["storm"] * base_storm
            )
            .clip(0.0, 1.0)
            .round(3)
        )
        df["impact_n"] = (
            iw["exposure"] * df["exposure_n"]
            + iw["nbs_feasibility"] * df["nbs_feas_n"]
            + iw["baseline_priority"] * 0.5
        ).clip(0.0, 1.0)
        df["base_ips"] = (
            np.sqrt(df["base_wsi"] * df["impact_n"]).clip(0.0, 1.0).round(3)
        )

        self._cache[slug] = (signature, df)
        return df

    def _load_zones(self, slug: str) -> list[dict]:
        slug = _validate_slug(slug)
        zones_path = self.data_dir / f"{slug}_waterlogging_zones.geojson"
        if not zones_path.exists():
            raise FileNotFoundError(
                f"Organic waterlogging layer '{zones_path.name}' not found. "
                f"Re-run `uv run python scripts/run_pipeline.py --config configs/{slug}.json`."
            )
        signature = _file_signature([
            zones_path,
            self.data_dir / f"{slug}_drains.geojson",
            self.data_dir / f"{slug}_parks.geojson",
            self.data_dir / f"{slug}_underpasses.geojson",
        ])
        cached = self._zones_cache.get(slug)
        if cached and cached[0] == signature:
            return cached[1]
        raw = json.loads(zones_path.read_text(encoding="utf-8"))
        feats = raw.get("features", [])
        drain_anchors, park_anchors, up_anchors = self._load_anchors(slug)

        centroids = np.empty((len(feats), 2), dtype=np.float64)
        for idx, f in enumerate(feats):
            bbox, centroid = _geom_bbox_and_centroid(f.get("geometry", {}))
            p = f.setdefault("properties", {})
            p["_bbox"] = bbox
            p["_centroid"] = centroid
            centroids[idx, 0] = centroid[0]
            centroids[idx, 1] = centroid[1]

        def _batch_nearest(anchors: list[dict]) -> list[dict | None]:
            if not anchors or not feats:
                return [None] * len(feats)
            a_coords = np.asarray([a["coord"] for a in anchors], dtype=np.float64)
            out_idx = np.empty(len(feats), dtype=np.int64)
            chunk = 512
            for start in range(0, len(feats), chunk):
                c_slice = centroids[start : start + chunk]
                dx = c_slice[:, 0:1] - a_coords[:, 0][None, :]
                dy = c_slice[:, 1:2] - a_coords[:, 1][None, :]
                out_idx[start : start + chunk] = np.argmin(dx * dx + dy * dy, axis=1)
            return [anchors[int(i)] for i in out_idx]

        nearest_drains = _batch_nearest(drain_anchors)
        nearest_parks = _batch_nearest(park_anchors)

        up_coords = (
            np.asarray([u["coord"] for u in up_anchors], dtype=np.float64)
            if up_anchors
            else None
        )

        for idx, f in enumerate(feats):
            p = f["properties"]
            centroid = p["_centroid"]
            nearest_drain = nearest_drains[idx]
            p["_nearest_drain_coord"] = (
                nearest_drain["coord"] if nearest_drain else None
            )
            p["_nearest_drain_name"] = (
                nearest_drain["name"] if nearest_drain else "Mapped Trunk Drain (OSM)"
            )

            nearest_park = nearest_parks[idx]
            p["_nearest_park_coord"] = nearest_park["coord"] if nearest_park else None

            nearby_ups: list[dict] = []
            if up_coords is not None:
                cand_mask = (
                    (np.abs(up_coords[:, 0] - centroid[0]) <= 0.0055)
                    & (np.abs(up_coords[:, 1] - centroid[1]) <= 0.0045)
                )
                for ui in np.flatnonzero(cand_mask):
                    up = up_anchors[int(ui)]
                    dist = _haversine_m(centroid, up["coord"])
                    if dist <= 450.0:
                        nearby_ups.append(
                            {
                                "name": up["name"],
                                "coord": up["coord"],
                                "dist_m": round(dist, 0),
                            }
                        )
                nearby_ups.sort(key=lambda x: x["dist_m"])
            p["_nearby_underpasses"] = nearby_ups[:4]

        self._zones_cache[slug] = (signature, feats)
        return feats

    def simulate_zones(
        self, slug: str, req: SimulationRequest, workspace_id: str = "default"
    ) -> OrganicZonesResponse:
        slug = _validate_slug(slug)
        cfg = self._load_config(slug)
        hcfg = self._hydro_cfg(slug)
        mm_hr, period = _resolve_rainfall(req, hcfg.get("storm_to_mm"))
        sig_paths = [
            self.data_dir / f"{slug}_waterlogging_zones.geojson",
            self.data_dir / f"{slug}_drains.geojson",
            self.data_dir / f"{slug}_parks.geojson",
            self.data_dir / f"{slug}_underpasses.geojson",
            self.data_dir / f"{slug}_config.json",
            self.data_dir.parent.parent / "configs" / f"{slug}.json",
        ]
        bfile = cfg.get("catchment_boundary_filename")
        if isinstance(bfile, str) and Path(bfile).name == bfile:
            sig_paths.append(self.data_dir / bfile)
        sim_sig = _file_signature(sig_paths)
        cache_key = (
            slug,
            sim_sig,
            round(mm_hr, 2),
            int(req.projection_years),
            round(float(req.nbs_impervious_reduction_pct), 2),
            bool(req.park_detention_enabled),
            round(float(req.drain_clog_pct), 1),
            bool(req.include_below_cutoff_zones),
            tuple(sorted(req.target_zone_ids or [])),
        )
        cached_sim = self._sim_zones_cache.get(cache_key)
        if cached_sim is not None:
            self._sim_zones_cache.move_to_end(cache_key)
            if cached_sim.summary.workspace_id == workspace_id:
                return cached_sim
            return cached_sim.model_copy(
                update={"summary": cached_sim.summary.model_copy(update={"workspace_id": workspace_id})}
            )

        feats = self._load_zones(slug)
        feats = self._filter_zones_to_boundary(slug, feats)
        w = self._wsi_weights(slug)
        thresholds = self._tier_thresholds(slug)
        scenarios = self._get_scenarios(slug)
        proj = scenarios[str(int(req.projection_years))]
        display_cutoff = float(cfg.get("display_wsi_cutoff", thresholds["moderate"]))
        rational_max_ha = float(cfg.get("rational_method_max_area_ha", 50.0))
        park_mult = float(hcfg.get("park_detention_multiplier", 0.72))
        park_radius = float(hcfg.get("park_search_radius_m", 350.0))
        park_min_sqm = float(hcfg.get("park_min_area_sqm", 2500.0))
        park_depth_m = float(hcfg.get("park_storage_depth_m", 0.30))
        park_cap_coeff = float(hcfg.get("park_runoff_capture_coeff", 0.15))
        pond_rain_c = float(hcfg.get("ponding_rain_coeff", 0.42))
        pond_up_bonus = float(hcfg.get("ponding_underpass_bonus_cm", 18.0))
        pond_min = float(hcfg.get("ponding_min_cm", 8.0))
        pond_max = float(hcfg.get("ponding_max_cm", 115.0))

        rain_mult = float(proj["rain_mult"])
        effective_mm = mm_hr * rain_mult
        storm_scalar = _rainfall_to_scalar(effective_mm)
        base_storm_scalar = _rainfall_to_scalar(float(hcfg.get('default_rainfall_mm_hr', 60.0)))
        target_set = set(req.target_zone_ids) if req.target_zone_ids else None

        out_features: list[dict] = []
        tier_counts = {"Critical": 0, "High": 0, "Moderate": 0, "Low": 0}
        wsi_vals: list[float] = []
        ips_vals: list[float] = []
        wsi_deltas: list[float] = []

        for f in feats:
            p = f.get("properties", {})
            zone_id = str(p.get("zone_id", "Z-000"))
            twi_n = float(p.get("twi_n", 0.5))
            trap_n = float(p.get("trap_n", 0.3))
            drain_def_n = float(p.get("drain_def_n", 0.5))
            impact_n = float(p.get("impact_n", 0.5))
            band_offset = BAND_OFFSETS.get(str(p.get("contour_band", "Moderate")), 0.0)
            orig_imp = float(p.get("impervious_pct", 50.0))

            base_runoff_n = min(1.0, max(0.0, orig_imp / 100.0))
            base_wsi = round(
                min(
                    1.0,
                    max(
                        0.0,
                        w["twi"] * twi_n
                        + w["trap"] * trap_n
                        + w["runoff"] * base_runoff_n
                        + w["drain_deficit"] * drain_def_n
                        + w["storm"] * base_storm_scalar
                        + band_offset,
                    ),
                ),
                3,
            )
            base_ips = round(
                min(1.0, max(0.0, float(math.sqrt(base_wsi * impact_n)))), 3
            )

            apply_nbs = (target_set is None) or (zone_id in target_set)
            projected_imp = min(99.0, orig_imp + float(proj["imp_creep"]))
            sim_imp = max(
                0.0,
                projected_imp
                - (req.nbs_impervious_reduction_pct if apply_nbs else 0.0),
            )
            runoff_n = min(1.0, max(0.0, sim_imp / 100.0))

            drain_def_eff = min(1.0, drain_def_n * float(proj["drain_decay"]))
            clog_frac = max(0.0, min(1.0, float(req.drain_clog_pct) / 100.0))
            if clog_frac > 0.0:
                drain_def_eff = min(1.0, drain_def_eff + (1.0 - drain_def_eff) * clog_frac)
            park_area_sqm = float(p.get("park_area_sqm", 0.0))
            nearest_park_m = round(float(p.get("nearest_park_m", 999.0)), 1)
            if (
                apply_nbs
                and req.park_detention_enabled
                and nearest_park_m <= park_radius
                and park_area_sqm >= park_min_sqm
            ):
                drain_def_eff = drain_def_eff * park_mult

            static_wsi = (
                w["twi"] * twi_n
                + w["trap"] * trap_n
                + w["runoff"] * runoff_n
                + w["drain_deficit"] * drain_def_eff
                + band_offset
            )
            sim_wsi = round(min(1.0, max(0.0, static_wsi + w["storm"] * storm_scalar)), 3)
            sim_ips = round(min(1.0, max(0.0, float(math.sqrt(sim_wsi * impact_n)))), 3)
            wsi_delta = round(sim_wsi - base_wsi, 3)
            ips_delta = round(sim_ips - base_ips, 3)
            tier = _risk_tier(sim_wsi, thresholds)
            rain_to_flood = _rain_to_flood_mm(static_wsi, rain_mult, threshold=thresholds["high"])

            if (
                sim_wsi < display_cutoff
                and not req.include_below_cutoff_zones
                and (target_set is None or zone_id not in target_set)
            ):
                tier_counts["Low"] += 1
                continue

            tier_counts[tier] += 1
            wsi_vals.append(sim_wsi)
            ips_vals.append(sim_ips)
            wsi_deltas.append(wsi_delta)

            nearest_drain_m = round(float(p.get("nearest_drain_m", 0.0)), 1)
            nearest_drain_name = str(
                p.get("_nearest_drain_name", "Mapped Trunk Drain (OSM)")
            )
            sink_max_m = _clean_sink_m(p.get("sink_max_m", 0.0))
            underpass_trap = bool(p.get("underpass_trap", False))
            area_ha = float(p.get("area_ha", 0.5))
            raw_park_name = str(p.get("park_name", "None mapped"))
            park_name = "Retention Pond" if raw_park_name == "water=pond" else raw_park_name

            runoff_c = 0.25 + 0.65 * runoff_n
            area_sqm = area_ha * 10000.0
            runoff_volume_kl = round(runoff_c * (effective_mm / 1000.0) * area_sqm, 1)
            rational_valid = area_ha <= rational_max_ha
            peak_flow_lps = (
                round((runoff_volume_kl * 1000.0) / 3600.0, 1)
                if rational_valid
                else None
            )
            rational_scope_note = (
                f"Zone-scale Rational Method (area {area_ha:.2f} ha <= {rational_max_ha:.0f} ha cap)"
                if rational_valid
                else f"Zone area ({area_ha:.1f} ha) exceeds Rational Method small-catchment limit (>{rational_max_ha:.0f} ha); peak flow suppressed."
            )
            est_ponding_cm = round(
                min(
                    pond_max,
                    max(
                        pond_min,
                        (effective_mm * pond_rain_c * sim_wsi)
                        + (pond_up_bonus if underpass_trap else 0.0),
                    ),
                )
            )

            park_capacity_kl = (
                round(park_cap_coeff * park_area_sqm * park_depth_m, 1)
                if park_area_sqm >= park_min_sqm
                else 0.0
            )
            park_offset_pct = (
                round(min(100.0, (100.0 * park_capacity_kl / runoff_volume_kl)))
                if runoff_volume_kl > 0
                else 0
            )

            headline, diag_summary, drivers, actions = _build_diagnosis(
                twi_n=twi_n,
                trap_n=trap_n,
                runoff_n=runoff_n,
                drain_def_eff=drain_def_eff,
                impervious_pct=sim_imp,
                nearest_drain_m=nearest_drain_m,
                nearest_drain_name=nearest_drain_name,
                sink_max_m=sink_max_m,
                underpass_trap=underpass_trap,
                area_ha=area_ha,
                park_name=park_name,
                nearest_park_m=nearest_park_m,
                park_offset_pct=park_offset_pct,
            )

            cfg_center = cfg.get("center_wgs84") or [0.0, 0.0]
            centroid = p.get("_centroid", cfg_center)
            out_features.append(
                {
                    "type": "Feature",
                    "geometry": f["geometry"],
                    "properties": {
                        "zone_id": zone_id,
                        "hotspot_id": p.get("hotspot_id") or f"{slug}:{zone_id}",
                        "area_is_exclusive": p.get("area_is_exclusive", False),
                        "contour_band": str(p.get("contour_band", "Moderate")),
                        "area_ha": area_ha,
                        "wsi_score": sim_wsi,
                        "ips_score": sim_ips,
                        "risk_tier": tier,
                        "twi_p90": round(float(p.get("twi_p90", 0.0)), 2),
                        "sink_max_m": sink_max_m,
                        "impervious_pct": round(sim_imp, 1),
                        "nearest_drain_m": nearest_drain_m,
                        "nearest_drain_name": nearest_drain_name,
                        "underpass_trap": underpass_trap,
                        "arterial_road_m": round(
                            float(p.get("arterial_road_m", 0.0)), 1
                        ),
                        "park_name": park_name,
                        "park_area_sqm": park_area_sqm,
                        "nearest_park_m": nearest_park_m,
                        "wsi_delta": wsi_delta,
                        "ips_delta": ips_delta,
                        "centroid_lng": centroid[0],
                        "centroid_lat": centroid[1],
                        "bbox": p.get("_bbox", cfg.get("bbox_wgs84") or [cfg_center[0], cfg_center[1], cfg_center[0], cfg_center[1]]),
                        "nearest_drain_coord": p.get("_nearest_drain_coord"),
                        "nearest_park_coord": p.get("_nearest_park_coord"),
                        "nearby_underpasses": p.get("_nearby_underpasses", []),
                        "runoff_volume_kl": runoff_volume_kl,
                        "peak_flow_lps": peak_flow_lps,
                        "rational_method_valid": rational_valid,
                        "rational_scope_note": rational_scope_note,
                        "est_ponding_cm": est_ponding_cm,
                        "rain_to_flood_mm": rain_to_flood,
                        "park_capacity_kl": park_capacity_kl,
                        "park_offset_pct": park_offset_pct,
                        "diagnosis_headline": headline,
                        "diagnosis_summary": diag_summary,
                        "drivers": drivers,
                        "recommended_actions": actions,
                    },
                }
            )

        order = {"Low": 0, "Moderate": 1, "High": 2, "Critical": 3}
        out_features.sort(key=lambda x: order.get(x["properties"]["risk_tier"], 0))

        summary = CatchmentSummary(
            catchment_slug=slug,
            workspace_id=workspace_id,
            total_hexes=len(out_features),
            critical_count=tier_counts["Critical"],
            high_count=tier_counts["High"],
            moderate_count=tier_counts["Moderate"],
            low_count=tier_counts["Low"],
            mean_wsi=round(float(np.mean(wsi_vals)), 3) if wsi_vals else 0.0,
            mean_ips=round(float(np.mean(ips_vals)), 3) if ips_vals else 0.0,
            mean_wsi_delta=round(float(np.mean(wsi_deltas)), 3) if wsi_deltas else 0.0,
            storm_return_period=period,
            rainfall_mm_hr=round(mm_hr, 1),
            projection_years=req.projection_years,
            nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
            park_detention_enabled=req.park_detention_enabled,
            drain_clog_pct=round(float(req.drain_clog_pct), 1),
            data_attribution=self._get_data_attribution(slug),
        )
        resp = OrganicZonesResponse(
            summary=summary,
            zones_geojson=GeoJSONFeatureCollection(features=out_features),
        )
        if len(self._sim_zones_cache) >= 16:
            self._sim_zones_cache.popitem(last=False)
        self._sim_zones_cache[cache_key] = resp
        self._sim_zones_cache.move_to_end(cache_key)
        return resp

    def screen_sites(
        self, slug: str, req: ScreenRequest, workspace_id: str = "default"
    ) -> PortfolioScreenResponse:
        slug = _validate_slug(slug)
        sim = self.simulate_zones(
            slug,
            SimulationRequest(
                rainfall_mm_hr=req.rainfall_mm_hr,
                projection_years=req.projection_years,
                nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
                park_detention_enabled=req.park_detention_enabled,
                include_below_cutoff_zones=True,
            ),
            workspace_id=workspace_id,
        )
        zone_feats = sim.zones_geojson.features
        cfg = self._load_config(slug)
        has_configured_polygon = self._get_boundary_geometries(slug) is not None
        hcfg = self._hydro_cfg(slug)
        thresholds = self._tier_thresholds(slug)
        nearby_radius_m = float(hcfg.get("screener_nearby_radius_m", 220.0))
        nearby_scale = float(hcfg.get("screener_nearby_scale", 0.85))
        outside_score = int(hcfg.get("screener_outside_zones_score", 22))
        outside_onset = float(hcfg.get("screener_outside_zones_onset_mm", 140.0))
        drain_anchors, park_anchors, _ = self._load_anchors(slug)

        results: list[ScreenedSiteResult] = []
        counts = {"Critical": 0, "High": 0, "Moderate": 0, "Low": 0}
        in_catchment_scores: list[int] = []

        for site in req.sites:
            if not self._is_inside_catchment(slug, site.lng, site.lat):
                results.append(
                    ScreenedSiteResult(
                        name=site.name,
                        lat=site.lat,
                        lng=site.lng,
                        in_catchment=False,
                        match_type="outside_catchment",
                        assessment_note="Outside the active pilot boundary; no within-catchment risk estimate is provided.",
                        screening_score_100=0,
                        risk_tier="Low",
                        est_ponding_cm=0,
                        top_driver="Outside Pilot Area",
                        diagnosis_headline=(
                            f"Coordinates fall outside the configured {cfg.get('display_name', slug)} boundary"
                            if has_configured_polygon
                            else f"Coordinates fall outside the {cfg.get('display_name', slug)} bounding box"
                        ),
                    )
                )
                continue

            # 1. Exact point-in-polygon match (prefer highest WSI band if nested contours overlap)
            hit_feat = None
            for f in reversed(zone_feats):
                bb = f["properties"]["bbox"]
                if (
                    bb[0] <= site.lng <= bb[2]
                    and bb[1] <= site.lat <= bb[3]
                    and _point_in_geom(site.lng, site.lat, f["geometry"])
                ):
                    hit_feat = f
                    break

            match_type = "inside_zone"
            # 2. Fallback: nearest screening pocket within 220m
            if hit_feat is None and zone_feats:
                best_dist = float("inf")
                best_f = None
                for f in zone_feats:
                    c = [
                        f["properties"]["centroid_lng"],
                        f["properties"]["centroid_lat"],
                    ]
                    d = _haversine_m([site.lng, site.lat], c)
                    if d < best_dist:
                        best_dist = d
                        best_f = f
                if best_f is not None and best_dist <= nearby_radius_m:
                    hit_feat = best_f
                    match_type = "nearby_zone"

            if hit_feat is not None:
                p = hit_feat["properties"]
                scale = 1.0 if match_type == "inside_zone" else nearby_scale
                score_100 = round(min(100.0, max(0.0, p["wsi_score"] * 100.0 * scale)))
                tier = _risk_tier(score_100 / 100.0, thresholds)
                counts[tier] += 1
                in_catchment_scores.append(score_100)
                top_drv = (
                    p["drivers"][0]["label"] if p.get("drivers") else "Surface Runoff"
                )
                results.append(
                    ScreenedSiteResult(
                        name=site.name,
                        lat=site.lat,
                        lng=site.lng,
                        in_catchment=True,
                        matched_zone_id=p["zone_id"],
                        matched_hotspot_id=p.get("hotspot_id"),
                        match_type=match_type,
                        assessment_note=(
                            "Directly matched to a modeled waterlogging zone. This is a scenario screening score, not a site-specific probability."
                            if match_type == "inside_zone"
                            else "No direct zone overlap; score is based on the nearest modeled zone within 220 m and scaled down. This is a proxy, not a site-specific probability."
                        ),
                        screening_score_100=score_100,
                        risk_tier=tier,
                        est_ponding_cm=round(p["est_ponding_cm"] * scale),
                        rain_to_flood_mm=p.get("rain_to_flood_mm"),
                        impervious_pct=p["impervious_pct"],
                        nearest_drain_name=p["nearest_drain_name"],
                        nearest_drain_m=p["nearest_drain_m"],
                        park_name=p["park_name"],
                        nearest_park_m=p["nearest_park_m"],
                        top_driver=top_drv,
                        diagnosis_headline=p["diagnosis_headline"],
                    )
                )
            else:
                # Inside active catchment but outside all >=0.38 pooling pockets
                nd = _nearest_anchor([site.lng, site.lat], drain_anchors)
                npark = _nearest_anchor([site.lng, site.lat], park_anchors)
                d_drain = (
                    round(_haversine_m([site.lng, site.lat], nd["coord"]), 1)
                    if nd
                    else None
                )
                d_park = (
                    round(_haversine_m([site.lng, site.lat], npark["coord"]), 1)
                    if npark
                    else None
                )
                counts["Low"] += 1
                in_catchment_scores.append(outside_score)
                results.append(
                    ScreenedSiteResult(
                        name=site.name,
                        lat=site.lat,
                        lng=site.lng,
                        in_catchment=True,
                        matched_zone_id=None,
                        match_type="outside_zones",
                        assessment_note="Inside the pilot boundary but outside mapped pooling zones; the low score is a model fallback, not evidence of no flood risk.",
                        screening_score_100=outside_score,
                        risk_tier="Low",
                        est_ponding_cm=0,
                        rain_to_flood_mm=outside_onset,
                        nearest_drain_name=nd["name"]
                        if nd
                        else "Mapped Trunk Drain (OSM)",
                        nearest_drain_m=d_drain,
                        park_name=npark["name"] if npark else "None mapped",
                        nearest_park_m=d_park,
                        top_driver="Low Topographic Pooling",
                        diagnosis_headline="Outside mapped waterlogging pockets under current storm scenario",
                    )
                )

        return PortfolioScreenResponse(
            catchment_slug=slug,
            boundary_source=(
                "configured_polygon" if has_configured_polygon else "exploratory_bbox"
            ),
            assessment_note=(
                "Scenario-based susceptibility screening; scores are not calibrated probabilities."
                + (
                    " Site membership uses the configured catchment polygon."
                    if has_configured_polygon
                    else " Site membership uses the exploratory bounding box because no authoritative pilot polygon is configured."
                )
            ),
            total_sites=len(results),
            in_catchment_count=len(in_catchment_scores),
            critical_count=counts["Critical"],
            high_count=counts["High"],
            moderate_count=counts["Moderate"],
            low_count=counts["Low"],
            mean_score_100=round(float(np.mean(in_catchment_scores)), 1)
            if in_catchment_scores
            else 0.0,
            rainfall_mm_hr=req.rainfall_mm_hr,
            projection_years=req.projection_years,
            data_attribution=sim.summary.data_attribution,
            sites=results,
        )

    def simulate(
        self, slug: str, req: SimulationRequest, workspace_id: str = "default"
    ) -> CatchmentResponse:
        base = self._filter_cells_to_boundary(slug, self._load_catchment(slug))
        w = self._wsi_weights(slug)
        thresholds = self._tier_thresholds(slug)
        hcfg = self._hydro_cfg(slug)
        mm_hr, period = _resolve_rainfall(req, hcfg.get("storm_to_mm"))
        proj = self._get_scenarios(slug)[str(int(req.projection_years))]
        park_mult = float(hcfg.get("park_detention_multiplier", 0.72))
        park_radius = float(hcfg.get("park_search_radius_m", 350.0))
        park_min_sqm = float(hcfg.get("park_min_area_sqm", 2500.0))
        storm_scalar = _rainfall_to_scalar(mm_hr * float(proj["rain_mult"]))

        mask = (
            base["h3_id"].isin(req.target_h3_ids)
            if req.target_h3_ids
            else pd.Series(True, index=base.index)
        )
        proj_imp = np.minimum(99.0, base["impervious_pct"] + float(proj["imp_creep"]))
        sim_imp = np.where(
            mask, np.maximum(0.0, proj_imp - req.nbs_impervious_reduction_pct), proj_imp
        )
        runoff_n = pd.Series(sim_imp / 100.0, index=base.index).clip(0.0, 1.0)

        drain_def_eff = np.minimum(
            1.0, base["drain_def_n"].to_numpy(copy=True) * float(proj["drain_decay"])
        )
        clog_frac = max(0.0, min(1.0, float(req.drain_clog_pct) / 100.0))
        if clog_frac > 0.0:
            drain_def_eff = np.minimum(1.0, drain_def_eff + (1.0 - drain_def_eff) * clog_frac)
        if req.park_detention_enabled:
            eligible_park = (
                mask.to_numpy()
                & (base["nearest_park_m"].to_numpy() <= park_radius)
                & (base["park_area_sqm"].to_numpy() >= park_min_sqm)
            )
            drain_def_eff = np.where(eligible_park, drain_def_eff * park_mult, drain_def_eff)

        sim_wsi = (
            (
                w["twi"] * base["twi_n"]
                + w["trap"] * base["trap_n"]
                + w["runoff"] * runoff_n
                + w["drain_deficit"] * drain_def_eff
                + w["storm"] * storm_scalar
            )
            .clip(0.0, 1.0)
            .round(3)
        )
        sim_ips = np.sqrt(sim_wsi * base["impact_n"]).clip(0.0, 1.0).round(3)

        wsi_delta = (sim_wsi - base["base_wsi"]).round(3)
        ips_delta = (sim_ips - base["base_ips"]).round(3)

        hexes: list[HexFeature] = []
        tier_counts = {"Critical": 0, "High": 0, "Moderate": 0, "Low": 0}
        centers = self._cell_centers_safe(slug)
        for row, sw, si, imp, wd, id_ in zip(
            base.itertuples(index=False),
            sim_wsi,
            sim_ips,
            sim_imp,
            wsi_delta,
            ips_delta,
        ):
            tier = _risk_tier(float(sw), thresholds)
            tier_counts[tier] += 1
            hexes.append(
                HexFeature(
                    h3_id=row.h3_id,
                    wsi_score=float(sw),
                    ips_score=float(si),
                    risk_tier=tier,
                    twi_p90=round(float(row.twi_p90), 2),
                    sink_max_m=_clean_sink_m(row.sink_max_m),
                    impervious_pct=round(float(imp), 1),
                    nearest_drain_m=round(float(row.nearest_drain_m), 1),
                    underpass_trap=bool(row.underpass_trap),
                    arterial_road_m=round(float(row.arterial_road_m), 1),
                    park_name=str(row.park_name),
                    park_area_sqm=float(row.park_area_sqm),
                    nearest_park_m=round(float(row.nearest_park_m), 1),
                    wsi_delta=float(wd),
                    ips_delta=float(id_),
                    lng=(centers.get(row.h3_id, [None, None])[0]),
                    lat=(centers.get(row.h3_id, [None, None])[1]),
                )
            )

        summary = CatchmentSummary(
            catchment_slug=slug,
            workspace_id=workspace_id,
            total_hexes=len(hexes),
            critical_count=tier_counts["Critical"],
            high_count=tier_counts["High"],
            moderate_count=tier_counts["Moderate"],
            low_count=tier_counts["Low"],
            mean_wsi=round(float(sim_wsi.mean()), 3) if len(hexes) else 0.0,
            mean_ips=round(float(sim_ips.mean()), 3) if len(hexes) else 0.0,
            mean_wsi_delta=round(float(wsi_delta.mean()), 3) if len(hexes) else 0.0,
            storm_return_period=period,
            rainfall_mm_hr=round(mm_hr, 1),
            projection_years=req.projection_years,
            nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
            park_detention_enabled=req.park_detention_enabled,
            drain_clog_pct=round(float(req.drain_clog_pct), 1),
            data_attribution=self._get_data_attribution(slug),
        )
        return CatchmentResponse(summary=summary, hexes=hexes)

    def get_hex_profile(self, slug: str, h3_id: str) -> HexFeature:
        base = self._filter_cells_to_boundary(slug, self._load_catchment(slug))
        matches = base.loc[base["h3_id"] == h3_id]
        if matches.empty:
            raise KeyError(f"Hexagon '{h3_id}' not found in catchment '{slug}'.")

        row = matches.iloc[0]
        w = self._wsi_weights(slug)
        thresholds = self._tier_thresholds(slug)
        hcfg = self._hydro_cfg(slug)
        req = SimulationRequest()
        mm_hr, _period = _resolve_rainfall(req, hcfg.get("storm_to_mm"))
        proj = self._get_scenarios(slug)[str(int(req.projection_years))]
        storm_scalar = _rainfall_to_scalar(mm_hr * float(proj["rain_mult"]))
        targeted = not req.target_h3_ids or h3_id in req.target_h3_ids
        projected_impervious = min(
            99.0, float(row["impervious_pct"]) + float(proj["imp_creep"])
        )
        impervious = (
            max(0.0, projected_impervious - req.nbs_impervious_reduction_pct)
            if targeted
            else projected_impervious
        )
        drain_deficit = min(
            1.0, float(row["drain_def_n"]) * float(proj["drain_decay"])
        )
        if (
            req.park_detention_enabled
            and targeted
            and float(row["nearest_park_m"]) <= float(hcfg.get("park_search_radius_m", 350.0))
            and float(row["park_area_sqm"]) >= float(hcfg.get("park_min_area_sqm", 2500.0))
        ):
            drain_deficit *= float(hcfg.get("park_detention_multiplier", 0.72))

        wsi = round(
            min(
                1.0,
                max(
                    0.0,
                    w["twi"] * float(row["twi_n"])
                    + w["trap"] * float(row["trap_n"])
                    + w["runoff"] * min(1.0, max(0.0, impervious / 100.0))
                    + w["drain_deficit"] * drain_deficit
                    + w["storm"] * storm_scalar,
                ),
            ),
            3,
        )
        ips = round(
            min(1.0, max(0.0, float(np.sqrt(wsi * float(row["impact_n"]))))), 3
        )
        wsi_delta = round(wsi - float(row["base_wsi"]), 3)
        ips_delta = round(ips - float(row["base_ips"]), 3)
        return HexFeature(
            h3_id=str(row["h3_id"]),
            wsi_score=wsi,
            ips_score=ips,
            risk_tier=_risk_tier(wsi, thresholds),
            twi_p90=round(float(row["twi_p90"]), 2),
            sink_max_m=_clean_sink_m(row["sink_max_m"]),
            impervious_pct=round(impervious, 1),
            nearest_drain_m=round(float(row["nearest_drain_m"]), 1),
            underpass_trap=bool(row["underpass_trap"]),
            arterial_road_m=round(float(row["arterial_road_m"]), 1),
            park_name=str(row["park_name"]),
            park_area_sqm=float(row["park_area_sqm"]),
            nearest_park_m=round(float(row["nearest_park_m"]), 1),
            wsi_delta=wsi_delta,
            ips_delta=ips_delta,
        )


    def _read_geojson_file(self, slug: str, suffix: str) -> GeoJSONFeatureCollection:
        slug = _validate_slug(slug)
        path = self.data_dir / f"{slug}_{suffix}.geojson"
        if not path.exists():
            return GeoJSONFeatureCollection(features=[])
        raw = json.loads(path.read_text(encoding="utf-8"))
        return GeoJSONFeatureCollection(features=raw.get("features", []))

    def get_drains_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        return self._read_geojson_file(slug, "drains")

    def get_parks_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        return self._read_geojson_file(slug, "parks")

    def get_underpasses_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        return self._read_geojson_file(slug, "underpasses")

    def get_micro_drains_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        return self._read_geojson_file(slug, "micro_drains")

    def get_flow_paths(self, slug: str) -> FlowPathsResponse:
        slug = _validate_slug(slug)
        fp_path = self.data_dir / f"{slug}_flow_paths.geojson"
        road_path = self.data_dir / f"{slug}_road_flow.geojson"
        flow_signature = _file_signature([
            fp_path,
            road_path,
            self.data_dir / f"{slug}_waterlogging_zones.geojson",
            self.data_dir / f"{slug}_drains.geojson",
            self.data_dir / f"{slug}_parks.geojson",
            self.data_dir / f"{slug}_underpasses.geojson",
        ])
        cached_flow = self._flow_paths_cache.get(slug)
        if cached_flow and cached_flow[0] == flow_signature:
            return cached_flow[1]
        paths: list[FlowPathItem] = []

        # 0. Load real DEM-oriented OSM road surface water flow if extracted
        if road_path.exists():
            raw_r = json.loads(road_path.read_text(encoding="utf-8"))
            for idx, f in enumerate(raw_r.get("features", []), start=1):
                coords = f.get("geometry", {}).get("coordinates", [])
                props = f.get("properties", {}) or {}
                if len(coords) < 2:
                    continue
                ts = props.get("timestamps")
                if not ts or len(ts) != len(coords):
                    n = len(coords)
                    ts = [round(100.0 * i / (n - 1), 2) for i in range(n)]
                paths.append(
                    FlowPathItem(
                        id=str(props.get("id") or f"RD-{idx:03d}"),
                        kind="road",
                        intensity=float(
                            min(1.0, max(0.3, props.get("intensity", 0.85)))
                        ),
                        path=[
                            [round(float(c[0]), 6), round(float(c[1]), 6)]
                            for c in coords
                        ],
                        timestamps=[float(t) for t in ts],
                    )
                )

        # 1. Load real DEM-traced D8 streamlines if extracted
        if fp_path.exists():
            raw = json.loads(fp_path.read_text(encoding="utf-8"))
            for idx, f in enumerate(raw.get("features", []), start=1):
                coords = f.get("geometry", {}).get("coordinates", [])
                props = f.get("properties", {}) or {}
                if len(coords) < 2:
                    continue
                ts = props.get("timestamps")
                if not ts or len(ts) != len(coords):
                    n = len(coords)
                    ts = [round(100.0 * i / (n - 1), 2) for i in range(n)]
                paths.append(
                    FlowPathItem(
                        id=str(props.get("id") or f"FP-{idx:03d}"),
                        kind="drain" if props.get("kind") == "drain" else "overland",
                        intensity=float(
                            min(1.0, max(0.2, props.get("intensity", 0.7)))
                        ),
                        path=[
                            [round(float(c[0]), 6), round(float(c[1]), 6)]
                            for c in coords
                        ],
                        timestamps=[float(t) for t in ts],
                    )
                )
            if paths:
                resp = FlowPathsResponse(
                    catchment_slug=slug, source="dem_d8", paths=paths
                )
                self._flow_paths_cache[slug] = (flow_signature, resp)
                return resp

        # 2. Instant fallback: synthesize downhill flow paths from zone perimeters -> centroids -> nearest drains + drain channels
        feats = self._load_zones(slug)
        for idx, f in enumerate(feats[:220], start=1):
            p = f.get("properties", {})
            c = p.get("_centroid")
            bb = p.get("_bbox")
            if not c or not bb:
                continue
            cx, cy = float(c[0]), float(c[1])
            dx = max(0.0012, (bb[2] - bb[0]) * 0.75)
            dy = max(0.0012, (bb[3] - bb[1]) * 0.75)
            # Two converging uphill tributaries flowing into the pooling pocket
            for branch, (ox, oy) in enumerate(
                ((-dx, dy), (dx * 0.8, dy * 0.9)), start=1
            ):
                start = [round(cx + ox, 6), round(cy + oy, 6)]
                mid = [round(cx + ox * 0.45, 6), round(cy + oy * 0.52, 6)]
                pts = [start, mid, [round(cx, 6), round(cy, 6)]]
                drain_pt = p.get("_nearest_drain_coord")
                if drain_pt and branch == 1:
                    pts.append(
                        [
                            round((cx + drain_pt[0]) / 2.0, 6),
                            round((cy + drain_pt[1]) / 2.0, 6),
                        ]
                    )
                    pts.append(
                        [round(float(drain_pt[0]), 6), round(float(drain_pt[1]), 6)]
                    )
                offset = float((idx * 13 + branch * 29) % 40)
                n = len(pts)
                ts = [round(offset + (60.0 * i / (n - 1)), 2) for i in range(n)]
                paths.append(
                    FlowPathItem(
                        id=f"OV-{idx:03d}-{branch}",
                        kind="overland",
                        intensity=round(
                            float(min(1.0, max(0.35, float(p.get("twi_n", 0.6))))), 3
                        ),
                        path=pts,
                        timestamps=ts,
                    )
                )

        # Also animate water flowing along mapped OSM trunk drains
        drains_fc = self.get_drains_geojson(slug)
        for didx, df in enumerate(drains_fc.features[:140], start=1):
            geom = df.get("geometry", {})
            gtype = geom.get("type")
            lines = (
                [geom.get("coordinates", [])]
                if gtype == "LineString"
                else (geom.get("coordinates", []) if gtype == "MultiLineString" else [])
            )
            for lidx, line in enumerate(lines):
                if len(line) < 2:
                    continue
                step = max(1, len(line) // 24)
                sampled = line[::step]
                if sampled[-1] != line[-1]:
                    sampled.append(line[-1])
                n = len(sampled)
                offset = float((didx * 17 + lidx * 11) % 35)
                ts = [round(offset + (65.0 * i / (n - 1)), 2) for i in range(n)]
                paths.append(
                    FlowPathItem(
                        id=f"DR-{didx:03d}-{lidx}",
                        kind="drain",
                        intensity=0.95,
                        path=[
                            [round(float(pt[0]), 6), round(float(pt[1]), 6)]
                            for pt in sampled
                        ],
                        timestamps=ts,
                    )
                )

        resp = FlowPathsResponse(
            catchment_slug=slug, source="topology_synthesized", paths=paths
        )
        self._flow_paths_cache[slug] = (flow_signature, resp)
        return resp

    def get_terrain_patch(
        self, slug: str, zone_id: str, grid_size: int = 48
    ) -> TerrainPatchResponse:
        slug = _validate_slug(slug)
        cfg_patch = self._load_config(slug)
        hcfg = self._hydro_cfg(slug)
        default_rain = float(hcfg.get("default_rainfall_mm_hr", cfg_patch.get("default_rainfall_mm_hr", 60.0)))
        sim = self.simulate_zones(
            slug,
            SimulationRequest(
                rainfall_mm_hr=default_rain,
                projection_years=0,
                include_below_cutoff_zones=True,
            ),
        )
        target = next(
            (
                f["properties"]
                for f in sim.zones_geojson.features
                if f["properties"]["zone_id"] == zone_id
            ),
            None,
        )
        if target is None:
            raise KeyError(f"Zone '{zone_id}' not found in catchment '{slug}'.")

        n = int(min(64, max(24, grid_size)))
        center_lng = float(target["centroid_lng"])
        center_lat = float(target["centroid_lat"])
        cell_size_m = round(960.0 / n, 1)
        half_lat = 480.0 / 111132.0
        half_lng = 480.0 / (111320.0 * math.cos(math.radians(center_lat)))
        min_lng, max_lng = center_lng - half_lng, center_lng + half_lng
        min_lat, max_lat = center_lat - half_lat, center_lat + half_lat

        def to_rc(lng: float, lat: float) -> tuple[int, int] | None:
            if not (min_lng <= lng <= max_lng and min_lat <= lat <= max_lat):
                return None
            c = round((lng - min_lng) / (max_lng - min_lng) * (n - 1))
            r = round((max_lat - lat) / (max_lat - min_lat) * (n - 1))
            return (max(0, min(n - 1, r)), max(0, min(n - 1, c)))

        sink_m = max(0.35, float(target.get("sink_max_m", 0.7)))
        imp_pct = float(target.get("impervious_pct", 75.0))
        underpass = bool(target.get("underpass_trap", False))
        drain_coord = target.get("nearest_drain_coord")

        elev_grid: np.ndarray | None = None
        imp_grid: np.ndarray | None = None
        dem_source = ""
        impervious_source = "Zone-derived imperviousness fallback"
        raw_dir = self.data_dir.parent / "raw"
        cfg = self._load_config(slug)
        hcfg = self._hydro_cfg(slug)

        # 1a. Prefer local Copernicus/FABDEM 30m GeoTIFF + ESA WorldCover 10m GeoTIFF if present.
        try:
            import rasterio
            from rasterio.enums import Resampling
        except ImportError:
            rasterio = None

        if rasterio is not None:
            dem_candidates = [
                raw_dir
                / cfg.get("rasters", {}).get(
                    "dem_filename", f"copernicus_{slug}.tif"
                ),
                raw_dir
                / cfg.get("rasters", {}).get(
                    "dem_fallback_filename", f"fabdem_{slug}.tif"
                ),
            ]
            dem_path = next((p for p in dem_candidates if p.exists()), None)
            if dem_path is not None:
                try:
                    with rasterio.open(dem_path) as src:
                        win = _raster_window_for_wgs84(
                            src, (min_lng, min_lat, max_lng, max_lat)
                        )
                        arr = src.read(
                            1,
                            window=win,
                            out_shape=(n, n),
                            resampling=Resampling.bilinear,
                        ).astype(np.float64)
                        if np.isfinite(arr).all() and (arr.max() - arr.min()) > 0.05:
                            elev_grid = arr
                            dem_name = dem_path.name.lower()
                            if "fabdem" in dem_name:
                                dem_label = "FABDEM v1-2"
                            elif "copernicus" in dem_name:
                                dem_label = "Copernicus GLO-30"
                            else:
                                dem_label = "Local DEM raster"
                            dem_source = f"{dem_label} ({dem_path.name})"
                except Exception as exc:  # noqa: BLE001 - corrupt/unreadable DEMs use the next DEM source.
                    # Preserve the WorldCover attempt even if the DEM cannot be read.
                    logger.warning(
                        "Terrain DEM raster %s could not be read (%s); trying fallback sources.",
                        dem_path.name,
                        type(exc).__name__,
                    )

            wc_candidates = [
                raw_dir
                / cfg.get("rasters", {}).get(
                    "worldcover_filename", f"worldcover_{slug}.tif"
                ),
                raw_dir / f"esa_worldcover_{slug}.tif",
            ]
            wc_path = next((p for p in wc_candidates if p.exists()), None)
            if wc_path is not None:
                try:
                    with rasterio.open(wc_path) as src:
                        win = _raster_window_for_wgs84(
                            src, (min_lng, min_lat, max_lng, max_lat)
                        )
                        wc = src.read(
                            1,
                            window=win,
                            out_shape=(n, n),
                            resampling=Resampling.nearest,
                        )
                        mapped = np.full((n, n), 0.16, dtype=np.float64)
                        mapped[wc == 50] = 0.92
                        mapped[wc == 60] = 0.55
                        mapped[wc == 80] = 0.95
                        imp_grid = mapped
                        impervious_source = f"ESA WorldCover ({wc_path.name})"
                except Exception as exc:  # noqa: BLE001 - unreadable land cover uses zone-derived values.
                    logger.warning(
                        "WorldCover raster %s could not be read (%s); using zone-derived imperviousness.",
                        wc_path.name,
                        type(exc).__name__,
                    )

        # 1b. Fetch & decode REAL AWS Terrarium 30m DEM tiles (Zoom 14, true meters) if no local GeoTIFF
        if elev_grid is None:
            terr = _sample_aws_terrarium_dem(
                min_lng, min_lat, max_lng, max_lat, n, z=14
            )
            if terr is not None:
                elev_grid = terr
                dem_source = "AWS Terrarium 30m DEM (Live)"

        # 2. Fail loudly if no real DEM source is available (zero synthetic terrain fabrication)
        if elev_grid is None:
            raise FileNotFoundError(
                f"No real DEM source available for '{slug}' (local GeoTIFF missing and live 30m DEM unreachable). "
                "Synthetic terrain fallback is disabled."
            )

        # 3. Spatial imperviousness from real zones + rasterized OSM parks (no synthetic sin*cos noise)
        if imp_grid is None:
            base_imp = min(0.95, max(0.15, imp_pct / 100.0))
            imp_grid = np.full((n, n), base_imp, dtype=np.float64)
            for zf in self._load_zones(slug):
                zp = zf.get("properties") or {}
                zc = zp.get("_centroid")
                if not zc:
                    continue
                rc = to_rc(float(zc[0]), float(zc[1]))
                if rc is None:
                    continue
                z_imp = min(
                    0.96, max(0.15, float(zp.get("impervious_pct", imp_pct)) / 100.0)
                )
                r0, c0 = rc
                rad = max(
                    2,
                    round(
                            math.sqrt(
                                max(0.5, float(zp.get("area_ha", 1.0)))
                                * 10000.0
                                / math.pi
                            )
                            / cell_size_m
                        ),
                )
                imp_grid[
                    max(0, r0 - rad) : min(n, r0 + rad + 1),
                    max(0, c0 - rad) : min(n, c0 + rad + 1),
                ] = (
                    0.5
                    * imp_grid[
                        max(0, r0 - rad) : min(n, r0 + rad + 1),
                        max(0, c0 - rad) : min(n, c0 + rad + 1),
                    ]
                    + 0.5 * z_imp
                )

        parks_in_patch = 0
        for pf in self.get_parks_geojson(slug).features:
            geom = pf.get("geometry") or {}
            bb, _ = _geom_bbox_and_centroid(geom)
            if bb[2] < min_lng or bb[0] > max_lng or bb[3] < min_lat or bb[1] > max_lat:
                continue
            parks_in_patch += 1
            c_lo = max(
                0, math.floor((bb[0] - min_lng) / (max_lng - min_lng) * (n - 1))
            )
            c_hi = min(
                n - 1, math.ceil((bb[2] - min_lng) / (max_lng - min_lng) * (n - 1))
            )
            r_lo = max(
                0, math.floor((max_lat - bb[3]) / (max_lat - min_lat) * (n - 1))
            )
            r_hi = min(
                n - 1, math.ceil((max_lat - bb[1]) / (max_lat - min_lat) * (n - 1))
            )
            for rr in range(r_lo, r_hi + 1):
                lat_r = max_lat - (rr / (n - 1)) * (max_lat - min_lat)
                for cc in range(c_lo, c_hi + 1):
                    lng_c = min_lng + (cc / (n - 1)) * (max_lng - min_lng)
                    if _point_in_geom(lng_c, lat_r, geom):
                        imp_grid[rr, cc] = 0.12

        # 4. Rasterize REAL OSM trunk drain polylines intersecting this patch
        drain_set: set[int] = set()
        for df in self.get_drains_geojson(slug).features:
            geom = df.get("geometry") or {}
            gtype = geom.get("type")
            lines = (
                [geom.get("coordinates", [])]
                if gtype == "LineString"
                else (geom.get("coordinates", []) if gtype == "MultiLineString" else [])
            )
            for line in lines:
                for i in range(len(line) - 1):
                    x0, y0 = float(line[i][0]), float(line[i][1])
                    x1, y1 = float(line[i + 1][0]), float(line[i + 1][1])
                    if (
                        max(x0, x1) < min_lng
                        or min(x0, x1) > max_lng
                        or max(y0, y1) < min_lat
                        or min(y0, y1) > max_lat
                    ):
                        continue
                    steps = max(
                        2,
                        math.ceil(
                                max(
                                    abs(x1 - x0) / (max_lng - min_lng),
                                    abs(y1 - y0) / (max_lat - min_lat),
                                )
                                * n
                                * 1.5
                            ),
                    )
                    for s in range(steps + 1):
                        t = s / steps
                        rc = to_rc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
                        if rc is not None:
                            rr, cc = rc
                            drain_set.add(rr * n + cc)
                            elev_grid[rr, cc] -= 0.35

        if not drain_set:
            if drain_coord:
                dlng, dlat = (
                    float(drain_coord[0]) - center_lng,
                    float(drain_coord[1]) - center_lat,
                )
                norm = math.hypot(dlng, dlat) or 1.0
                dc = max(
                    2,
                    min(n - 3, round((n - 1) / 2.0 + (dlng / norm) * (n * 0.42))),
                )
                dr = max(
                    2,
                    min(n - 3, round((n - 1) / 2.0 - (dlat / norm) * (n * 0.42))),
                )
            else:
                dc, dr = n - 4, n - 4
            for rr in range(dr - 1, dr + 2):
                for cc in range(dc - 1, dc + 2):
                    drain_set.add(rr * n + cc)
                    elev_grid[rr, cc] -= 0.35

        # 5. Rasterize REAL OSM underpasses inside this patch
        up_set: set[int] = set()
        for uf in self.get_underpasses_geojson(slug).features:
            _, uc = _geom_bbox_and_centroid(uf.get("geometry") or {})
            rc = to_rc(float(uc[0]), float(uc[1]))
            if rc is not None:
                r0, c0 = rc
                for dr in range(-1, 2):
                    for dc in range(-1, 2):
                        rr, cc = r0 + dr, c0 + dc
                        if 0 <= rr < n and 0 <= cc < n:
                            up_set.add(rr * n + cc)
                            elev_grid[rr, cc] -= 0.95 if (dr == 0 and dc == 0) else 0.55
        if underpass and not up_set:
            c0 = n // 2
            for rr in range(c0 - 1, c0 + 2):
                for cc in range(c0 - 1, c0 + 2):
                    up_set.add(rr * n + cc)
                    elev_grid[rr, cc] -= 0.85

        min_e = float(np.min(elev_grid))
        max_e = float(np.max(elev_grid))
        source_tag = (
            f"{dem_source} + {impervious_source} + OSM Drains ({len(drain_set)} cells)"
            + (f" + {parks_in_patch} Parks" if parks_in_patch else "")
        )

        # Physics parity arrays for the WebGL sandbox: per-cell K_sat and Manning n
        # derived from the exact grids the backend 2D solver consumes.
        soil = self._soil_summary(slug)
        sb_cfg = self._sandbox_cfg(slug)
        n_pervious = float(sb_cfg.get("manning_n_pervious", 0.075))
        n_impervious = float(sb_cfg.get("manning_n_impervious", 0.025))
        ksat_grid = np.full((n, n), soil["ksat_mm_hr"], dtype=np.float64)
        manning_grid = np.clip(
            n_pervious - (n_pervious - n_impervious) * imp_grid, 0.012, 0.35
        )

        return TerrainPatchResponse(
            catchment_slug=slug,
            zone_id=zone_id,
            grid_size=n,
            cell_size_m=cell_size_m,
            center_lat=center_lat,
            center_lng=center_lng,
            min_elev_m=round(min_e, 2),
            max_elev_m=round(max_e, 2),
            elevations=[round(float(v), 3) for v in elev_grid.ravel()],
            impervious_mask=[round(float(v), 3) for v in imp_grid.ravel()],
            drain_cells=sorted(drain_set),
            underpass_cells=sorted(up_set),
            sink_max_m=round(sink_m, 2),
            impervious_pct=round(imp_pct, 1),
            est_ponding_cm=int(target.get("est_ponding_cm", 25)),
            nearest_drain_name=str(
                target.get("nearest_drain_name", "Mapped Trunk Drain (OSM)")
            ),
            dem_source=source_tag,
            soil_source=soil["soil_source"],
            soil_group=soil["soil_group"],
            ksat_mm_hr=[round(float(v), 3) for v in ksat_grid.ravel()],
            manning_n=[round(float(v), 4) for v in manning_grid.ravel()],
            drain_capacity_mm_hr=float(sb_cfg.get("drain_capacity_mm_hr", 45.0)),
            bioswale_depth_m=float(sb_cfg.get("bioswale_depth_m", 0.45)),
            bioswale_ksat_mm_hr=float(sb_cfg.get("k_bioswale_mm_hr", 150.0)),
            pump_rate_lps=float(sb_cfg.get("pump_rate_lps", 450.0)),
            storm_duration_sec=float(sb_cfg.get("storm_duration_sec", 3600.0)),
        )


    def simulate_zone_2d(
        self, slug: str, zone_id: str, req: Simulate2DRequest
    ) -> Simulate2DResponse:
        slug = _validate_slug(slug)
        cfg = self._load_config(slug)
        patch = self.get_terrain_patch(slug, zone_id, grid_size=req.grid_size)
        n = patch.grid_size
        total_cells = n * n

        elev = np.asarray(patch.elevations, dtype=np.float64).reshape((n, n))
        imp = np.asarray(patch.impervious_mask, dtype=np.float64).reshape((n, n))

        # Real clipped HYSOGs250m soil priors flow through the terrain patch so the
        # backend solver and the WebGL sandbox consume identical physics arrays.
        soil_source = patch.soil_source or "Catchment config K_sat prior"
        ksat = np.asarray(patch.ksat_mm_hr, dtype=np.float64).reshape((n, n))
        manning = np.asarray(patch.manning_n, dtype=np.float64).reshape((n, n))
        if ksat.size != total_cells:
            soil = self._soil_summary(slug)
            ksat = np.full((n, n), soil["ksat_mm_hr"], dtype=np.float64)
            soil_source = soil["soil_source"]

        drain_mask = np.zeros(total_cells, dtype=bool)
        for idx in patch.drain_cells:
            if 0 <= idx < total_cells:
                drain_mask[idx] = True

        bioswale_mask = np.zeros(total_cells, dtype=bool)
        for idx in req.bioswale_cells:
            if 0 <= idx < total_cells:
                bioswale_mask[idx] = True

        pump_mask = np.zeros(total_cells, dtype=bool)
        for idx in req.pump_cells:
            if 0 <= idx < total_cells:
                pump_mask[idx] = True

        h2d_cfg = Hydro2DConfig.from_catchment_config(
            cfg,
            cell_size_m=patch.cell_size_m,
            duration_sec=req.duration_sec,
            rainfall_mm_hr=req.rainfall_mm_hr,
            hyetograph_mm_hr=req.hyetograph_mm_hr,
            antecedent_moisture=req.antecedent_moisture,
            drain_clog_pct=req.drain_clog_pct,
            pump_rate_lps=req.pump_rate_lps,
            boundary_mode=req.boundary_mode,
            snapshot_interval_sec=req.snapshot_interval_sec,
        )
        res = run_hydro_2d(
            elevation_m=elev,
            impervious_frac=imp,
            ksat_mm_hr=ksat,
            manning_n=manning,
            drain_mask=drain_mask.reshape((n, n)),
            bioswale_mask=bioswale_mask.reshape((n, n)),
            pump_mask=pump_mask.reshape((n, n)),
            config=h2d_cfg,
        )

        return Simulate2DResponse(
            catchment_slug=slug,
            zone_id=zone_id,
            grid_size=n,
            cell_size_m=patch.cell_size_m,
            dem_source=patch.dem_source,
            soil_source=soil_source,
            peak_depth_cm=res.peak_depth_cm,
            mean_depth_cm=res.mean_depth_cm,
            rainfall_input_kl=res.rainfall_input_kl,
            infiltrated_kl=res.infiltrated_kl,
            drained_kl=res.drained_kl,
            pumped_kl=res.pumped_kl,
            outflow_kl=res.outflow_kl,
            ponded_kl=res.ponded_kl,
            mass_balance_error_pct=res.mass_balance_error_pct,
            steps_executed=res.steps_executed,
            final_depth_cm=[round(float(v) * 100.0, 2) for v in res.final_depth_m.ravel()],
            max_depth_cm=[round(float(v) * 100.0, 2) for v in res.max_depth_m.ravel()],
            snapshots=[Hydro2DSnapshot(**s) for s in res.snapshots],
        )

    def _authority_lookup(self, slug: str, lng: float, lat: float) -> InspectedAuthority | None:
        """Deterministic jurisdiction lookup: verified registry polygons first, then OSM-class inference."""
        path = self.data_dir / f"{slug}_authority.geojson"
        if path.is_file():
            sig = _file_signature([path])
            cached = self._authority_cache.get(slug)
            if not cached or cached[0] != sig:
                indexed: list[tuple[tuple[float, float, float, float], dict, dict]] = []
                try:
                    raw = json.loads(path.read_text(encoding="utf-8"))
                except (OSError, json.JSONDecodeError):
                    raw = None
                if raw:
                    for feature in raw.get("features", []):
                        geom = (feature or {}).get("geometry") or {}
                        props = (feature or {}).get("properties") or {}
                        bb, _ = _geom_bbox_and_centroid(geom)
                        indexed.append(((bb[0], bb[1], bb[2], bb[3]), geom, props))
                self._authority_cache[slug] = (sig, indexed)
                cached = (sig, indexed)
            for (minx, miny, maxx, maxy), geom, props in cached[1]:
                if minx <= lng <= maxx and miny <= lat <= maxy and _point_in_geom(lng, lat, geom):
                    return InspectedAuthority(
                        name=str(props.get("authority") or "Maintenance jurisdiction (registry)"),
                        badge="Verified Registry",
                        basis=str(
                            props.get("basis")
                            or "Matched inside a build_authority_layers.py jurisdiction polygon."
                        ),
                    )
        cfg = self._load_config(slug)
        authority_name = str(
            (cfg.get("authority") or {}).get("fallback_name")
            or "PWD Delhi — Arterial Road"
        )
        return InspectedAuthority(
            name=authority_name,
            badge="Inferred from OSM Class",
            basis=(
                "No verified jurisdiction polygon contains this point; ownership is inferred from "
                "nearby OSM highway/drain classes and municipal naming only."
            ),
        )

    def is_point_in_sar_mask(self, slug: str, lng: float, lat: float) -> tuple[bool, bool]:
        """Return (sar_mask_available, overlap_detected) using polygon containment or 400m point fallback."""
        try:
            sar_features = self.get_sar_flood_mask_geojson(slug).features
        except (FileNotFoundError, ValueError):
            return False, False
        if not sar_features:
            return False, False
        for feat in sar_features:
            geom = (feat or {}).get("geometry") or {}
            gtype = geom.get("type")
            if gtype in {"Polygon", "MultiPolygon"}:
                if _point_in_geom(lng, lat, geom):
                    return True, True
            elif gtype == "Point":
                coords = geom.get("coordinates")
                if (
                    isinstance(coords, (list, tuple))
                    and len(coords) >= 2
                    and isinstance(coords[0], (int, float))
                    and isinstance(coords[1], (int, float))
                    and _haversine_m([lng, lat], [float(coords[0]), float(coords[1])]) <= 400.0
                ):
                    return True, True
        return True, False

    def get_sar_flood_mask_geojson(self, slug: str) -> GeoJSONFeatureCollection:
        slug = _validate_slug(slug)
        return GeoJSONFeatureCollection(type="FeatureCollection", features=self._sar_mask_features(slug))

    def get_sar_manifest(self, slug: str) -> SarManifestResponse:
        slug = _validate_slug(slug)
        mask_ready = bool(self._sar_mask_features(slug))
        path = self.data_dir / f"{slug}_opera_sar_manifest.json"
        if not path.is_file():
            return SarManifestResponse(
                slug=slug,
                temporal_window=[],
                granule_count=0,
                polygon_mask_ready=mask_ready,
                granules=[],
            )
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return SarManifestResponse(
                slug=slug,
                temporal_window=[],
                granule_count=0,
                polygon_mask_ready=mask_ready,
                granules=[],
            )
        granules = [
            SarGranuleItem(
                collection=str(g.get("collection") or ""),
                granule_id=str(g.get("granule_id") or ""),
                time_start=str(g.get("time_start") or ""),
                time_end=str(g.get("time_end") or ""),
            )
            for g in raw.get("granules", [])
            if isinstance(g, dict)
        ]
        return SarManifestResponse(
            slug=slug,
            temporal_window=[str(t) for t in raw.get("temporal_window", [])],
            granule_count=len(granules),
            polygon_mask_ready=mask_ready,
            granules=granules,
        )

    def get_hyetographs(self, slug: str) -> CatchmentHyetographsResponse:
        slug = _validate_slug(slug)
        path = self.data_dir / f"{slug}_rainfall_hyetographs.json"
        if not path.is_file():
            return CatchmentHyetographsResponse(slug=slug, events=[])
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return CatchmentHyetographsResponse(slug=slug, events=[])
        events = [HyetographEvent(**ev) for ev in raw.get("events", []) if isinstance(ev, dict)]
        return CatchmentHyetographsResponse(slug=slug, events=events)

    def _sar_mask_features(self, slug: str) -> list[dict]:
        path = self.data_dir / f"{slug}_sar_flood_mask.geojson"
        if not path.is_file():
            return []
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return []
        return list(raw.get("features", []))

    def _sample_dem_point(self, slug: str, lng: float, lat: float) -> tuple[float | None, float | None]:
        """Sample elevation and local slope (%) at a WGS84 point from local DEM or AWS Terrarium fallback."""
        window_vals: np.ndarray | None = None
        try:
            import rasterio
            from rasterio.warp import transform
        except ImportError:
            rasterio = None

        if rasterio is not None:
            raw_dir = self.data_dir.parent / "raw"
            rasters = self._load_config(slug).get("rasters") or {}
            candidates = [
                raw_dir / rasters.get("dem_filename", f"copernicus_{slug}.tif"),
                raw_dir / rasters.get("dem_fallback_filename", f"fabdem_{slug}.tif"),
            ]
            dem_path = next((p for p in candidates if p.exists() and p.stat().st_size > 0), None)
            if dem_path is not None:
                try:
                    with rasterio.open(dem_path) as src:
                        xs, ys = transform("EPSG:4326", src.crs, [lng], [lat])
                        row, col = src.index(xs[0], ys[0])
                        window_vals = src.read(
                            1,
                            window=rasterio.windows.Window(col - 1, row - 1, 3, 3),
                        ).astype(np.float64)
                except Exception:  # noqa: BLE001 - unreadable DEM windows fall back to Terrarium.
                    window_vals = None

        if window_vals is None or window_vals.size != 9:
            d_lat = 30.0 / 111132.0
            d_lng = 30.0 / (111320.0 * max(0.2, math.cos(math.radians(lat))))
            window_vals = _sample_aws_terrarium_dem(
                lng - d_lng,
                lat - d_lat,
                lng + d_lng,
                lat + d_lat,
                3,
                z=14,
                min_relief=0.0,
                timeout=2.5,
                use_miss_cache=True,
            )

        if window_vals is None or window_vals.size != 9:
            return None, None
        center = float(window_vals[1, 1])
        if not np.isfinite(center):
            return None, None
        dz = max(
            abs(float(window_vals[0, 1]) - center),
            abs(float(window_vals[2, 1]) - center),
            abs(float(window_vals[1, 0]) - center),
            abs(float(window_vals[1, 2]) - center),
        )
        res_m = 30.0
        slope_pct = round(100.0 * dz / res_m, 2)
        return round(center, 2), slope_pct

    def _cell_centers_safe(self, slug: str) -> dict[str, list[float]]:
        """Best-effort H3 cell centers for viewport filtering; empty when unavailable."""
        try:
            return self._load_cell_centers(slug)
        except Exception:  # noqa: BLE001 - missing cell geometry must not break simulations.
            return {}

    def _nearest_hex_context(self, slug: str, lng: float, lat: float) -> tuple[str | None, float | None]:
        parquet = self.data_dir / f"{slug}_h3_scores.parquet"
        if not parquet.is_file():
            return None, None
        try:
            base = self._load_catchment(slug)
            self._load_cell_centers(slug)
        except Exception:  # noqa: BLE001 - hex context is optional for the inspector.
            return None, None
        arr_entry = self._cell_center_arrays_cache.get(slug)
        if not arr_entry or len(arr_entry[1]) == 0:
            return None, None
        ids, coords = arr_entry[1], arr_entry[2]
        cos_lat = math.cos(math.radians(lat))
        dx = (coords[:, 0] - lng) * cos_lat
        dy = coords[:, 1] - lat
        best_idx = int(np.argmin(dx * dx + dy * dy))
        best_id = ids[best_idx]
        row = base.loc[base["h3_id"] == best_id]
        impervious = float(row["impervious_pct"].iloc[0]) if not row.empty else None
        return best_id, impervious

    def inspect_location(
        self,
        slug: str,
        lat: float,
        lng: float,
        rainfall_mm_hr: float = 60.0,
        projection_years: int = 0,
        nbs_impervious_reduction_pct: float = 0.0,
        park_detention_enabled: bool = False,
        workspace_id: str = "default",
    ) -> LocationInspectionResponse:
        """Unified click-anywhere location inspection: zone match, history, projections, authority, solutions."""
        slug = _validate_slug(slug)
        inside = self._is_inside_catchment(slug, lng, lat)
        boundary_note = (
            "Point lies inside the configured screening boundary."
            if inside
            else "Point lies outside the configured screening boundary; predictive fields are omitted."
        )
        if not inside:
            return LocationInspectionResponse(
                catchment_slug=slug,
                lat=lat,
                lng=lng,
                in_catchment=False,
                boundary_note=boundary_note,
                assessment_note="Outside the active pilot boundary; no within-catchment screening estimate is provided.",
                responsible_authority=self._authority_lookup(slug, lng, lat),
            )

        soil = self._soil_summary(slug)
        sar_features = self._sar_mask_features(slug)
        sar_available = bool(sar_features)

        def sar_hit(point_lng: float, point_lat: float) -> bool:
            return any(
                _point_in_geom(point_lng, point_lat, (f or {}).get("geometry") or {})
                for f in sar_features
            )

        sim_req = SimulationRequest(
            rainfall_mm_hr=rainfall_mm_hr,
            projection_years=projection_years,
            nbs_impervious_reduction_pct=nbs_impervious_reduction_pct,
            park_detention_enabled=park_detention_enabled,
            include_below_cutoff_zones=True,
        )
        screen = self.screen_sites(
            slug,
            ScreenRequest(
                sites=[{"name": "Inspected point", "lat": lat, "lng": lng}],
                rainfall_mm_hr=rainfall_mm_hr,
                projection_years=projection_years,
                nbs_impervious_reduction_pct=nbs_impervious_reduction_pct,
                park_detention_enabled=park_detention_enabled,
            ),
            workspace_id=workspace_id,
        )
        site = screen.sites[0]

        zone_props: dict | None = None
        if site.matched_zone_id:
            sim = self.simulate_zones(slug, sim_req, workspace_id=workspace_id)
            zone_props = next(
                (
                    (f.get("properties") or {})
                    for f in sim.zones_geojson.features
                    if str((f.get("properties") or {}).get("zone_id")) == site.matched_zone_id
                ),
                None,
            )

        h3_id, hex_impervious = self._nearest_hex_context(slug, lng, lat)
        elevation_m, slope_pct = self._sample_dem_point(slug, lng, lat)
        impervious_pct = (
            float(zone_props["impervious_pct"]) if zone_props else hex_impervious
        )

        projections: list[InspectedProjection] = []
        if zone_props is not None and site.matched_zone_id:
            raw_zone = next(
                (
                    f
                    for f in self._load_zones(slug)
                    if str((f.get("properties") or {}).get("zone_id")) == site.matched_zone_id
                ),
                None,
            )
            if raw_zone is not None:
                zp = raw_zone.get("properties") or {}
                w = self._wsi_weights(slug)
                thresholds = self._tier_thresholds(slug)
                hcfg = self._hydro_cfg(slug)
                scenarios = self._get_scenarios(slug)
                park_mult = float(hcfg.get("park_detention_multiplier", 0.72))
                park_radius = float(hcfg.get("park_search_radius_m", 350.0))
                park_min_sqm = float(hcfg.get("park_min_area_sqm", 2500.0))
                pond_rain_c = float(hcfg.get("ponding_rain_coeff", 0.42))
                pond_up_bonus = float(hcfg.get("ponding_underpass_bonus_cm", 18.0))
                pond_min = float(hcfg.get("ponding_min_cm", 8.0))
                pond_max = float(hcfg.get("ponding_max_cm", 115.0))
                base_ponding = int(zone_props.get("est_ponding_cm") or site.est_ponding_cm or 0)
                twi_n = float(zp.get("twi_n", 0.5))
                trap_n = float(zp.get("trap_n", 0.3))
                drain_def_n = float(zp.get("drain_def_n", 0.5))
                band_offset = BAND_OFFSETS.get(str(zp.get("contour_band", "Moderate")), 0.0)
                orig_imp = float(zp.get("impervious_pct", 50.0))
                park_area_sqm = float(zp.get("park_area_sqm", 0.0))
                nearest_park_m = round(float(zp.get("nearest_park_m", 999.0)), 1)
                underpass_trap = bool(zp.get("underpass_trap", False))
                for years in (2, 5, 10):
                    proj = scenarios[str(years)]
                    effective_mm = rainfall_mm_hr * float(proj["rain_mult"])
                    storm_scalar = _rainfall_to_scalar(effective_mm)
                    sim_imp = max(
                        0.0,
                        min(99.0, orig_imp + float(proj["imp_creep"])) - nbs_impervious_reduction_pct,
                    )
                    runoff_n = min(1.0, max(0.0, sim_imp / 100.0))
                    drain_def_eff = min(1.0, drain_def_n * float(proj["drain_decay"]))
                    if (
                        park_detention_enabled
                        and nearest_park_m <= park_radius
                        and park_area_sqm >= park_min_sqm
                    ):
                        drain_def_eff = drain_def_eff * park_mult
                    static_wsi = (
                        w["twi"] * twi_n
                        + w["trap"] * trap_n
                        + w["runoff"] * runoff_n
                        + w["drain_deficit"] * drain_def_eff
                        + band_offset
                    )
                    sim_wsi = round(min(1.0, max(0.0, static_wsi + w["storm"] * storm_scalar)), 3)
                    proj_tier = _risk_tier(sim_wsi, thresholds)
                    proj_ponding = round(
                        min(
                            pond_max,
                            max(
                                pond_min,
                                (effective_mm * pond_rain_c * sim_wsi)
                                + (pond_up_bonus if underpass_trap else 0.0),
                            ),
                        )
                    )
                    projections.append(
                        InspectedProjection(
                            projection_years=years,
                            risk_tier=proj_tier,
                            est_ponding_cm=proj_ponding,
                            high_risk_area_change_pct=(
                                round(100.0 * (proj_ponding - base_ponding) / base_ponding, 1)
                                if base_ponding > 0 and proj_ponding != base_ponding
                                else None
                            ),
                        )
                    )

        radius_m = 1500.0
        incident_features = self.get_incidents_geojson(slug, workspace_id=workspace_id).features
        nearby: list[InspectedIncidentRecord] = []
        for feature in incident_features:
            coords = (feature.get("geometry") or {}).get("coordinates") or []
            if len(coords) < 2:
                continue
            i_lng, i_lat = float(coords[0]), float(coords[1])
            distance = _haversine_m([lng, lat], [i_lng, i_lat])
            if distance > radius_m:
                continue
            props = feature.get("properties") or {}
            nearby.append(
                InspectedIncidentRecord(
                    name=str(props.get("name") or props.get("location") or props.get("id") or "Unnamed record"),
                    source=str(props.get("source") or "Historical Waterlogging Record"),
                    distance_m=round(distance),
                    observed_at_utc=(
                        str(props["observed_at_utc"]) if props.get("observed_at_utc") else None
                    ),
                    observed_depth_cm=(
                        int(props["observed_depth_cm"]) if str(props.get("observed_depth_cm") or "").isdigit() else None
                    ),
                    image_url=(str(props["image_url"]) if props.get("image_url") else None),
                    image_credit=(str(props["image_credit"]) if props.get("image_credit") else None),
                    sar_flood_mask_overlap=sar_hit(i_lng, i_lat),
                )
            )
        nearby.sort(key=lambda r: r.distance_m)
        nearby = nearby[:8]

        solutions: list[InspectedSolution] = []
        drivers = list((zone_props or {}).get("drivers") or [])
        actions = list((zone_props or {}).get("recommended_actions") or [])
        underpass = bool((zone_props or {}).get("underpass_trap") or False)
        park_name = str((zone_props or {}).get("park_name") or site.park_name or "None mapped")
        park_capacity = float((zone_props or {}).get("park_capacity_kl") or 0.0)
        nearest_drain_m = site.nearest_drain_m
        drain_name = site.nearest_drain_name or "Mapped Trunk Drain (OSM)"

        if underpass:
            solutions.append(
                InspectedSolution(
                    kind="engineering",
                    title="Underpass sump pump sizing",
                    detail=(
                        "Size a dual-float sump pump cluster for the sunken carriageway trap with trash "
                        "screens and high-water sensors; verify invert depth against DEM sink depth."
                    ),
                    rationale="Physical driver: OSM layer=-1 underpass depression traps sheet flow.",
                )
            )
        if park_name != "None mapped" and park_capacity >= 0.0:
            solutions.append(
                InspectedSolution(
                    kind="nbs",
                    title=f"Bioswale detention at {park_name}",
                    detail=(
                        f"Excavate a 30 cm shallow bioswale with high-K_sat media; screening detention "
                        f"potential ~{park_capacity:,.0f} KL per hour-long storm."
                        if park_capacity > 0
                        else "Excavate a 30 cm shallow bioswale with high-K_sat media in the mapped park parcel."
                    ),
                    rationale="Physical driver: pervious park parcel within the 350 m detention search radius.",
                )
            )
        if nearest_drain_m is not None and nearest_drain_m >= 150.0:
            solutions.append(
                InspectedSolution(
                    kind="engineering",
                    title="Feeder culvert to mapped trunk drain",
                    detail=f"Field-verify unmapped roadside drains; if absent, connect via a {nearest_drain_m:.0f} m feeder culvert to {drain_name}.",
                    rationale="Physical driver: mapped drain gap exceeds 150 m from the screening pocket.",
                )
            )
        elif nearest_drain_m is not None:
            solutions.append(
                InspectedSolution(
                    kind="maintenance",
                    title="Grate desilting on high drain-deficit corridor",
                    detail=f"Desilt kerbside catch-pits and bell-mouths feeding {drain_name} ({nearest_drain_m:.0f} m away) before monsoon onset.",
                    rationale="Physical driver: runoff concentrates along the arterial edge near the mapped trunk drain.",
                )
            )
        solutions.extend(
            InspectedSolution(
                kind="nbs" if "bioswale" in action.lower() or "permeable" in action.lower() else "engineering",
                title=action[:80],
                detail=action,
                rationale="Zone-ranked deterministic intervention from screening drivers.",
            )
            for action in actions[:2]
        )

        return LocationInspectionResponse(
            catchment_slug=slug,
            lat=lat,
            lng=lng,
            in_catchment=True,
            boundary_note=boundary_note,
            matched_zone_id=site.matched_zone_id,
            matched_hotspot_id=site.matched_hotspot_id,
            h3_id=h3_id,
            elevation_m=elevation_m,
            slope_pct=slope_pct,
            impervious_pct=(round(impervious_pct, 1) if impervious_pct is not None else None),
            soil_group=soil["soil_group"],
            ksat_mm_hr=soil["ksat_mm_hr"],
            risk_tier=site.risk_tier,
            est_ponding_cm=site.est_ponding_cm,
            rain_to_flood_mm=site.rain_to_flood_mm,
            screening_score_100=site.screening_score_100,
            diagnosis_headline=site.diagnosis_headline,
            drivers=drivers,
            projections=projections,
            nearby_incidents=nearby,
            sar_mask_available=sar_available,
            responsible_authority=self._authority_lookup(slug, lng, lat),
            recommended_solutions=solutions[:6],
            assessment_note=(
                "Screening inspection derived from configured 30 m DEM, ESA WorldCover, OSM layers, and the "
                "historical incident snapshot; estimates are not parcel-level flood forecasts."
            ),
        )

    def generate_zone_brief(
        self, slug: str, zone_id: str, req: ZoneBriefRequest
    ) -> ZoneBriefResponse:
        slug = _validate_slug(slug)
        sim_res = self.simulate_zones(
            slug,
            SimulationRequest(
                rainfall_mm_hr=req.rainfall_mm_hr,
                projection_years=req.projection_years,
                nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
                park_detention_enabled=req.park_detention_enabled,
                include_below_cutoff_zones=True,
            ),
        )
        target = None
        for feat in sim_res.zones_geojson.features:
            props = feat.get("properties") or {}
            if str(props.get("zone_id")) == zone_id:
                target = props
                break
        if target is None:
            raise KeyError(f"Zone '{zone_id}' not found in catchment '{slug}'")

        # Match the point-based historical records to this screening pocket by distance.
        cfg_brief = self._load_config(slug)
        brief_opts = cfg_brief.get("brief") or {}
        fallback_center = cfg_brief.get("center_wgs84") or [0.0, 0.0]
        incident_radius_m = float(brief_opts.get("nearby_incident_radius_m", 2000.0))
        incident_limit = int(brief_opts.get("nearby_incident_limit", 8))
        center_lng = float(target.get("centroid_lng", fallback_center[0]))
        center_lat = float(target.get("centroid_lat", fallback_center[1]))
        nearby_incidents: list[dict] = []
        for incident in self._base_incidents_geojson(slug).features:
            coords = (incident.get("geometry") or {}).get("coordinates") or []
            if len(coords) < 2:
                continue
            lng, lat = float(coords[0]), float(coords[1])
            # Haversine distance in meters.
            phi1, phi2 = math.radians(center_lat), math.radians(lat)
            dphi, dlambda = phi2 - phi1, math.radians(lng - center_lng)
            hav = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
            distance_m = 6_371_000 * 2 * math.asin(min(1.0, math.sqrt(hav)))
            if distance_m <= incident_radius_m:
                props = incident.get("properties") or {}
                nearby_incidents.append({
                    "name": str(props.get("name") or props.get("id") or "Unnamed record"),
                    "source": str(props.get("source") or "Source not recorded"),
                    "distance_m": round(distance_m),
                })
        nearby_incidents.sort(key=lambda item: item["distance_m"])
        nearby_incidents = nearby_incidents[:incident_limit]

        # Compare modeled High/Critical screening footprints at the selected rain rate
        # with the same scenario assumptions at the catchment's 60 mm/hr reference.
        def sum_high_risk_area(features: list[dict]) -> float | None:
            if any(
                not (feature.get("properties") or {}).get("area_is_exclusive", False)
                for feature in features
            ):
                return None
            return round(sum(
                float((feature.get("properties") or {}).get("area_ha", 0.0))
                for feature in features
                if (feature.get("properties") or {}).get("risk_tier") in {"High", "Critical"}
            ), 2)

        def high_risk_area(rainfall: float) -> float:
            result = self.simulate_zones(
                slug,
                SimulationRequest(
                    rainfall_mm_hr=rainfall,
                    projection_years=req.projection_years,
                    nbs_impervious_reduction_pct=req.nbs_impervious_reduction_pct,
                    park_detention_enabled=req.park_detention_enabled,
                    include_below_cutoff_zones=True,
                ),
            )
            return sum_high_risk_area(result.zones_geojson.features)

        ref_rain = float((self._hydro_cfg(slug)).get("default_rainfall_mm_hr", 60.0))
        selected_area = sum_high_risk_area(sim_res.zones_geojson.features)
        reference_area = high_risk_area(ref_rain)
        area_change_pct = (
            round(100.0 * (selected_area - reference_area) / reference_area, 1)
            if selected_area is not None and reference_area is not None and reference_area > 0
            else None
        )

        tier = target["risk_tier"]
        ponding_cm = int(target["est_ponding_cm"])
        runoff_kl = float(target["runoff_volume_kl"])
        onset_mm = float(target["rain_to_flood_mm"])
        imp_pct = float(target["impervious_pct"])
        drain_name = str(target["nearest_drain_name"])
        drain_m = float(target["nearest_drain_m"])
        park_name = str(target["park_name"])
        park_kl = float(target["park_capacity_kl"])
        headline = str(target["diagnosis_headline"])
        actions = list(target.get("recommended_actions") or [])

        scen_parts = [f"{int(req.rainfall_mm_hr)} mm/hr"]
        if req.projection_years > 0:
            scen_parts.append(f"+{req.projection_years} Yr Horizon")
        if req.nbs_impervious_reduction_pct > 0:
            scen_parts.append(f"-{int(req.nbs_impervious_reduction_pct)}% NbS Paved")
        if req.park_detention_enabled:
            scen_parts.append("Park Detention ON")
        scenario_label = " · ".join(scen_parts)

        hotspot_id = str(target.get("hotspot_id") or f"{slug}:{zone_id}")
        telemetry = {
            "catchment_slug": slug,
            "zone_id": zone_id,
            "hotspot_id": hotspot_id,
            "hotspot_coordinates_wgs84": [round(center_lng, 6), round(center_lat, 6)],
            "risk_tier": tier,
            "headline": headline,
            "scenario": scenario_label,
            "est_ponding_cm": ponding_cm,
            "runoff_volume_kl": runoff_kl,
            "rain_to_flood_mm": onset_mm,
            "impervious_pct": imp_pct,
            "nearest_drain_name": drain_name,
            "nearest_drain_m": drain_m,
            "park_name": park_name,
            "park_capacity_kl": park_kl,
            "deterministic_actions": actions,
            "nearby_incidents": nearby_incidents,
            "incident_data_limits": (
                "Available records provide place and source label only; they do not contain verified event dates,"
                " event-specific causes, temporary repairs, or responsible agency assignments."
            ),
            "modeled_cause_indicators": target.get("drivers", []),
            "modeled_high_critical_screening_area_ha": selected_area,
            "reference_default_rain_high_critical_screening_area_ha": reference_area,
            "reference_rainfall_mm_hr": ref_rain,
            "screening_area_change_percent_vs_reference": area_change_pct,
        }
        from app.routers.workspaces import get_scenario_store
        from app.services.gemini_brief import synthesize_zone_brief

        result = synthesize_zone_brief(telemetry, store=get_scenario_store())
        provider = str(result.get("provider") or "gemini_grounded")
        web_cached = bool(result.get("cached"))
        web_sources = list(result.get("web_sources") or [])
        search_suggestions_html = str(result.get("search_suggestions_html") or "")
        web_grounded = bool(web_sources or search_suggestions_html)
        web_citations = [
            BriefCitation(
                supports=f"{provider} web research",
                source_name=str(source.get("title") or "Web source"),
                url=str(source.get("url")),
                note=(
                    str(source.get("snippet") or "")[:240]
                     or "Retrieved for this hotspot brief."
                ),
            )
            for source in web_sources
            if str(source.get("url") or "").startswith(("https://", "http://"))
        ]

        return ZoneBriefResponse(
            catchment_slug=slug,
            zone_id=zone_id,
            hotspot_id=hotspot_id,
            risk_tier=tier,
            headline=headline,
            executive_summary=str(result["executive_summary"]),
            scenario_label=scenario_label,
            est_ponding_cm=ponding_cm,
            runoff_volume_kl=runoff_kl,
            rain_to_flood_mm=onset_mm,
            impervious_pct=imp_pct,
            nearest_drain_name=drain_name,
            nearest_drain_m=drain_m,
            park_name=park_name,
            park_capacity_kl=park_kl,
            field_checklist=[str(i) for i in result["field_checklist"]],
            nearby_incidents=nearby_incidents,
            historical_summary=str(result["historical_summary"]),
            cause_assessment=[str(i) for i in result["cause_assessment"]],
            documented_temporary_fixes=str(result["documented_temporary_fixes"]),
            responsible_authority=str(result["responsible_authority"]),
            prevention_actions=[str(i) for i in result["prevention_actions"]],
            high_risk_area_ha=selected_area,
            baseline_high_risk_area_ha=reference_area,
            high_risk_area_change_pct=area_change_pct,
            gemini_web_research_text=(
                str(result.get("grounded_result_text")) if web_grounded else None
            ),
            gemini_search_suggestions_html=(search_suggestions_html if web_grounded else None),
            web_research_sources=web_citations,
            citations=self._get_brief_citations(slug),
            provenance_disclaimer=(
                (
                    f"Deterministic local screening brief generated from model telemetry only "
                    f"({result.get('fallback_diag') or 'no live LLM response'}; no external web claims added). "
                )
                if provider == "deterministic_local"
                else ""
            ) + (
                "Screening brief derived from configured 30m DEM inputs, ESA WorldCover (10m), and OSM features. "
                "Where included, the GIS provenance manifest identifies source rasters and their checksums. "
                "Depths and runoff volumes are deterministic model estimates (+/-30m spatial tolerance) for pre-monsoon field verification."
            ),
            synthesis_mode=provider,
            synthesis_provider=provider,
            web_research_cached=web_cached,
        )
