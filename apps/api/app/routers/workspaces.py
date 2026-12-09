# Multi-tenant workspace scenario persistence endpoints.

from functools import lru_cache
from fastapi import APIRouter, HTTPException, Query
from app.dependencies import get_engine
from app.schemas import BasinRegistryEntry, SavedScenario, SavedScenarioCreate
from app.services.scenario_store import ScenarioStore

router = APIRouter(prefix="/v1/workspaces", tags=["Workspaces"])


@lru_cache
def get_scenario_store() -> ScenarioStore:
    return ScenarioStore()


@router.get("/basins/registry", response_model=list[BasinRegistryEntry])
def get_basin_registry():
    return get_engine().list_basin_registry()


@router.get("/{workspace_id}/scenarios", response_model=list[SavedScenario])
def list_workspace_scenarios(
    workspace_id: str,
    catchment_slug: str | None = Query(default=None),
):
    try:
        return get_scenario_store().list_scenarios(workspace_id, catchment_slug=catchment_slug)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/{workspace_id}/scenarios", response_model=SavedScenario)
def create_workspace_scenario(
    workspace_id: str,
    req: SavedScenarioCreate,
):
    try:
        return get_scenario_store().create_scenario(workspace_id, req)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.delete("/{workspace_id}/scenarios/{scenario_id}")
def delete_workspace_scenario(
    workspace_id: str,
    scenario_id: str,
):
    try:
        deleted = get_scenario_store().delete_scenario(workspace_id, scenario_id)
        if not deleted:
            raise HTTPException(status_code=404, detail=f"Scenario '{scenario_id}' not found")
        return {"deleted": True, "id": scenario_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
