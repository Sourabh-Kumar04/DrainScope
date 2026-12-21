import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.config import get_settings
from app.dependencies import get_engine
from app.routers.basins import router as basins_router
from app.routers.catchments import router as catchments_router
from app.routers.insights import router as insights_router
from app.routers.street import router as street_router
from app.routers.workspaces import get_scenario_store
from app.routers.workspaces import router as workspaces_router
from app.schemas import HealthResponse, ReadinessResponse
from app.services.rate_limiter import (
    RedisError,
    close_rate_limit_store,
    ping_rate_limit_store,
)

settings = get_settings()
logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s %(message)s")
logger = logging.getLogger("drainscope.api")

@asynccontextmanager
async def lifespan(_app: FastAPI):
    is_production = settings.app_env.lower() not in {"development", "dev", "test"}
    try:
        if is_production:
            get_scenario_store()
            if not settings.rate_limit_redis_url:
                raise RuntimeError(
                    "RATE_LIMIT_REDIS_URL must configure shared production rate limiting."
                )
            try:
                await ping_rate_limit_store(settings.rate_limit_redis_url)
            except RedisError as exc:
                raise RuntimeError(
                    "The configured shared rate-limit Redis store is unavailable."
                ) from exc
        yield
    finally:
        if settings.rate_limit_redis_url:
            await close_rate_limit_store(settings.rate_limit_redis_url)


OPENAPI_TAGS = [
    {"name": "System", "description": "Health and readiness probes."},
    {"name": "Basins", "description": "River basin registry metadata."},
    {"name": "Catchments", "description": "Catchment metadata, boundary, validation, methodology, and forecasts."},
    {"name": "Simulation", "description": "Organic zone, H3 grid, portfolio screening, 2D shallow-water, and point inspection."},
    {"name": "Overlays", "description": "GeoJSON infrastructure, park detention, SAR flood mask, and flow-path layers."},
    {"name": "Incidents", "description": "Field flood incident reporting, review queues, and verified incident overlays."},
    {"name": "Briefs", "description": "Executive engineering briefs and PDF exports."},
    {"name": "Street", "description": "Street-level depth and flood-mask synthesis."},
    {"name": "Workspaces", "description": "Tenant-scoped saved simulation scenarios."},
]

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
    openapi_tags=OPENAPI_TAGS,
)

app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
    expose_headers=[
        "X-Process-Time-Ms",
        "RateLimit-Limit",
        "RateLimit-Remaining",
        "RateLimit-Reset",
        "Retry-After",
    ],
)


@app.middleware("http")
async def timing_middleware(request: Request, call_next):
    t0 = time.perf_counter()
    response = await call_next(request)
    ms = (time.perf_counter() - t0) * 1000
    response.headers["X-Process-Time-Ms"] = f"{ms:.1f}"
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    if settings.app_env.lower() not in {"development", "dev", "test"}:
        response.headers.setdefault(
            "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
        )
    logger.info("method=%s path=%s status=%s latency_ms=%.1f", request.method, request.url.path, response.status_code, ms)
    return response


@app.get("/health", response_model=HealthResponse, tags=["System"])
def health():
    try:
        catchments = [c.slug for c in get_engine().list_catchments()]
    except Exception as exc:  # noqa: BLE001 - health probe reports degraded instead of 500.
        logger.warning("Health check failed error=%s", type(exc).__name__)
        catchments = []
    return HealthResponse(
        status="ok" if catchments else "degraded",
        version=settings.app_version,
        available_catchments=catchments,
    )


@app.get("/ready", response_model=ReadinessResponse, tags=["System"])
async def readiness(response: Response):
    """Report whether this instance can serve its configured data and workspace APIs."""
    dependencies: dict[str, str] = {}
    try:
        catchments = [catchment.slug for catchment in get_engine().list_catchments()]
        dependencies["gis_assets"] = "ready" if catchments else "unavailable"
    except Exception as exc:  # noqa: BLE001 - readiness reports failed dependencies instead of a probe 500.
        logger.warning("Readiness check failed dependency=gis_assets error=%s", type(exc).__name__)
        catchments = []
        dependencies["gis_assets"] = "unavailable"

    try:
        get_scenario_store().check_connection()
        dependencies["workspace_store"] = "ready"
    except Exception as exc:  # noqa: BLE001 - database driver/configuration failures mean this instance is not ready.
        logger.warning("Readiness check failed dependency=workspace_store error=%s", type(exc).__name__)
        dependencies["workspace_store"] = "unavailable"

    redis_required = settings.app_env.lower() not in {"development", "dev", "test"}
    if settings.rate_limit_redis_url:
        try:
            await ping_rate_limit_store(settings.rate_limit_redis_url)
            dependencies["rate_limit_store"] = "ready"
        except RedisError as exc:
            logger.warning("Readiness check failed dependency=rate_limit_store error=%s", type(exc).__name__)
            dependencies["rate_limit_store"] = "unavailable"
    else:
        dependencies["rate_limit_store"] = "unavailable" if redis_required else "not_required"

    ready = all(
        state in {"ready", "not_required"} for state in dependencies.values()
    )
    if not ready:
        response.status_code = 503
    return ReadinessResponse(
        status="ready" if ready else "not_ready",
        version=settings.app_version,
        available_catchments=catchments,
        dependencies=dependencies,
    )


app.include_router(basins_router)
app.include_router(catchments_router)
app.include_router(insights_router)
app.include_router(street_router)
app.include_router(workspaces_router)
