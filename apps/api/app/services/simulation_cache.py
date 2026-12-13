"""Redis response cache for deterministic, workspace-scoped simulations."""

import asyncio
import hashlib
import json
import logging
import secrets
import time
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path
from typing import TypeVar

from pydantic import BaseModel
from redis.exceptions import RedisError
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.services.rate_limiter import get_redis_client
from app.services.simulation import CatchmentEngine

logger = logging.getLogger(__name__)
ResponseModel = TypeVar("ResponseModel", bound=BaseModel)
_REFRESH_LOCK_SECONDS = 60
_REFRESH_WAIT_SECONDS = 2.0
_REFRESH_POLL_SECONDS = 0.1
_COMPARE_AND_DELETE_SCRIPT = """
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
"""


@lru_cache(maxsize=256)
def _file_digest(path: str, modified_ns: int, size: int) -> str:
    """Hash each artifact once per worker and refresh it when its stat changes."""
    del modified_ns, size  # These values are part of the cache key.
    digest = hashlib.sha256()
    with Path(path).open("rb") as source:
        for block in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _artifact_fingerprint(engine: CatchmentEngine, slug: str) -> str:
    config_paths = [
        engine.data_dir.parent.parent / "configs" / f"{slug}.json",
        engine.data_dir / f"{slug}_config.json",
    ]
    candidates = [
        engine.data_dir / f"{slug}_h3_scores.parquet",
        engine.data_dir / f"{slug}_h3_scores.geojson",
        engine.data_dir / f"{slug}_waterlogging_zones.geojson",
        engine.data_dir / f"{slug}_drains.geojson",
        engine.data_dir / f"{slug}_parks.geojson",
        engine.data_dir / f"{slug}_underpasses.geojson",
        engine.data_dir / f"{slug}_provenance.json",
        *config_paths,
        Path(__file__).with_name("simulation.py"),
        Path(__file__).with_name("spatial.py"),
        Path(__file__),
        Path(__file__).parent.parent / "schemas.py",
        Path(__file__).resolve().parents[2] / "pyproject.toml",
        Path(__file__).resolve().parents[2] / "uv.lock",
    ]
    for config_path in config_paths:
        try:
            config = json.loads(config_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        boundary_filename = config.get("catchment_boundary_filename")
        if isinstance(boundary_filename, str) and Path(boundary_filename).name == boundary_filename:
            candidates.append(engine.data_dir / boundary_filename)
    signatures = []
    for path in sorted(set(candidates)):
        if not path.is_file():
            continue
        stat = path.stat()
        digest = _file_digest(str(path.resolve()), stat.st_mtime_ns, stat.st_size)
        signatures.append((str(path.resolve()), digest))
    return hashlib.sha256(json.dumps(signatures, separators=(",", ":")).encode()).hexdigest()


@lru_cache(maxsize=64)
def _response_schema_fingerprint(response_model: type[BaseModel]) -> str:
    """Avoid rebuilding stable Pydantic schemas on every cache lookup."""
    schema = response_model.model_json_schema()
    canonical = json.dumps(schema, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(canonical.encode()).hexdigest()


def _canonical_parameters(request_payload: dict) -> dict:
    """Collapse equivalent legacy rainfall and set-like target-ID forms."""
    parameters = dict(request_payload)
    if parameters.get("rainfall_mm_hr") is not None:
        # `_resolve_rainfall` always lets continuous rainfall override this field.
        parameters["storm_return_period"] = None
    for key in ("target_h3_ids", "target_zone_ids"):
        values = parameters.get(key)
        if values is not None:
            # Both simulation methods treat these IDs as membership sets.
            parameters[key] = sorted(set(values)) or None
    return parameters


async def _read_cached_simulation(
    *,
    client,
    redis_key: str,
    max_response_bytes: int,
    response_model: type[ResponseModel],
    slug: str,
) -> ResponseModel | None:
    cached = await client.get(redis_key)
    if cached is None:
        return None
    try:
        if len(cached.encode("utf-8")) > max_response_bytes:
            raise ValueError("cached_response_exceeds_size_limit")
        result = response_model.model_validate_json(cached)
    except (ValueError, TypeError) as exc:
        logger.warning("Simulation cache entry was invalid (%s)", type(exc).__name__)
        await client.eval(_COMPARE_AND_DELETE_SCRIPT, 1, redis_key, cached)
        return None
    logger.info("Simulation response cache hit catchment=%s", slug)
    return result


async def _compute_and_cache_simulation(
    *,
    client,
    redis_key: str,
    ttl: int,
    max_response_bytes: int,
    compute: Callable[[], ResponseModel],
    slug: str,
) -> ResponseModel:
    result = await run_in_threadpool(compute)
    serialized_result = result.model_dump_json()
    if len(serialized_result.encode("utf-8")) > max_response_bytes:
        logger.info(
            "Simulation response cache skipped oversized result catchment=%s",
            slug,
        )
        return result
    try:
        await client.set(redis_key, serialized_result, ex=ttl)
    except RedisError as exc:
        logger.warning("Simulation cache write failed (%s)", type(exc).__name__)
    return result


async def get_or_compute_simulation(
    *,
    engine: CatchmentEngine,
    slug: str,
    workspace_id: str,
    request_payload: dict,
    response_model: type[ResponseModel],
    compute: Callable[[], ResponseModel],
) -> ResponseModel:
    """Use shared Redis when configured; preserve service by bypassing cache errors."""
    settings = get_settings()
    redis_url = settings.rate_limit_redis_url
    ttl = settings.simulation_cache_ttl_seconds
    max_response_bytes = settings.simulation_cache_max_response_bytes
    if not redis_url or ttl == 0 or max_response_bytes == 0:
        return await run_in_threadpool(compute)

    try:
        artifact_fingerprint = await asyncio.to_thread(
            _artifact_fingerprint, engine, slug
        )
    except OSError as exc:
        logger.warning("Simulation cache fingerprint failed (%s)", type(exc).__name__)
        return await run_in_threadpool(compute)

    identity = {
        "cache_schema": 1,
        "application_version": settings.app_version,
        "artifact_fingerprint": artifact_fingerprint,
        "response_schema": _response_schema_fingerprint(response_model),
        "catchment": slug,
        "workspace_policy": workspace_id,
        "parameters": _canonical_parameters(request_payload),
    }
    canonical = json.dumps(identity, sort_keys=True, separators=(",", ":"))
    redis_key = f"drainscope:simulation:v1:{hashlib.sha256(canonical.encode()).hexdigest()}"
    client = get_redis_client(redis_url)
    try:
        cached = await _read_cached_simulation(
            client=client,
            redis_key=redis_key,
            max_response_bytes=max_response_bytes,
            response_model=response_model,
            slug=slug,
        )
    except RedisError as exc:
        logger.warning("Simulation cache read failed (%s)", type(exc).__name__)
        return await run_in_threadpool(compute)
    if cached is not None:
        return cached

    logger.info("Simulation response cache miss catchment=%s", slug)
    lock_key = f"{redis_key}:refresh"
    lock_token = secrets.token_hex(16)
    try:
        lock_acquired = await client.set(
            lock_key,
            lock_token,
            nx=True,
            ex=_REFRESH_LOCK_SECONDS,
        )
    except RedisError as exc:
        logger.warning("Simulation refresh lock failed (%s)", type(exc).__name__)
        return await run_in_threadpool(compute)

    if not lock_acquired:
        deadline = time.monotonic() + _REFRESH_WAIT_SECONDS
        while time.monotonic() < deadline:
            await asyncio.sleep(_REFRESH_POLL_SECONDS)
            try:
                cached = await _read_cached_simulation(
                    client=client,
                    redis_key=redis_key,
                    max_response_bytes=max_response_bytes,
                    response_model=response_model,
                    slug=slug,
                )
            except RedisError as exc:
                logger.warning("Simulation cache wait failed (%s)", type(exc).__name__)
                break
            if cached is not None:
                return cached
        logger.warning(
            "Simulation refresh wait expired catchment=%s; computing independently",
            slug,
        )
        return await _compute_and_cache_simulation(
            client=client,
            redis_key=redis_key,
            ttl=ttl,
            max_response_bytes=max_response_bytes,
            compute=compute,
            slug=slug,
        )

    try:
        try:
            cached = await _read_cached_simulation(
                client=client,
                redis_key=redis_key,
                max_response_bytes=max_response_bytes,
                response_model=response_model,
                slug=slug,
            )
        except RedisError as exc:
            logger.warning(
                "Simulation cache recheck failed (%s); computing independently",
                type(exc).__name__,
            )
            return await run_in_threadpool(compute)
        if cached is not None:
            return cached
        return await _compute_and_cache_simulation(
            client=client,
            redis_key=redis_key,
            ttl=ttl,
            max_response_bytes=max_response_bytes,
            compute=compute,
            slug=slug,
        )
    finally:
        try:
            await client.eval(_COMPARE_AND_DELETE_SCRIPT, 1, lock_key, lock_token)
        except RedisError as exc:
            logger.warning("Simulation refresh lock release failed (%s)", type(exc).__name__)
