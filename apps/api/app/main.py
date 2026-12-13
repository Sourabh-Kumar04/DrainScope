import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.dependencies import get_engine
from app.routers.catchments import router as catchments_router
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


app = FastAPI(title=settings.app_name, version=settings.app_version, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


@app.middleware("http")
async def timing_middleware(request: Request, call_next):
    t0 = time.perf_counter()
    response = await call_next(request)
    ms = (time.perf_counter() - t0) * 1000
    response.headers["X-Process-Time-Ms"] = f"{ms:.1f}"
    logger.info("method=%s path=%s status=%s latency_ms=%.1f", request.method, request.url.path, response.status_code, ms)
    return response


@app.get("/health", response_model=HealthResponse, tags=["System"])
def health():
    engine = get_engine()
    catchments = [c.slug for c in engine.list_catchments()]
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


app.include_router(catchments_router)
app.include_router(workspaces_router)
