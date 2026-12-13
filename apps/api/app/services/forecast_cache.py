"""Shared Redis cache for provider forecasts with retrieval-age preservation."""

import asyncio
import datetime
import hashlib
import json
import logging
import secrets
import time
from collections.abc import Callable
from functools import lru_cache
from pathlib import Path

from redis.exceptions import RedisError
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.schemas import CatchmentForecastResponse
from app.services.rate_limiter import get_redis_client

logger = logging.getLogger(__name__)
_FORECAST_CODE = Path(__file__).with_name("forecast.py")
_FORECAST_CACHE_CODE = Path(__file__)
_FORECAST_TTL_SECONDS = 900
_FORECAST_RESPONSE_SCHEMA_FINGERPRINT = hashlib.sha256(
    json.dumps(
        CatchmentForecastResponse.model_json_schema(),
        sort_keys=True,
        separators=(",", ":"),
    ).encode()
).hexdigest()
_FORECAST_REFRESH_LOCK_SECONDS = 15
_FORECAST_REFRESH_WAIT_SECONDS = 5.25
_FORECAST_REFRESH_POLL_SECONDS = 0.15
_COMPARE_AND_DELETE_SCRIPT = """
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
"""


@lru_cache(maxsize=1)
def _forecast_code_digest(
    provider_modified_ns: int,
    provider_size: int,
    cache_modified_ns: int,
    cache_size: int,
) -> str:
    del provider_modified_ns, provider_size, cache_modified_ns, cache_size
    digest = hashlib.sha256()
    for path in (_FORECAST_CODE, _FORECAST_CACHE_CODE):
        digest.update(path.name.encode("utf-8"))
        digest.update(path.read_bytes())
    return digest.hexdigest()


def _retrieval_age_seconds(retrieved_at_utc: str) -> float:
    retrieved_at = datetime.datetime.fromisoformat(retrieved_at_utc)
    if retrieved_at.tzinfo is None:
        raise ValueError("Forecast retrieval timestamp must include a timezone.")
    age = (datetime.datetime.now(datetime.UTC) - retrieved_at).total_seconds()
    return max(0.0, age)


async def _read_cached_forecast(
    client,
    cache_key: str,
    effective_ttl: int,
    fallback_ttl: int,
    slug: str,
) -> CatchmentForecastResponse | None:
    payload = await client.get(cache_key)
    if payload is None:
        return None
    try:
        cached = CatchmentForecastResponse.model_validate_json(payload)
        age_seconds = _retrieval_age_seconds(cached.retrieved_at_utc)
        cache_ttl = (
            effective_ttl
            if cached.source == "open_meteo_live"
            else min(effective_ttl, fallback_ttl)
        )
        if age_seconds <= cache_ttl:
            logger.info("Forecast response cache hit catchment=%s", slug)
            return cached.model_copy(
                update={"cache_age_seconds": round(age_seconds, 1)}
            )
    except (ValueError, TypeError) as exc:
        logger.warning("Forecast cache entry was invalid (%s)", type(exc).__name__)
    await client.eval(_COMPARE_AND_DELETE_SCRIPT, 1, cache_key, payload)
    return None


async def get_shared_forecast(
    slug: str, fetch: Callable[[], CatchmentForecastResponse]
) -> CatchmentForecastResponse:
    """Share forecast results across replicas without resetting provider-data age."""
    settings = get_settings()
    redis_url = settings.rate_limit_redis_url
    shared_ttl = settings.forecast_shared_cache_ttl_seconds
    if not redis_url or shared_ttl == 0:
        return await run_in_threadpool(fetch)

    try:
        provider_stat = _FORECAST_CODE.stat()
        cache_stat = _FORECAST_CACHE_CODE.stat()
        code_digest = await asyncio.to_thread(
            _forecast_code_digest,
            provider_stat.st_mtime_ns,
            provider_stat.st_size,
            cache_stat.st_mtime_ns,
            cache_stat.st_size,
        )
    except OSError as exc:
        logger.warning("Forecast cache fingerprint failed (%s)", type(exc).__name__)
        return await run_in_threadpool(fetch)

    identity = {
        "cache_schema": 1,
        "app_version": settings.app_version,
        "response_schema": _FORECAST_RESPONSE_SCHEMA_FINGERPRINT,
        "provider_logic": code_digest,
        "catchment": slug,
    }
    cache_key = "drainscope:forecast:v1:" + hashlib.sha256(
        json.dumps(identity, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()
    client = get_redis_client(redis_url)
    effective_ttl = min(shared_ttl, _FORECAST_TTL_SECONDS)
    fallback_ttl = settings.forecast_fallback_cache_ttl_seconds
    try:
        cached = await _read_cached_forecast(
            client, cache_key, effective_ttl, fallback_ttl, slug
        )
    except RedisError as exc:
        logger.warning("Forecast cache read failed (%s)", type(exc).__name__)
        return await run_in_threadpool(fetch)
    if cached is not None:
        return cached

    logger.info("Forecast response cache miss catchment=%s", slug)
    lock_key = f"{cache_key}:refresh"
    lock_token = secrets.token_hex(16)
    try:
        lock_acquired = await client.set(
            lock_key,
            lock_token,
            nx=True,
            ex=_FORECAST_REFRESH_LOCK_SECONDS,
        )
    except RedisError as exc:
        logger.warning("Forecast refresh lock failed (%s)", type(exc).__name__)
        return await run_in_threadpool(fetch)

    if not lock_acquired:
        deadline = time.monotonic() + _FORECAST_REFRESH_WAIT_SECONDS
        while time.monotonic() < deadline:
            await asyncio.sleep(_FORECAST_REFRESH_POLL_SECONDS)
            try:
                cached = await _read_cached_forecast(
                    client, cache_key, effective_ttl, fallback_ttl, slug
                )
            except RedisError as exc:
                logger.warning("Forecast cache wait failed (%s)", type(exc).__name__)
                break
            if cached is not None:
                return cached
        logger.warning(
            "Forecast refresh wait expired catchment=%s; fetching independently",
            slug,
        )
        return await run_in_threadpool(fetch)

    try:
        # A previous refresher may have populated the cache between the first
        # read and lock acquisition.
        try:
            cached = await _read_cached_forecast(
                client, cache_key, effective_ttl, fallback_ttl, slug
            )
        except RedisError as exc:
            logger.warning(
                "Forecast cache recheck failed (%s); fetching independently",
                type(exc).__name__,
            )
            return await run_in_threadpool(fetch)
        if cached is not None:
            return cached

        result = await run_in_threadpool(fetch)
        try:
            age_seconds = _retrieval_age_seconds(result.retrieved_at_utc)
            result_ttl = (
                effective_ttl
                if result.source == "open_meteo_live"
                else min(effective_ttl, fallback_ttl)
            )
            remaining_ttl = int(result_ttl - age_seconds)
            if remaining_ttl >= 1:
                await client.set(cache_key, result.model_dump_json(), ex=remaining_ttl)
        except (RedisError, ValueError, TypeError) as exc:
            logger.warning("Forecast cache write skipped (%s)", type(exc).__name__)
        return result
    finally:
        try:
            await client.eval(_COMPARE_AND_DELETE_SCRIPT, 1, lock_key, lock_token)
        except RedisError as exc:
            logger.warning("Forecast refresh lock release failed (%s)", type(exc).__name__)
