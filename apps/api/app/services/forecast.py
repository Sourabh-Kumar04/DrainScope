# Live 72-hour South Delhi precipitation & antecedent moisture outlook via Open-Meteo.

import datetime
import json
import logging
import threading
import time
import urllib.request
from pathlib import Path

from app.config import get_settings
from app.schemas import CatchmentForecastResponse, ForecastHourPoint

logger = logging.getLogger(__name__)
_CACHE: dict[str, tuple[float, CatchmentForecastResponse]] = {}
_CACHE_LOCK = threading.Lock()
_CACHE_REFRESH_LOCK = threading.Lock()
_TTL_SECONDS = 900.0  # 15 minutes


def _classify_moisture(antecedent_mm: float) -> str:
    if antecedent_mm >= 25.0:
        return "Saturated"
    if antecedent_mm >= 5.0:
        return "Moderate"
    return "Dry"


def _snap_sim_rain(raw_peak_mm_hr: float) -> int:
    # Snap to simulator slider step (5 mm/hr) within [25, 150]
    effective = max(25.0, min(150.0, raw_peak_mm_hr))
    return int(round(effective / 5.0) * 5)


def _forecast_cache_ttl(result: CatchmentForecastResponse) -> float:
    if result.source == "open_meteo_live":
        return _TTL_SECONDS
    return min(
        _TTL_SECONDS,
        float(get_settings().forecast_fallback_cache_ttl_seconds),
    )


def _build_fallback_forecast(slug: str, label: str, lng: float = 0.0) -> CatchmentForecastResponse:
    now_utc = datetime.datetime.now(datetime.UTC)
    tz_offset = datetime.timezone(datetime.timedelta(hours=round(lng / 15.0)))
    now_ist = datetime.datetime.now(tz_offset)
    base_hour = now_ist.replace(minute=0, second=0, microsecond=0)
    pattern = [0.0, 0.4, 1.8, 6.5, 18.0, 42.0, 24.5, 9.0, 2.5, 0.5, 0.0, 0.0,
               0.0, 0.0, 1.2, 8.4, 15.0, 6.2, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0]
    preview: list[ForecastHourPoint] = []
    for idx, mm in enumerate(pattern):
        ts = (base_hour + datetime.timedelta(hours=idx)).strftime("%Y-%m-%dT%H:%M")
        preview.append(ForecastHourPoint(time_ist=ts, precip_mm_hr=mm))

    return CatchmentForecastResponse(
        catchment_slug=slug,
        location_label=label,
        source="fallback_monsoon_reference",
        retrieved_at_utc=now_utc.isoformat(),
        cache_age_seconds=0.0,
        antecedent_72h_mm=18.4,
        moisture_regime="Moderate",
        forecast_72h_total_mm=112.6,
        peak_1h_mm_hr=42.0,
        recommended_sim_rain_mm_hr=40,
        peak_timestamp_ist=preview[5].time_ist,
        hourly_preview=preview,
    )


def _resolve_catchment_coords(slug: str) -> tuple[float, float, str] | None:
    api_root = Path(__file__).resolve().parents[2]
    repo_root = api_root.parent.parent
    settings_dir = Path(get_settings().gis_data_dir)
    if not settings_dir.is_absolute():
        settings_dir = (api_root / settings_dir).resolve()
    candidates = [
        settings_dir / f"{slug}_config.json",
        api_root / "data" / f"{slug}_config.json",
        repo_root / "packages" / "gis-pipeline" / "data" / "out" / f"{slug}_config.json",
        repo_root / "packages" / "gis-pipeline" / "configs" / f"{slug}.json",
    ]
    for path in candidates:
        if path.is_file():
            try:
                cfg = json.loads(path.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
            center = cfg.get("center_wgs84")
            if isinstance(center, list) and len(center) == 2:
                label = str(cfg.get("region_label") or cfg.get("display_name") or slug.replace("-", " ").title())
                return (float(center[1]), float(center[0]), label)
    return None


def get_catchment_forecast(
    slug: str, coords: tuple[float, float, str] | None = None
) -> CatchmentForecastResponse:
    resolved = coords or _resolve_catchment_coords(slug)
    if resolved is None:
        raise ValueError(f"No forecast location configured for catchment '{slug}'.")

    cached = _get_cached_forecast(slug)
    if cached is not None:
        return cached

    # Redis normally coalesces cross-replica refreshes. This local lock also
    # prevents a provider stampede when Redis is disabled or unavailable.
    with _CACHE_REFRESH_LOCK:
        cached = _get_cached_forecast(slug)
        if cached is not None:
            return cached
        result = _fetch_catchment_forecast(slug, resolved)
        with _CACHE_LOCK:
            _CACHE[slug] = (time.monotonic(), result)
        return result


def _get_cached_forecast(slug: str) -> CatchmentForecastResponse | None:
    now_mono = time.monotonic()
    with _CACHE_LOCK:
        hit = _CACHE.get(slug)
        if hit and (now_mono - hit[0]) < _forecast_cache_ttl(hit[1]):
            return hit[1].model_copy(update={"cache_age_seconds": round(now_mono - hit[0], 1)})
    return None


def _fetch_catchment_forecast(slug: str, coords: tuple[float, float, str]) -> CatchmentForecastResponse:
    lat, lng, label = coords
    url = (
        f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lng}"
        "&hourly=precipitation&past_days=3&forecast_days=3&timezone=Asia%2FKolkata"
    )
    req = urllib.request.Request(url, headers={"User-Agent": "DrainScope/0.3"})

    try:
        with urllib.request.urlopen(req, timeout=4.5) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        hourly = payload.get("hourly") or {}
        times: list[str] = list(hourly.get("time") or [])
        precips: list[float] = [float(v or 0.0) for v in (hourly.get("precipitation") or [])]
        if len(times) < 144 or len(times) != len(precips):
            raise ValueError("Incomplete Open-Meteo hourly series")

        past_vals = precips[:72]
        fut_times = times[72:144]
        fut_vals = precips[72:144]

        antecedent_mm = round(sum(past_vals), 1)
        forecast_total_mm = round(sum(fut_vals), 1)
        peak_idx = max(range(len(fut_vals)), key=lambda i: fut_vals[i])
        peak_mm = round(fut_vals[peak_idx], 1)
        peak_ts = fut_times[peak_idx]

        preview = [
            ForecastHourPoint(time_ist=t, precip_mm_hr=round(v, 1))
            for t, v in zip(fut_times[:24], fut_vals[:24])
        ]

        result = CatchmentForecastResponse(
            catchment_slug=slug,
            location_label=label,
            source="open_meteo_live",
            retrieved_at_utc=datetime.datetime.now(datetime.UTC).isoformat(),
            cache_age_seconds=0.0,
            antecedent_72h_mm=antecedent_mm,
            moisture_regime=_classify_moisture(antecedent_mm),
            forecast_72h_total_mm=forecast_total_mm,
            peak_1h_mm_hr=peak_mm,
            recommended_sim_rain_mm_hr=_snap_sim_rain(peak_mm),
            peak_timestamp_ist=peak_ts,
            hourly_preview=preview,
        )
    except Exception as exc:  # noqa: BLE001 - any provider failure uses the explicit fallback forecast.
        logger.warning(
            "Open-Meteo forecast unavailable for %s (%s); serving fallback forecast.",
            slug,
            type(exc).__name__,
        )
        result = _build_fallback_forecast(slug, label, lng=lng)

    return result
