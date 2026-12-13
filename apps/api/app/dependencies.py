# FastAPI dependencies are declared in parameter defaults by design.
# ruff: noqa: B008
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import jwt
from fastapi import Depends, HTTPException, Response, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jwt import PyJWKClient

from app.config import get_settings
from app.services.rate_limiter import (
    RedisError,
    consume_workspace_request,
    rate_limit_headers,
)
from app.services.scenario_store import validate_workspace_id
from app.services.simulation import CatchmentEngine

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass(frozen=True)
class WorkspacePrincipal:
    subject: str
    workspace_id: str


@lru_cache(maxsize=8)
def _jwks_client(jwks_url: str) -> PyJWKClient:
    return PyJWKClient(jwks_url, timeout=5)


def get_workspace_principal(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> WorkspacePrincipal:
    settings = get_settings()
    oidc_configured = bool(
        settings.oidc_issuer and settings.oidc_audience and settings.oidc_jwks_url
    )

    if not oidc_configured:
        if settings.app_env.lower() in {"development", "dev", "test"}:
            return WorkspacePrincipal(
                subject="local-development", workspace_id="default"
            )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="OIDC authentication is not configured for this deployment.",
        )

    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="A valid access token is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    try:
        signing_key = _jwks_client(settings.oidc_jwks_url).get_signing_key_from_jwt(
            credentials.credentials
        )
        claims = jwt.decode(
            credentials.credentials,
            signing_key.key,
            algorithms=["RS256", "ES256"],
            audience=settings.oidc_audience,
            issuer=settings.oidc_issuer,
            options={"require": ["exp", "iat", "sub"]},
        )
        subject = claims.get("sub")
        workspace_claim = claims.get(settings.oidc_workspace_claim)
        if not isinstance(subject, str) or not subject:
            raise jwt.InvalidTokenError("Token is missing a subject.")
        if not isinstance(workspace_claim, str) or not workspace_claim:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Access token must include the '{settings.oidc_workspace_claim}' "
                    "workspace claim."
                ),
            )
        workspace_id = validate_workspace_id(workspace_claim)
    except HTTPException:
        raise
    except (jwt.InvalidTokenError, jwt.PyJWKClientError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Access token is invalid or expired.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    return WorkspacePrincipal(subject=subject, workspace_id=workspace_id)


def authorize_workspace_path(workspace_path: str, principal: WorkspacePrincipal) -> str:
    try:
        requested_workspace = validate_workspace_id(workspace_path)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)
        ) from exc
    if requested_workspace != principal.workspace_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail="Workspace access denied."
        )
    return principal.workspace_id


def _resolve_data_dir() -> Path:
    api_root = Path(__file__).resolve().parents[1]
    raw_candidates = [
        os.environ.get("DRAINSCOPE_DATA_DIR", "").strip(),
        str(get_settings().gis_data_dir),
    ]
    candidates: list[Path] = []
    for raw in raw_candidates:
        if not raw:
            continue
        p = Path(raw)
        if p.is_absolute():
            candidates.append(p)
        else:
            candidates.append(api_root / p)
            candidates.append(p.resolve())

    candidates.extend(
        [
            api_root / "data",
            api_root.parent.parent / "packages" / "gis-pipeline" / "data" / "out",
        ]
    )

    for cand in candidates:
        if cand.exists() and any(cand.glob("*_waterlogging_zones.geojson")):
            return cand
    return Path(get_settings().gis_data_dir)


@lru_cache
def get_engine() -> CatchmentEngine:
    return CatchmentEngine(data_dir=_resolve_data_dir())


def get_workspace_id(
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
) -> str:
    """Return the workspace from a verified OIDC claim, or the local dev workspace."""
    return principal.workspace_id


async def enforce_workspace_rate_limit(
    response: Response,
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
) -> None:
    """Apply one atomic, shared sliding-window budget per verified workspace."""
    settings = get_settings()
    if settings.app_env.lower() in {"development", "dev", "test"}:
        return
    if not settings.rate_limit_redis_url:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Shared rate limiting is not configured for this deployment.",
        )
    try:
        count, ttl_ms = await consume_workspace_request(
            settings.rate_limit_redis_url,
            principal.workspace_id,
            settings.rate_limit_requests_per_window,
            settings.rate_limit_window_seconds,
        )
    except RedisError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Shared rate limiting is temporarily unavailable.",
        ) from exc

    headers = rate_limit_headers(
        count, ttl_ms, settings.rate_limit_requests_per_window
    )
    if count > settings.rate_limit_requests_per_window:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Workspace request limit exceeded. Retry after the current window.",
            headers={**headers, "Retry-After": headers["RateLimit-Reset"]},
        )
    response.headers.update(headers)


def get_incident_reviewer(
    principal: WorkspacePrincipal = Depends(get_workspace_principal),
) -> WorkspacePrincipal:
    """Allow only explicitly configured subjects to moderate field reports."""
    settings = get_settings()
    if settings.app_env.lower() in {"development", "dev", "test"}:
        return principal
    reviewers = settings.incident_reviewer_subject_list
    if not reviewers:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Field incident review is not configured for this deployment.",
        )
    if principal.subject not in reviewers:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Incident review permission is required.",
        )
    return principal
