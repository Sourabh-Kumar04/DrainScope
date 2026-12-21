# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
import logging
import re

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from app.dependencies import (
    WorkspacePrincipal,
    enforce_workspace_rate_limit,
    get_engine,
    get_incident_reviewer,
    get_workspace_id,
    get_workspace_principal,
)
from app.routers.street import estimate_street_depth_flood
from app.schemas import (
    AblationReport,
    BriefCitation,
    CalibrateWeightsRequest,
    CalibrateWeightsResponse,
    CatchmentForecastResponse,
    CatchmentMeta,
    CatchmentResponse,
    FieldIncidentCreate,
    FieldIncidentRecord,
    FieldIncidentReviewRequest,
    FlowPathsResponse,
    GeoJSONFeatureCollection,
    HexFeature,
    IncidentReviewStatus,
    LocationInspectionResponse,
    MethodologyReport,
    OrganicZonesResponse,
    PortfolioScreenResponse,
    ScreenRequest,
    Simulate2DRequest,
    Simulate2DResponse,
    SimulationRequest,
    StreetDepthRequest,
    StreetDepthResponse,
    TerrainPatchResponse,
    ValidationReport,
    ZoneBriefRequest,
    ZoneBriefResponse,
)
from app.services.forecast_cache import get_shared_forecast
from app.services.gemini_brief import BriefUnavailableError
from app.services.pdf_brief import render_zone_brief_pdf
from app.services.simulation import CatchmentEngine
from app.services.simulation_cache import get_or_compute_simulation
from app.services.viewport import (
    filter_features_by_bbox,
    filter_hexes_by_bbox,
    parse_bbox,
)

router = APIRouter(prefix="/v1/catchments", tags=["Catchments"])
logger = logging.getLogger(__name__)
_STATIC_CACHE_HEADER = "public, max-age=300"
_OVERLAY_CACHE_HEADER = "public, max-age=120"
_FORECAST_CACHE_HEADER = "public, max-age=60"
_SAFE_FILENAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
_DATA_UNAVAILABLE_DETAIL = "Requested catchment data asset is unavailable."
_NOT_FOUND_DETAIL = "Requested resource was not found."

def _apply_overlay_bbox(
    fc: GeoJSONFeatureCollection,
    bbox: str | None,
    limit: int | None = None,
    sort_key: str | None = None,
) -> GeoJSONFeatureCollection:
    parsed = parse_bbox(bbox)
    if parsed is None and limit is None:
        return fc
    filtered = filter_features_by_bbox(fc.features, parsed, limit=limit, sort_key=sort_key)
    return fc.model_copy(update={"features": filtered})



