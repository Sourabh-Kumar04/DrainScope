"""Shared Redis primitives for request budgets and API response caching."""

from functools import lru_cache
from hashlib import sha256
from math import ceil
from secrets import token_hex

from redis.asyncio import Redis
from redis.exceptions import RedisError

_SLIDING_WINDOW_SCRIPT = """
local clock = redis.call('TIME')
local now_ms = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local window_ms = tonumber(ARGV[1])
local cutoff_ms = now_ms - window_ms
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', cutoff_ms)
local count = redis.call('ZCARD', KEYS[1])
local limit = tonumber(ARGV[2])
if count < limit then
  redis.call('ZADD', KEYS[1], now_ms, ARGV[3])
  count = count + 1
end
redis.call('PEXPIRE', KEYS[1], window_ms)
local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
local reset_ms = window_ms
if oldest[2] then
  reset_ms = math.max(0, tonumber(oldest[2]) + window_ms - now_ms)
end
return {count, reset_ms}
"""


@lru_cache(maxsize=4)
def get_redis_client(redis_url: str) -> Redis:
    return Redis.from_url(
        redis_url,
        decode_responses=True,
        socket_connect_timeout=3,
        socket_timeout=3,
        health_check_interval=30,
    )


async def ping_rate_limit_store(redis_url: str) -> None:
    await get_redis_client(redis_url).ping()


async def close_rate_limit_store(redis_url: str) -> None:
    client = get_redis_client(redis_url)
    await client.aclose()
    get_redis_client.cache_clear()


async def consume_workspace_request(
    redis_url: str,
    workspace_id: str,
    limit: int,
    window_seconds: int,
) -> tuple[int, int]:
    """Return the sliding-window request count and time until the oldest request expires."""
    workspace_key = sha256(workspace_id.encode("utf-8")).hexdigest()
    redis_key = f"drainscope:rate-limit:v2:sliding:{workspace_key}"
    result = await get_redis_client(redis_url).eval(
        _SLIDING_WINDOW_SCRIPT,
        1,
        redis_key,
        window_seconds * 1000,
        limit,
        token_hex(16),
    )
    return int(result[0]), max(0, int(result[1]))


def rate_limit_headers(count: int, ttl_ms: int, limit: int) -> dict[str, str]:
    return {
        "RateLimit-Limit": str(limit),
        "RateLimit-Remaining": str(max(0, limit - count)),
        "RateLimit-Reset": str(max(1, ceil(ttl_ms / 1000))),
    }


__all__ = [
    "RedisError",
    "close_rate_limit_store",
    "consume_workspace_request",
    "ping_rate_limit_store",
    "rate_limit_headers",
]
