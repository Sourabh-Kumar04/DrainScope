# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
import csv
import io
import json
import logging
import math
import re
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from app.dependencies import (
    enforce_workspace_rate_limit,
    get_engine,
    get_workspace_id,
)
from app.schemas import (
    CatchmentAlertsResponse,
    OrganicZonesResponse,
    RainfallAlertItem,
    ScenarioCompareDelta,
    ScenarioCompareRequest,
    ScenarioCompareResponse,
    ScenarioZoneDiff,
    SearchResponse,
    SearchResultItem,
    SimulationRequest,
    ZoneHistoryIncident,
    ZoneHistoryResponse,
)
from app.services.forecast_cache import get_shared_forecast
from app.services.simulation import CatchmentEngine
from app.services.simulation_cache import get_or_compute_simulation
from app.services.viewport import filter_features_by_bbox, parse_bbox

router = APIRouter(prefix="/v1/catchments", tags=["Catchments"])
logger = logging.getLogger(__name__)
_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_DATA_UNAVAILABLE_DETAIL = "Requested catchment data asset is unavailable."


def _props_dict(feat: object) -> dict:
    if not isinstance(feat, dict):
        return {}
    raw = feat.get("properties")
    return raw if isinstance(raw, dict) else {}


def _csv_cell(value: object) -> str:
    if value is None:
        return ""
    text = json.dumps(value) if isinstance(value, (dict, list)) else str(value)
    if text and text[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + text
    return text


def _as_lat_lng(pt: object) -> tuple[float, float] | None:
    if not isinstance(pt, (list, tuple)) or len(pt) < 2:
        return None
    try:
        return float(pt[1]), float(pt[0])
    except (TypeError, ValueError):
        return None


def _ring_centroid(ring: object) -> tuple[float, float] | None:
    if not isinstance(ring, list) or not ring:
        return None
    pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else ring
    coords = [c for p in pts if (c := _as_lat_lng(p)) is not None]
    if not coords:
        return None
    return (
        sum(c[0] for c in coords) / len(coords),
        sum(c[1] for c in coords) / len(coords),
    )


def _geometry_point(geometry: dict | None) -> tuple[float, float] | None:
    if not isinstance(geometry, dict):
        return None
    gtype = geometry.get("type")
    coords = geometry.get("coordinates")
    if gtype == "Point":
        return _as_lat_lng(coords)
    if gtype == "LineString" and isinstance(coords, list) and coords:
        return _as_lat_lng(coords[len(coords) // 2])
    if gtype == "Polygon" and isinstance(coords, list) and coords:
        return _ring_centroid(coords[0])
    if gtype == "MultiPolygon" and isinstance(coords, list) and coords and isinstance(coords[0], list) and coords[0]:
        return _ring_centroid(coords[0][0])
    return None


@router.post(
    "/{slug}/compare",
    response_model=ScenarioCompareResponse,
    tags=["Simulation"],
    summary="Compare two simulation scenarios and return delta metrics",
    operation_id="compare_catchment_scenarios",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def compare_catchment_scenarios(
    slug: str,
    req: ScenarioCompareRequest,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        base_res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.baseline.model_dump(mode="json"),
            response_model=OrganicZonesResponse,
            compute=lambda: engine.simulate_zones(slug, req.baseline, workspace_id=workspace_id),
        )
        cand_res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.candidate.model_dump(mode="json"),
            response_model=OrganicZonesResponse,
            compute=lambda: engine.simulate_zones(slug, req.candidate, workspace_id=workspace_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        logger.warning("Compare data unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None

    base_map: dict[str, tuple[dict, tuple[float, float] | None]] = {}
    for feat in base_res.zones_geojson.features:
        props = _props_dict(feat)
        zid = str(props.get("zone_id") or "")
        if zid:
            geom = feat.get("geometry") if isinstance(feat, dict) else None
            base_map[zid] = (props, _geometry_point(geom))

    diffs: list[ScenarioZoneDiff] = []
    for feat in cand_res.zones_geojson.features:
        props = _props_dict(feat)
        zid = str(props.get("zone_id") or "")
        if not zid or zid not in base_map:
            continue
        bprops, pt = base_map[zid]
        bwsi = float(bprops.get("wsi_score") or 0.0)
        cwsi = float(props.get("wsi_score") or 0.0)
        delta_wsi = round(cwsi - bwsi, 2)
        if abs(delta_wsi) < 0.01:
            continue
        diffs.append(
            ScenarioZoneDiff(
                zone_id=zid,
                zone_name=str(props.get("zone_name") or bprops.get("zone_name") or zid),
                baseline_wsi=round(bwsi, 2),
                candidate_wsi=round(cwsi, 2),
                delta_wsi=delta_wsi,
                baseline_tier=bprops.get("risk_tier") or "Low",
                candidate_tier=props.get("risk_tier") or "Low",
                lat=pt[0] if pt else None,
                lng=pt[1] if pt else None,
            )
        )

    improved = sorted([d for d in diffs if d.delta_wsi < 0], key=lambda d: d.delta_wsi)[: req.top_k]
    worsened = sorted([d for d in diffs if d.delta_wsi > 0], key=lambda d: d.delta_wsi, reverse=True)[: req.top_k]

    bs = base_res.summary
    cs = cand_res.summary
    return ScenarioCompareResponse(
        catchment_slug=slug,
        baseline_summary=bs,
        candidate_summary=cs,
        delta=ScenarioCompareDelta(
            critical_count_delta=cs.critical_count - bs.critical_count,
            high_count_delta=cs.high_count - bs.high_count,
            moderate_count_delta=cs.moderate_count - bs.moderate_count,
            low_count_delta=cs.low_count - bs.low_count,
            mean_wsi_delta=round(cs.mean_wsi - bs.mean_wsi, 2),
            mean_ips_delta=round(cs.mean_ips - bs.mean_ips, 2),
        ),
        top_improved_zones=improved,
        top_worsened_zones=worsened,
    )


@router.get(
    "/{slug}/export",
    tags=["Overlays"],
    summary="Export catchment layer or baseline zones as GeoJSON or CSV",
    operation_id="export_catchment_layer",
    responses={
        200: {
            "description": "Exported catchment data file",
            "content": {"application/geo+json": {}, "text/csv": {}},
        }
    },
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def export_catchment_layer(
    slug: str,
    layer: Literal["zones", "drains", "parks", "underpasses", "incidents"] = "underpasses",
    format: Literal["geojson", "csv"] = "geojson",
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        parsed_bbox = parse_bbox(bbox)
        if layer == "zones":
            req = SimulationRequest()
            res = await get_or_compute_simulation(
                engine=engine,
                slug=slug,
                workspace_id=workspace_id,
                request_payload=req.model_dump(mode="json"),
                response_model=OrganicZonesResponse,
                compute=lambda: engine.simulate_zones(slug, req, workspace_id=workspace_id),
            )
            features = res.zones_geojson.features
        elif layer == "drains":
            features = engine.get_drains_geojson(slug).features
        elif layer == "parks":
            features = engine.get_parks_geojson(slug).features
        elif layer == "underpasses":
            features = engine.get_underpasses_geojson(slug).features
        else:
            features = engine.get_incidents_geojson(slug, workspace_id=workspace_id).features

        if parsed_bbox is not None or limit is not None:
            features = filter_features_by_bbox(features, parsed_bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        logger.warning("Export data unavailable for slug=%s layer=%s: %s", slug, layer, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None

    safe_slug = _SAFE_NAME_RE.sub("_", slug).strip("_") or "catchment"
    headers_base = {
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    }
    if format == "geojson":
        payload = json.dumps({"type": "FeatureCollection", "features": features})
        return Response(
            content=payload,
            media_type="application/geo+json",
            headers={
                **headers_base,
                "Content-Disposition": f'attachment; filename="drainscope_{safe_slug}_{layer}.geojson"',
            },
        )

    buf = io.StringIO()
    keys: list[str] = []
    seen: set[str] = set()
    for feat in features:
        props = _props_dict(feat)
        for k in props:
            if k not in seen:
                seen.add(k)
                keys.append(k)
    fieldnames = ["lat", "lng", *keys]
    writer = csv.DictWriter(buf, fieldnames=fieldnames)
    writer.writeheader()
    for feat in features:
        props = _props_dict(feat)
        geom = feat.get("geometry") if isinstance(feat, dict) else None
        pt = _geometry_point(geom)
        row = {k: _csv_cell(props.get(k, "")) for k in keys}
        row["lat"] = f"{pt[0]:.6f}" if pt else ""
        row["lng"] = f"{pt[1]:.6f}" if pt else ""
        writer.writerow(row)
    return Response(
        content=buf.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={
            **headers_base,
            "Content-Disposition": f'attachment; filename="drainscope_{safe_slug}_{layer}.csv"',
        },
    )


@router.get(
    "/{slug}/search",
    response_model=SearchResponse,
    summary="Search underpasses, drains, parks, and workspace incidents",
    operation_id="search_catchment_features",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def search_catchment_features(
    slug: str,
    q: str = Query(min_length=2, max_length=100),
    limit: int = Query(default=20, ge=1, le=50),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    cleaned = q.strip()
    needle = cleaned.lower()
    if len(needle) < 2:
        raise HTTPException(status_code=400, detail="Search query must be at least 2 characters.")

    results: list[tuple[int, SearchResultItem]] = []
    seen_keys: set[tuple[str, str]] = set()

    def _match_rank(name_text: str, haystack_text: str) -> int | None:
        nl = name_text.lower()
        hl = haystack_text.lower()
        if needle not in hl:
            return None
        if nl == needle:
            return 0
        if nl.startswith(needle):
            return 1
        if any(tok.startswith(needle) for tok in nl.replace("(", " ").replace("/", " ").replace("-", " ").split()):
            return 2
        return 3

    sources: list[tuple[Literal["zone", "underpass", "drain", "park", "incident"], list[dict]]] = []
    try:
        from app.schemas import SimulationRequest

        meta = engine.get_catchment_meta(slug)
        for idx, lm in enumerate(meta.landmarks):
            haystack = f"{lm.label} {lm.subtitle}"
            rank = _match_rank(lm.label, haystack)
            if rank is None:
                continue
            dedup_key = ("underpass", lm.label.strip().lower())
            if dedup_key in seen_keys:
                continue
            seen_keys.add(dedup_key)
            results.append(
                (
                    rank,
                    SearchResultItem(
                        id=f"landmark-{idx}",
                        layer="underpass",
                        name=lm.label,
                        subtitle=lm.subtitle or "Key Landmark",
                        lat=round(float(lm.lat), 6),
                        lng=round(float(lm.lng), 6),
                    ),
                )
            )
        baseline_zones = engine.simulate_zones(slug, SimulationRequest()).zones_geojson.features
        for feat in baseline_zones:
            props = feat.get("properties") if isinstance(feat, dict) else {}
            if not isinstance(props, dict):
                continue
            zid = str(props.get("zone_id") or "").strip()
            hid = str(props.get("hotspot_id") or "").strip()
            headline = str(props.get("diagnosis_headline") or "").strip()
            drain = str(props.get("nearest_drain_name") or "").strip()
            haystack = f"{zid} {hid} {headline} {drain}"
            rank = _match_rank(zid, haystack)
            if rank is None or not zid:
                continue
            dedup_key = ("zone", zid.lower())
            if dedup_key in seen_keys:
                continue
            lat = props.get("centroid_lat")
            lng = props.get("centroid_lng")
            if lat is None or lng is None:
                continue
            seen_keys.add(dedup_key)
            results.append(
                (
                    rank,
                    SearchResultItem(
                        id=zid,
                        layer="zone",
                        name=f"{zid} · {headline}" if headline else zid,
                        subtitle=f"{props.get('risk_tier', 'Zone')} · {drain}" if drain else str(props.get("risk_tier", "Zone")),
                        lat=round(float(lat), 6),
                        lng=round(float(lng), 6),
                    ),
                )
            )
        sources.append(("underpass", engine.get_underpasses_geojson(slug).features))
        sources.append(("drain", engine.get_drains_geojson(slug).features))
        sources.append(("park", engine.get_parks_geojson(slug).features))
        sources.append(("incident", engine.get_incidents_geojson(slug, workspace_id=workspace_id).features))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        logger.warning("Search data unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None

    for layer, features in sources:
        for idx, feat in enumerate(features):
            if not isinstance(feat, dict):
                continue
            props = _props_dict(feat)
            raw_name = str(
                props.get("name")
                or props.get("park_name")
                or props.get("location")
                or props.get("title")
                or props.get("id")
                or ""
            ).strip()
            name = "Retention Pond" if raw_name == "water=pond" else raw_name
            subtitle = str(props.get("driver_tag") or props.get("drain_name") or props.get("source") or layer.title())
            haystack = f"{name} {subtitle} {props.get('id', '')}"
            rank = _match_rank(name, haystack)
            if rank is None:
                continue
            dedup_key = (layer, name.lower())
            if dedup_key in seen_keys:
                continue
            pt = _geometry_point(feat.get("geometry"))
            if not pt:
                continue
            seen_keys.add(dedup_key)
            results.append(
                (
                    rank,
                    SearchResultItem(
                        id=str(props.get("id") or f"{layer}-{idx}"),
                        layer=layer,
                        name=name or f"{layer.title()} #{idx + 1}",
                        subtitle=subtitle,
                        lat=round(pt[0], 6),
                        lng=round(pt[1], 6),
                    ),
                )
            )

    results.sort(key=lambda pair: pair[0])
    final_items = [item for _, item in results[:limit]]
    return SearchResponse(catchment_slug=slug, query=cleaned, total=len(final_items), results=final_items)


@router.get(
    "/{slug}/alerts",
    response_model=CatchmentAlertsResponse,
    summary="Compute live rainfall threshold alerts from forecast and underpasses",
    operation_id="get_catchment_alerts",
)
async def get_catchment_alerts(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        forecast = await get_shared_forecast(slug, lambda: engine.get_forecast(slug))
        underpasses = engine.get_underpasses_geojson(slug).features
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        logger.warning("Alerts data unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None

    response.headers["Cache-Control"] = "public, max-age=60"
    peak = float(forecast.peak_1h_mm_hr)
    ant = float(forecast.antecedent_72h_mm)
    if peak >= 45 or (peak >= 30 and ant >= 50):
        level: Literal["normal", "watch", "advisory", "warning"] = "warning"
        headline = "High ponding risk across critical underpasses"
        action = "Pre-stage mobile pumps at low-lying underpasses and trigger traffic advisories."
    elif peak >= 25 or (peak >= 15 and ant >= 35):
        level = "advisory"
        headline = "Elevated surface runoff expected in saturated corridors"
        action = "Inspect roadside grates and confirm sump pump readiness before peak rain."
    elif peak >= 12 or ant >= 25:
        level = "watch"
        headline = "Monitor local depressions during incoming rainfall window"
        action = "Track hourly rain updates and verify clearing crew standby."
    else:
        level = "normal"
        headline = "Routine drainage conditions across Delhi NCR"
        action = "Continue scheduled pre-monsoon desilting and grate inspection."

    monitored: list[RainfallAlertItem] = []
    seen_names: set[str] = set()
    reason = (
        f"Peak {peak:.1f} mm/hr on {forecast.moisture_regime.lower()} soil ({ant:.0f} mm / 72h antecedent)"
        if level != "normal"
        else "Below threshold; routine monitoring"
    )
    try:
        meta = engine.get_catchment_meta(slug)
        for idx, lm in enumerate(meta.landmarks):
            key = lm.label.strip().lower()
            if key in seen_names:
                continue
            seen_names.add(key)
            monitored.append(
                RainfallAlertItem(
                    id=f"lm-{idx}",
                    name=lm.label,
                    severity=level,
                    lat=round(float(lm.lat), 6),
                    lng=round(float(lm.lng), 6),
                    trigger_reason=reason,
                )
            )
            if len(monitored) >= 12:
                break
    except (FileNotFoundError, ValueError):
        pass

    for idx, feat in enumerate(underpasses):
        if len(monitored) >= 12:
            break
        if not isinstance(feat, dict):
            continue
        props = _props_dict(feat)
        pt = _geometry_point(feat.get("geometry"))
        if not pt:
            continue
        name = str(props.get("name") or props.get("title") or f"Underpass #{idx + 1}").strip()
        key = name.lower()
        if key in seen_names or key in {"road underpass dip", "underpass"}:
            continue
        seen_names.add(key)
        monitored.append(
            RainfallAlertItem(
                id=str(props.get("id") or f"up-{idx}"),
                name=name,
                severity=level,
                lat=round(pt[0], 6),
                lng=round(pt[1], 6),
                trigger_reason=reason,
            )
        )

    return CatchmentAlertsResponse(
        catchment_slug=slug,
        alert_level=level,
        headline=headline,
        recommended_action=action,
        peak_1h_mm_hr=peak,
        forecast_72h_total_mm=forecast.forecast_72h_total_mm,
        antecedent_72h_mm=ant,
        moisture_regime=forecast.moisture_regime,
        peak_timestamp_ist=forecast.peak_timestamp_ist,
        source=forecast.source,
        retrieved_at_utc=forecast.retrieved_at_utc,
        monitored_underpasses=monitored,
    )


def _haversine_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


@router.get(
    "/{slug}/zones/{zone_id}/history",
    response_model=ZoneHistoryResponse,
    tags=["Incidents"],
    summary="Get historical flood incidents and SAR overlap near a zone",
    operation_id="get_zone_history",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def get_zone_history(
    slug: str,
    zone_id: str,
    radius_m: int = Query(default=1500, ge=250, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        req = SimulationRequest(include_below_cutoff_zones=True)
        res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=OrganicZonesResponse,
            compute=lambda: engine.simulate_zones(slug, req, workspace_id=workspace_id),
        )
        incidents = engine.get_incidents_geojson(slug, workspace_id=workspace_id).features
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        logger.warning("Zone history data unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None

    target_pt: tuple[float, float] | None = None
    for feat in res.zones_geojson.features:
        props = _props_dict(feat)
        if str(props.get("zone_id") or "") == zone_id:
            lat = props.get("centroid_lat")
            lng = props.get("centroid_lng")
            if isinstance(lat, (int, float)) and isinstance(lng, (int, float)):
                target_pt = (float(lat), float(lng))
            else:
                target_pt = _geometry_point(feat.get("geometry") if isinstance(feat, dict) else None)
            break

    if target_pt is None:
        raise HTTPException(status_code=404, detail="Requested zone was not found.")

    nearby: list[ZoneHistoryIncident] = []
    for feat in incidents:
        pt = _geometry_point(feat.get("geometry") if isinstance(feat, dict) else None)
        if not pt:
            continue
        dist = _haversine_m(target_pt[0], target_pt[1], pt[0], pt[1])
        if dist <= radius_m:
            props = _props_dict(feat)
            nearby.append(
                ZoneHistoryIncident(
                    name=str(props.get("name") or props.get("location") or "Recorded Incident"),
                    distance_m=round(dist),
                    source=str(props.get("source") or props.get("source_type") or "verified_record"),
                    lat=round(pt[0], 6),
                    lng=round(pt[1], 6),
                )
            )
    nearby.sort(key=lambda item: item.distance_m)

    sar_available, sar_overlap = engine.is_point_in_sar_mask(slug, target_pt[1], target_pt[0])

    return ZoneHistoryResponse(
        catchment_slug=slug,
        zone_id=zone_id,
        nearby_incidents=nearby[:12],
        sar_mask_available=sar_available,
        sar_overlap_detected=sar_overlap,
    )
