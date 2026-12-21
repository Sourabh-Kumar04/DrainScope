# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
# Multi-tenant workspace scenario persistence endpoints.

from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel

from app.dependencies import (
    WorkspacePrincipal,
    authorize_workspace_path,
    enforce_workspace_rate_limit,
    get_engine,
    get_workspace_principal,
)
from app.schemas import BasinRegistryEntry, SavedScenario, SavedScenarioCreate
from app.services.scenario_store import ScenarioStore
from app.services.simulation import CatchmentEngine

router = APIRouter(prefix="/v1/workspaces", tags=["Workspaces"])


class ScenarioDeleteResponse(BaseModel):
    deleted: bool
    id: str


@lru_cache
def get_scenario_store() -> ScenarioStore:
    return ScenarioStore()


@router.get(
    "/basins/registry",
    response_model=list[BasinRegistryEntry],
    summary="List basin registry (deprecated; use GET /v1/basins)",
    operation_id="get_workspace_basin_registry_legacy",
    deprecated=True,
)
def get_basin_registry(response: Response, engine: CatchmentEngine = Depends(get_engine)):
    response.headers["Cache-Control"] = "public, max-age=300"
    return engine.list_basin_registry()


@router.get(
    "/{workspace_id}/scenarios",
    response_model=list[SavedScenario],
    summary="List saved workspace scenarios",
    operation_id="list_workspace_scenarios",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def list_workspace_scenarios(
    workspace_id: str,
    response: Response,
    catchment_slug: str | None = Query(default=None),
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
):
    try:
        response.headers["Cache-Control"] = "private, no-store"
        authorized_workspace = authorize_workspace_path(workspace_id, principal)
        return get_scenario_store().list_scenarios(authorized_workspace, catchment_slug=catchment_slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post(
    "/{workspace_id}/scenarios",
    response_model=SavedScenario,
    summary="Create a saved workspace scenario",
    operation_id="create_workspace_scenario",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def create_workspace_scenario(
    workspace_id: str,
    req: SavedScenarioCreate,
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
):
    try:
        authorized_workspace = authorize_workspace_path(workspace_id, principal)
        return get_scenario_store().create_scenario(authorized_workspace, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete(
    "/{workspace_id}/scenarios/{scenario_id}",
    response_model=ScenarioDeleteResponse,
    summary="Delete a saved workspace scenario",
    operation_id="delete_workspace_scenario",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def delete_workspace_scenario(
    workspace_id: str,
    scenario_id: str,
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
):
    try:
        authorized_workspace = authorize_workspace_path(workspace_id, principal)
        deleted = get_scenario_store().delete_scenario(authorized_workspace, scenario_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
        return {"deleted": True, "id": scenario_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
