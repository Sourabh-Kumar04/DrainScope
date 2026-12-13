# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
import json
import logging

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response

from app.dependencies import (
    WorkspacePrincipal,
    enforce_workspace_rate_limit,
    get_engine,
    get_incident_reviewer,
    get_workspace_id,
    get_workspace_principal,
)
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
    MethodologyReport,
    OrganicZonesResponse,
    PortfolioScreenResponse,
    ScreenRequest,
    SimulationRequest,
    StreetDepthRequest,
    StreetDepthResponse,
    TerrainPatchResponse,
    ValidationReport,
    ZoneBriefRequest,
    ZoneBriefResponse,
)
from app.services.forecast_cache import get_shared_forecast
from app.services.pdf_brief import render_zone_brief_pdf
from app.services.simulation import CatchmentEngine
from app.services.simulation_cache import get_or_compute_simulation
from app.services.street_depth import compute_street_depth_flood_assets

router = APIRouter(prefix="/v1/catchments", tags=["Catchments"])
logger = logging.getLogger(__name__)


@router.get("", response_model=list[CatchmentMeta])
def list_catchments(engine: CatchmentEngine = Depends(get_engine)):
    return engine.list_catchments()


@router.get("/{slug}/validation", response_model=ValidationReport)
def get_validation(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_validation_report(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get("/{slug}/methodology", response_model=MethodologyReport)
def get_methodology(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_methodology_report(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get("/{slug}/data-sources", response_model=list[BriefCitation])
def get_data_sources(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_data_sources(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/{slug}/boundary", response_model=GeoJSONFeatureCollection)
def get_catchment_boundary(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_boundary_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/{slug}/forecast", response_model=CatchmentForecastResponse)
async def get_catchment_forecast_route(
    slug: str, engine: CatchmentEngine = Depends(get_engine)
):
    try:
        return await get_shared_forecast(slug, lambda: engine.get_forecast(slug))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get(
    "/{slug}/ablation",
    response_model=AblationReport,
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


@router.post(
    "/{slug}/calibrate",
    response_model=CalibrateWeightsResponse,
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
        raise HTTPException(status_code=503, detail=str(exc))


@router.post(
    "/{slug}/incidents/report",
    response_model=FieldIncidentRecord,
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
        raise HTTPException(status_code=503, detail=str(exc))


@router.get(
    "/{slug}/incidents/reports",
    response_model=list[FieldIncidentRecord],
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


@router.post(
    "/{slug}/incidents/{report_id}/review",
    response_model=FieldIncidentRecord,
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


@router.get(
    "/{slug}/incidents",
    response_model=GeoJSONFeatureCollection,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_incidents_overlay(
    slug: str,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return engine.get_incidents_geojson(slug, workspace_id=workspace_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.post(
    "/{slug}/screen",
    response_model=PortfolioScreenResponse,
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
        raise HTTPException(status_code=503, detail=str(exc))


@router.post(
    "/{slug}/zones/simulate",
    response_model=OrganicZonesResponse,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def simulate_organic_zones(
    slug: str,
    req: SimulationRequest,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=OrganicZonesResponse,
            compute=lambda: engine.simulate_zones(slug, req, workspace_id=workspace_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get(
    "/{slug}/hexes",
    response_model=CatchmentResponse,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def get_baseline_hexes(
    slug: str,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        req = SimulationRequest()
        return await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=CatchmentResponse,
            compute=lambda: engine.simulate(slug, req, workspace_id=workspace_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.post(
    "/{slug}/simulate",
    response_model=CatchmentResponse,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
async def simulate_catchment(
    slug: str,
    req: SimulationRequest,
    engine: CatchmentEngine = Depends(get_engine),
    workspace_id: str = Depends(get_workspace_id),
):
    try:
        return await get_or_compute_simulation(
            engine=engine,
            slug=slug,
            workspace_id=workspace_id,
            request_payload=req.model_dump(mode="json"),
            response_model=CatchmentResponse,
            compute=lambda: engine.simulate(slug, req, workspace_id=workspace_id),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get(
    "/{slug}/hexes/{h3_id}",
    response_model=HexFeature,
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
        raise HTTPException(status_code=503, detail=str(exc))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/{slug}/drains", response_model=GeoJSONFeatureCollection)
def get_drains_overlay(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_drains_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/{slug}/parks", response_model=GeoJSONFeatureCollection)
def get_parks_overlay(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_parks_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/{slug}/underpasses", response_model=GeoJSONFeatureCollection)
def get_underpasses_overlay(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_underpasses_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/{slug}/micro-drains", response_model=GeoJSONFeatureCollection)
def get_micro_drains_overlay(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_micro_drains_geojson(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.get("/{slug}/flow-paths", response_model=FlowPathsResponse)
def get_flow_paths(slug: str, engine: CatchmentEngine = Depends(get_engine)):
    try:
        return engine.get_flow_paths(slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.get(
    "/{slug}/zones/{zone_id}/terrain-patch",
    response_model=TerrainPatchResponse,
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
        raise HTTPException(status_code=503, detail=str(exc))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post(
    "/street/depth-flood",
    response_model=StreetDepthResponse,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def get_street_depth_flood(
    req: StreetDepthRequest,
    _workspace_id: str = Depends(get_workspace_id),
):
    try:
        return compute_street_depth_flood_assets(req.image_id, req.access_token)
    except json.JSONDecodeError:
        logger.warning("Street depth provider returned invalid metadata")
        raise HTTPException(
            status_code=502,
            detail="Unable to retrieve or process the requested street image.",
        ) from None
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (OSError, KeyError, TypeError, RuntimeError) as exc:
        logger.warning(
            "Street depth request failed (%s)", type(exc).__name__
        )
        raise HTTPException(
            status_code=502,
            detail="Unable to retrieve or process the requested street image.",
        ) from None


@router.post(
    "/{slug}/zones/{zone_id}/brief",
    response_model=ZoneBriefResponse,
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
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post(
    "/{slug}/zones/{zone_id}/brief/pdf",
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
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": (
                    f'attachment; filename="DrainScope_{brief.zone_id}_Brief.pdf"'
                )
            },
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
