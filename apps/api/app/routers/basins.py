# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
from fastapi import APIRouter, Depends
from fastapi.responses import Response

from app.dependencies import get_engine
from app.schemas import BasinRegistryEntry
from app.services.simulation import CatchmentEngine

router = APIRouter(prefix="/v1/basins", tags=["Basins"])


@router.get(
    "",
    response_model=list[BasinRegistryEntry],
    summary="List registered river basins",
    operation_id="list_basins",
)
def list_basins(
    response: Response,
    engine: CatchmentEngine = Depends(get_engine),
):
    response.headers["Cache-Control"] = "public, max-age=300"
    return engine.list_basin_registry()
