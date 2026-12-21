import json
import logging

from fastapi import APIRouter, Depends, HTTPException

from app.dependencies import enforce_workspace_rate_limit, get_workspace_id
from app.schemas import StreetDepthRequest, StreetDepthResponse
from app.services.street_depth import compute_street_depth_flood_assets

router = APIRouter(prefix="/v1/street", tags=["Street"])
logger = logging.getLogger(__name__)


@router.post(
    "/depth",
    response_model=StreetDepthResponse,
    summary="Estimate street-level flood depth overlay from imagery",
    operation_id="estimate_street_depth_flood",
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
@router.post(
    "/depth-flood",
    response_model=StreetDepthResponse,
    summary="Estimate street-level flood depth overlay (deprecated; use POST /v1/street/depth)",
    operation_id="estimate_street_depth_flood_compat",
    deprecated=True,
    dependencies=[Depends(enforce_workspace_rate_limit)],
)
def estimate_street_depth_flood(
    req: StreetDepthRequest,
    _workspace_id: str = Depends(get_workspace_id),
):
    """Run depth estimation and flood-mask synthesis for a street-level image."""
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
        logger.warning("Street depth request failed (%s)", type(exc).__name__)
        raise HTTPException(
            status_code=502,
            detail="Unable to retrieve or process the requested street image.",
        ) from None