@router.get(
    "",
    response_model=list[CatchmentMeta],
    summary="List available catchments",
    operation_id="list_catchments",
)
def list_catchments(
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    response.headers["Cache-Control"] = _STATIC_CACHE_HEADER
    return engine.list_catchments()


@router.get(
    "/{slug}/validation",
    response_model=ValidationReport,
    summary="Get catchment validation metrics",
    operation_id="get_catchment_validation",
)
def get_validation(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _STATIC_CACHE_HEADER
        return engine.get_validation_report(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/methodology",
    response_model=MethodologyReport,
    summary="Get catchment modeling methodology",
    operation_id="get_catchment_methodology",
)
def get_methodology(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _STATIC_CACHE_HEADER
        return engine.get_methodology_report(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/sources",
    response_model=list[BriefCitation],
    summary="List catchment data source citations",
    operation_id="list_catchment_data_sources",
)
@router.get(
    "/{slug}/data-sources",
    response_model=list[BriefCitation],
    summary="List catchment data source citations (deprecated; use GET /{slug}/sources)",
    operation_id="list_catchment_data_sources_legacy",
    deprecated=True,
)
def get_data_sources(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _STATIC_CACHE_HEADER
        return engine.get_data_sources(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get(
    "/{slug}/boundary",
    response_model=GeoJSONFeatureCollection,
    summary="Get catchment boundary GeoJSON",
    operation_id="get_catchment_boundary",
)
def get_catchment_boundary(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _STATIC_CACHE_HEADER
        return engine.get_boundary_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get(
    "/{slug}/forecast",
    response_model=CatchmentForecastResponse,
    summary="Get shared rainfall forecast",
    operation_id="get_catchment_forecast",
)
async def get_catchment_forecast_route(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _FORECAST_CACHE_HEADER
        return await get_shared_forecast(slug, lambda: engine.get_forecast(slug))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/ablation",
    response_model=AblationReport,
    summary="Get model feature ablation report",
    operation_id="get_catchment_ablation",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_catchment_ablation_route(
    slug: str,
    engine: CatchmentEngine = Depends(get_engine),
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.get_ablation_report(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/calibrate",
    response_model=CalibrateWeightsResponse,
    summary="Calibrate hazard model weights",
    operation_id="calibrate_catchment_weights",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def calibrate_catchment_weights_route(
    slug: str,
    req: CalibrateWeightsRequest,
    engine: CatchmentEngine = Depends(get_engine),
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.calibrate_weights(slug, req, workspace_id=_workspace_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/reports",
    response_model=FieldIncidentRecord,
    tags=["Incidents"],
    summary="Submit a field flood incident report",
    operation_id="create_field_incident_report",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/{slug}/incidents/reports",
    response_model=FieldIncidentRecord,
    tags=["Incidents"],
    summary="Submit a field flood incident report (deprecated; use POST /{slug}/reports)",
    operation_id="create_field_incident_report_compat",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/{slug}/incidents/report",
    response_model=FieldIncidentRecord,
    tags=["Incidents"],
    summary="Submit a field flood incident report (deprecated; use POST /{slug}/reports)",
    operation_id="create_field_incident_report_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def report_field_incident_route(
    slug: str,
    req: FieldIncidentCreate,
    engine: CatchmentEngine = Depends(get_engine),
    _principal: WorkspacePrincipal = Depends(get_workspace_principal),
):
    try:
        return engine.report_field_incident(
            slug, req, workspace_id=_principal.workspace_id
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/reports",
    response_model=list[FieldIncidentRecord],
    tags=["Incidents"],
    summary="List field incident reports for review",
    operation_id="list_field_incident_reports",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.get(
    "/{slug}/incidents/reports",
    response_model=list[FieldIncidentRecord],
    tags=["Incidents"],
    summary="List field incident reports (deprecated; use GET /{slug}/reports)",
    operation_id="list_field_incident_reports_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def list_field_incident_reports(
    slug: str,
    review_status: IncidentReviewStatus = "pending",
    engine: CatchmentEngine = Depends(get_engine),
    principal: WorkspacePrincipal = Depends(get_incident_reviewer),
):
    try:
        return engine.list_field_incident_reports(
            slug, principal.workspace_id, review_status
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/reports/{report_id}/review",
    response_model=FieldIncidentRecord,
    tags=["Incidents"],
    summary="Approve or reject a field incident report",
    operation_id="review_field_incident_report",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/{slug}/incidents/{report_id}/review",
    response_model=FieldIncidentRecord,
    tags=["Incidents"],
    summary="Approve or reject a field incident report (deprecated; use POST /{slug}/reports/{report_id}/review)",
    operation_id="review_field_incident_report_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def review_field_incident_route(
    slug: str,
    report_id: str,
    req: FieldIncidentReviewRequest,
    engine: CatchmentEngine = Depends(get_engine),
    principal: WorkspacePrincipal = Depends(get_incident_reviewer),
):
    try:
        report = engine.review_field_incident(
            slug,
            report_id,
            req,
            workspace_id=principal.workspace_id,
            reviewer_subject=principal.subject,
        )
        if report is None:
            raise HTTPException(status_code=404, detail="Field incident report not found.")
        return report
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/incidents",
    response_model=GeoJSONFeatureCollection,
    tags=["Incidents", "Overlays"],
    summary="Get verified flood incidents GeoJSON overlay",
    operation_id="get_incidents_overlay",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_incidents_overlay(
    slug: str,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        fc = engine.get_incidents_geojson(slug, workspace_id=workspace_id)
        return _apply_overlay_bbox(fc, bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/screen",
    response_model=PortfolioScreenResponse,
    tags=["Simulation"],
    summary="Screen portfolio sites for flood exposure",
    operation_id="screen_portfolio_sites",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def screen_sites(
    slug: str,
    req: ScreenRequest,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=PortfolioScreenResponse,
            compute=lambda: engine.screen_sites(slug, req, workspace_id=workspace_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/zones",
    response_model=OrganicZonesResponse,
    tags=["Simulation"],
    summary="Simulate organic flood zones",
    operation_id="simulate_organic_zones",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/{slug}/zones/simulate",
    response_model=OrganicZonesResponse,
    tags=["Simulation"],
    summary="Simulate organic flood zones (deprecated; use POST /{slug}/zones)",
    operation_id="simulate_organic_zones_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def simulate_organic_zones(
    slug: str,
    req: SimulationRequest,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        parsed_bbox = parse_bbox(bbox)
        res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=OrganicZonesResponse,
            compute=lambda: engine.simulate_zones(slug, req, workspace_id=workspace_id),
        )
        if parsed_bbox is None and limit is None:
            return res
        filtered = filter_features_by_bbox(
            res.zones_geojson.features, parsed_bbox, limit=limit, sort_key="ips_score"
        )
        return res.model_copy(
            update={"zones_geojson": res.zones_geojson.model_copy(update={"features": filtered})}
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/hexes",
    response_model=CatchmentResponse,
    tags=["Simulation"],
    summary="Get baseline H3 hex grid simulation",
    operation_id="get_baseline_hexes",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def get_baseline_hexes(
    slug: str,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        parsed_bbox = parse_bbox(bbox)
        req = SimulationRequest()
        res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=CatchmentResponse,
            compute=lambda: engine.simulate(slug, req, workspace_id=workspace_id),
        )
        if parsed_bbox is None and limit is None:
            return res
        return res.model_copy(update={"hexes": filter_hexes_by_bbox(res.hexes, parsed_bbox, limit=limit)})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/simulate",
    response_model=CatchmentResponse,
    tags=["Simulation"],
    summary="Simulate H3 hex grid flood response",
    operation_id="simulate_catchment_hexes",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def simulate_catchment(
    slug: str,
    req: SimulationRequest,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        parsed_bbox = parse_bbox(bbox)
        res = await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=CatchmentResponse,
            compute=lambda: engine.simulate(slug, req, workspace_id=workspace_id),
        )
        if parsed_bbox is None and limit is None:
            return res
        return res.model_copy(update={"hexes": filter_hexes_by_bbox(res.hexes, parsed_bbox, limit=limit)})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/hexes/{h3_id}",
    response_model=HexFeature,
    tags=["Simulation"],
    summary="Get baseline profile for a single H3 cell",
    operation_id="get_hex_profile",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def get_hex_profile(
    slug: str,
    h3_id: str,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload={"operation": "hex_profile_baseline", "h3_id": h3_id},
            response_model=HexFeature,
            compute=lambda: engine.get_hex_profile(slug, h3_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None
    except KeyError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND_DETAIL) from None


@router.get(
    "/{slug}/drains",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get primary drains GeoJSON overlay",
    operation_id="get_drains_overlay",
)
def get_drains_overlay(
    slug: str,
    response: Response,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return _apply_overlay_bbox(engine.get_drains_geojson(slug), bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/parks",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get parks and green detention GeoJSON overlay",
    operation_id="get_parks_overlay",
)
def get_parks_overlay(
    slug: str,
    response: Response,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return _apply_overlay_bbox(engine.get_parks_geojson(slug), bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/underpasses",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get vulnerable underpasses GeoJSON overlay",
    operation_id="get_underpasses_overlay",
)
def get_underpasses_overlay(
    slug: str,
    response: Response,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return _apply_overlay_bbox(engine.get_underpasses_geojson(slug), bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/micro",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get street-scale micro-drains GeoJSON overlay",
    operation_id="get_micro_drains_overlay",
)
@router.get(
    "/{slug}/micro-drains",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get street-scale micro-drains GeoJSON overlay (deprecated; use GET /{slug}/micro)",
    operation_id="get_micro_drains_overlay_legacy",
    deprecated=True,
)
def get_micro_drains_overlay(
    slug: str,
    response: Response,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return _apply_overlay_bbox(engine.get_micro_drains_geojson(slug), bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/sar",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get Sentinel-1 SAR observed flood mask GeoJSON",
    operation_id="get_sar_flood_mask_overlay",
)
@router.get(
    "/{slug}/sar-flood-mask",
    response_model=GeoJSONFeatureCollection,
    tags=["Overlays"],
    summary="Get Sentinel-1 SAR flood mask GeoJSON (deprecated; use GET /{slug}/sar)",
    operation_id="get_sar_flood_mask_overlay_legacy",
    deprecated=True,
)
def get_sar_flood_mask_overlay(
    slug: str,
    response: Response,
    bbox: str | None = Query(default=None),
    limit: int | None = Query(default=None, ge=1, le=5000),
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return _apply_overlay_bbox(engine.get_sar_flood_mask_geojson(slug), bbox, limit=limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/flows",
    response_model=FlowPathsResponse,
    tags=["Overlays"],
    summary="Get hydrological flow accumulation paths",
    operation_id="get_catchment_flow_paths",
)
@router.get(
    "/{slug}/flow-paths",
    response_model=FlowPathsResponse,
    tags=["Overlays"],
    summary="Get hydrological flow paths (deprecated; use GET /{slug}/flows)",
    operation_id="get_catchment_flow_paths_legacy",
    deprecated=True,
)
def get_flow_paths(
    slug: str,
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    try:
        response.headers["Cache-Control"] = _OVERLAY_CACHE_HEADER
        return engine.get_flow_paths(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.get(
    "/{slug}/zones/{zone_id}/terrain",
    response_model=TerrainPatchResponse,
    tags=["Simulation"],
    summary="Get local elevation terrain patch for a flood zone",
    operation_id="get_zone_terrain_patch",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.get(
    "/{slug}/zones/{zone_id}/terrain-patch",
    response_model=TerrainPatchResponse,
    tags=["Simulation"],
    summary="Get local elevation terrain patch (deprecated; use GET /{slug}/zones/{zone_id}/terrain)",
    operation_id="get_zone_terrain_patch_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_zone_terrain_patch(
    slug: str,
    zone_id: str,
    engine: CatchmentEngine = Depends(get_engine),
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.get_terrain_patch(slug, zone_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None
    except KeyError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND_DETAIL) from None




@router.post(
    "/{slug}/zones/{zone_id}/sim-2d",
    response_model=Simulate2DResponse,
    tags=["Simulation"],
    summary="Run 2D shallow-water physics simulation for a zone",
    operation_id="simulate_zone_2d",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/{slug}/zones/{zone_id}/simulate-2d",
    response_model=Simulate2DResponse,
    tags=["Simulation"],
    summary="Run 2D shallow-water simulation (deprecated; use POST /{slug}/zones/{zone_id}/sim-2d)",
    operation_id="simulate_zone_2d_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def simulate_zone_2d_route(
    slug: str,
    zone_id: str,
    req: Simulate2DRequest,
    engine: CatchmentEngine = Depends(get_engine),
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.simulate_zone_2d(slug, zone_id, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None
    except KeyError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND_DETAIL) from None


@router.post(
    "/street/depth-flood",
    response_model=StreetDepthResponse,
    tags=["Street"],
    summary="Estimate street-level flood depth overlay (deprecated; use POST /v1/street/depth-flood)",
    operation_id="estimate_street_depth_flood_legacy",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_street_depth_flood(
    req: StreetDepthRequest,
    _workspace_id: str = Depends(get_workspace_id),
):
    return estimate_street_depth_flood(req, _workspace_id)


@router.get(
    "/{slug}/inspect",
    response_model=LocationInspectionResponse,
    tags=["Simulation"],
    summary="Inspect flood hazard and drainage context at any coordinate",
    operation_id="inspect_catchment_location",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def inspect_location_route(
    slug: str,
    lat: float = Query(ge=-90.0, le=90.0),
    lng: float = Query(ge=-180.0, le=180.0),
    rainfall_mm_hr: float = Query(default=60.0, ge=10.0, le=150.0),
    projection_years: int = Query(default=0, ge=0, le=10),
    nbs_pct: float = Query(default=0.0, ge=0.0, le=40.0),
    park_detention: bool = Query(default=False),
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.inspect_location(
            slug,
            lat,
            lng,
            rainfall_mm_hr=rainfall_mm_hr,
            projection_years=projection_years,
            nbs_impervious_reduction_pct=nbs_pct,
            park_detention_enabled=park_detention,
            workspace_id=workspace_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        logger.warning("Catchment data asset unavailable for slug=%s: %s", slug, exc)
        raise HTTPException(status_code=503, detail=_DATA_UNAVAILABLE_DETAIL) from None


@router.post(
    "/{slug}/zones/{zone_id}/brief",
    response_model=ZoneBriefResponse,
    tags=["Briefs"],
    summary="Generate an executive engineering brief for a zone",
    operation_id="create_zone_brief",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_zone_brief(
    slug: str,
    zone_id: str,
    req: ZoneBriefRequest,
    engine: CatchmentEngine = Depends(get_engine),
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.generate_zone_brief(slug, zone_id, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except KeyError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND_DETAIL) from None
    except BriefUnavailableError:
        logger.warning("Zone brief synthesis providers failed for '%s' zone '%s'", slug, zone_id)
        raise HTTPException(
            status_code=503,
            detail="Brief is not available due to server-side error",
        )


@router.post(
    "/{slug}/zones/{zone_id}/brief/pdf",
    tags=["Briefs"],
    summary="Export a zone engineering brief as PDF",
    operation_id="export_zone_brief_pdf",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_zone_brief_pdf(
    slug: str,
    zone_id: str,
    brief: ZoneBriefResponse,
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        if brief.catchment_slug != slug or brief.zone_id != zone_id:
            raise HTTPException(
                status_code=400,
                detail="Brief identity does not match the requested export path.",
            )
        pdf_bytes = render_zone_brief_pdf(brief)
        safe_zone_id = _SAFE_FILENAME_RE.sub("_", brief.zone_id).strip("_") or "zone"
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": (
                    f'attachment; filename="DrainScope_{safe_zone_id}_Brief.pdf"'
                )
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except KeyError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND_DETAIL) from None
