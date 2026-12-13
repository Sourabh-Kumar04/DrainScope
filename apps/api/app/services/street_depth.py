"""Local 3D Depth & Ground-Plane Flood Mask Service for Mapillary Street Photos."""

from __future__ import annotations

import base64
import hashlib
import io
import json
import logging
import time
import urllib.parse
import urllib.request
from collections import OrderedDict
from contextlib import contextmanager
from threading import Lock, RLock
from typing import Any

import numpy as np
from PIL import Image

logger = logging.getLogger(__name__)

_DEPTH_PIPELINE: Any = None
_DEPTH_LOAD_ATTEMPTED = False
_DEPTH_MODEL_LABEL = "Perspective Ground Heuristic (Fallback)"
_DEPTH_PIPELINE_LOCK = Lock()
_ASSET_CACHE: OrderedDict[tuple[str, str], tuple[float, dict[str, Any]]] = OrderedDict()
_ASSET_CACHE_LOCK = RLock()
_ASSET_INFLIGHT_LOCKS: dict[tuple[str, str], tuple[Lock, int]] = {}
_ASSET_CACHE_MAXSIZE = 24
_ASSET_CACHE_TTL_SECONDS = 600.0
_MAX_METADATA_BYTES = 1_000_000
_MAX_IMAGE_BYTES = 16 * 1024 * 1024
_MAX_IMAGE_PIXELS = 20_000_000


def _is_trusted_thumbnail_url(value: str) -> bool:
    try:
        parsed = urllib.parse.urlsplit(value)
        hostname = (parsed.hostname or "").lower()
        port = parsed.port
    except ValueError:
        return False
    trusted_host = (
        hostname == "images.mapillary.com"
        or hostname == "fbcdn.net"
        or hostname.endswith(".fbcdn.net")
    )
    return (
        parsed.scheme == "https"
        and trusted_host
        and parsed.username is None
        and parsed.password is None
        and port in (None, 443)
    )


class _TrustedThumbnailRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _is_trusted_thumbnail_url(newurl):
            raise RuntimeError("Mapillary thumbnail redirect used an untrusted URL.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _read_limited(response, maximum_bytes: int) -> bytes:
    content_length = response.headers.get("Content-Length")
    if content_length:
        try:
            if int(content_length) > maximum_bytes:
                raise RuntimeError("Mapillary response exceeded the supported size limit.")
        except ValueError:
            raise RuntimeError("Mapillary response had an invalid content length.") from None

    payload = bytearray()
    while len(payload) <= maximum_bytes:
        chunk = response.read(min(64 * 1024, maximum_bytes + 1 - len(payload)))
        if not chunk:
            return bytes(payload)
        payload.extend(chunk)
    raise RuntimeError("Mapillary response exceeded the supported size limit.")


@contextmanager
def _asset_singleflight(key: tuple[str, str]):
    with _ASSET_CACHE_LOCK:
        inflight = _ASSET_INFLIGHT_LOCKS.get(key)
        lock, references = inflight if inflight else (Lock(), 0)
        _ASSET_INFLIGHT_LOCKS[key] = (lock, references + 1)

    acquired = False
    try:
        lock.acquire()
        acquired = True
        yield
    finally:
        if acquired:
            lock.release()
        with _ASSET_CACHE_LOCK:
            current_lock, references = _ASSET_INFLIGHT_LOCKS[key]
            if references == 1:
                del _ASSET_INFLIGHT_LOCKS[key]
            else:
                _ASSET_INFLIGHT_LOCKS[key] = (current_lock, references - 1)


def _get_depth_pipeline():
    global _DEPTH_PIPELINE, _DEPTH_LOAD_ATTEMPTED, _DEPTH_MODEL_LABEL
    with _DEPTH_PIPELINE_LOCK:
        if _DEPTH_LOAD_ATTEMPTED:
            return _DEPTH_PIPELINE
        _DEPTH_LOAD_ATTEMPTED = True
        try:
            import torch
            from transformers import pipeline

            device = 0 if torch.cuda.is_available() else -1
            _DEPTH_PIPELINE = pipeline(
                task="depth-estimation",
                model="depth-anything/Depth-Anything-V2-Small-hf",
                device=device,
                token=False,
            )
            _DEPTH_MODEL_LABEL = (
                "Depth-Anything-V2-Small (CUDA)"
                if device == 0
                else "Depth-Anything-V2-Small (CPU)"
            )
        except Exception as exc:  # noqa: BLE001 - optional model loading falls back to the CPU heuristic.
            logger.warning("Depth-Anything-V2 unavailable, using NumPy fallback: %s", exc)
            _DEPTH_PIPELINE = None
            _DEPTH_MODEL_LABEL = "Perspective Ground Heuristic (CPU Fallback)"
        return _DEPTH_PIPELINE


def _fetch_mapillary_image_bytes(image_id: str, access_token: str) -> bytes:
    meta_url = (
        f"https://graph.mapillary.com/{urllib.parse.quote(image_id, safe='')}"
        f"?fields=thumb_2048_url,thumb_1024_url&access_token={urllib.parse.quote(access_token, safe='')}"
    )
    req = urllib.request.Request(meta_url, headers={"User-Agent": "DrainScope/1.0"})
    with urllib.request.urlopen(req, timeout=20) as resp:
        meta = json.loads(_read_limited(resp, _MAX_METADATA_BYTES).decode("utf-8"))
    if not isinstance(meta, dict):
        raise TypeError("Mapillary returned invalid image metadata.")

    img_url = meta.get("thumb_1024_url") or meta.get("thumb_2048_url")
    if not isinstance(img_url, str) or not _is_trusted_thumbnail_url(img_url):
        if img_url:
            raise RuntimeError("Mapillary returned an untrusted thumbnail URL.")
        raise ValueError("Mapillary image URL not found for this image_id.")

    img_req = urllib.request.Request(img_url, headers={"User-Agent": "DrainScope/1.0"})
    opener = urllib.request.build_opener(_TrustedThumbnailRedirectHandler())
    with opener.open(img_req, timeout=25) as resp:
        return _read_limited(resp, _MAX_IMAGE_BYTES)


def _estimate_ground_height_from_depth(depth_arr: np.ndarray) -> np.ndarray:
    h, w = depth_arr.shape
    d = depth_arr.astype(np.float32)
    d_min, d_max = float(np.percentile(d, 2)), float(np.percentile(d, 98))
    if d_max - d_min > 1e-5:
        d = np.clip((d - d_min) / (d_max - d_min), 0.0, 1.0)
    else:
        d = np.zeros_like(d)

    y_coords = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    road_band_start = int(h * 0.56)
    c_left, c_right = int(w * 0.2), int(w * 0.8)

    row_medians = np.median(d[road_band_start:, c_left:c_right], axis=1)
    ys = np.linspace(road_band_start / h, 1.0, len(row_medians), dtype=np.float32)
    a, b = np.polyfit(ys, row_medians, 1)
    expected_ground = np.clip(a * y_coords + b, 0.0, 1.0)

    protrusion = np.clip((d - expected_ground) * 3.2, 0.0, 1.0)
    horizon_mask = np.clip((0.56 - y_coords) / 0.14, 0.0, 1.0)
    road_slope = np.clip((0.96 - y_coords) / 0.44, 0.0, 1.0) * 0.42

    return np.clip(np.maximum(horizon_mask, road_slope + protrusion * 0.92), 0.0, 1.0)


def _estimate_ground_height_fallback(rgb: np.ndarray) -> np.ndarray:
    h, _, _ = rgb.shape
    gray = (0.299 * rgb[:, :, 0] + 0.587 * rgb[:, :, 1] + 0.114 * rgb[:, :, 2]) / 255.0
    gx = np.abs(np.diff(gray, axis=1, prepend=gray[:, :1]))
    mx = np.max(rgb, axis=2).astype(np.float32)
    mn = np.min(rgb, axis=2).astype(np.float32)
    sat = (mx - mn) / (mx + 1e-5)

    y_coords = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    horizon_mask = np.clip((0.55 - y_coords) / 0.12, 0.0, 1.0)
    road_slope = np.clip((0.98 - y_coords) / 0.45, 0.0, 1.0) * 0.45
    obstacle = np.clip(sat * 1.15 + gx * 2.2, 0.0, 1.0) * 0.75

    return np.clip(np.maximum(horizon_mask, road_slope + obstacle), 0.0, 1.0)


def compute_street_depth_flood_assets(image_id: str, access_token: str) -> dict[str, Any]:
    token_fingerprint = hashlib.sha256(access_token.encode("utf-8")).hexdigest()
    cache_key = (image_id, token_fingerprint)
    with _ASSET_CACHE_LOCK:
        cached = _get_cached_assets(cache_key)
        if cached is not None:
            return cached

    with _asset_singleflight(cache_key):
        with _ASSET_CACHE_LOCK:
            cached = _get_cached_assets(cache_key)
            if cached is not None:
                return cached
        assets = _compute_street_depth_flood_assets(image_id, access_token)
        with _ASSET_CACHE_LOCK:
            _ASSET_CACHE[cache_key] = (
                time.monotonic() + _ASSET_CACHE_TTL_SECONDS,
                assets,
            )
            _ASSET_CACHE.move_to_end(cache_key)
            while len(_ASSET_CACHE) > _ASSET_CACHE_MAXSIZE:
                _ASSET_CACHE.popitem(last=False)
        return dict(assets)


def _get_cached_assets(cache_key: tuple[str, str]) -> dict[str, Any] | None:
    cached = _ASSET_CACHE.get(cache_key)
    if cached is None:
        return None
    expires_at, assets = cached
    if expires_at <= time.monotonic():
        del _ASSET_CACHE[cache_key]
        return None
    _ASSET_CACHE.move_to_end(cache_key)
    return dict(assets)


def _compute_street_depth_flood_assets(image_id: str, access_token: str) -> dict[str, Any]:
    raw_bytes = _fetch_mapillary_image_bytes(image_id, access_token)
    with Image.open(io.BytesIO(raw_bytes)) as decoded:
        if decoded.width * decoded.height > _MAX_IMAGE_PIXELS:
            raise RuntimeError("Mapillary image exceeded the supported pixel limit.")
        img = decoded.convert("RGB")

    max_w = 1024
    if img.width > max_w:
        new_h = round(img.height * (max_w / img.width))
        img = img.resize((max_w, new_h), Image.Resampling.LANCZOS)

    model_used = _DEPTH_MODEL_LABEL
    pipe = _get_depth_pipeline()
    if pipe is not None:
        try:
            result = pipe(img)
            depth_pil = result["depth"].resize((img.width, img.height), Image.Resampling.BILINEAR)
            depth_arr = np.asarray(depth_pil, dtype=np.float32)
            height_map = _estimate_ground_height_from_depth(depth_arr)
            model_used = _DEPTH_MODEL_LABEL
        except Exception:
            logger.exception("Depth-Anything-V2 inference failed, falling back to NumPy")
            height_map = _estimate_ground_height_fallback(np.asarray(img, dtype=np.float32))
            model_used = "Perspective Ground Heuristic (Inference Fallback)"
    else:
        height_map = _estimate_ground_height_fallback(np.asarray(img, dtype=np.float32))
        model_used = _DEPTH_MODEL_LABEL

    rgb_buf = io.BytesIO()
    img.save(rgb_buf, format="JPEG", quality=88)
    image_b64 = "data:image/jpeg;base64," + base64.b64encode(rgb_buf.getvalue()).decode("ascii")

    mask_u8 = np.clip(height_map * 255.0, 0, 255).astype(np.uint8)
    mask_img = Image.fromarray(mask_u8)
    mask_buf = io.BytesIO()
    mask_img.save(mask_buf, format="PNG")
    mask_b64 = "data:image/png;base64," + base64.b64encode(mask_buf.getvalue()).decode("ascii")

    assets = {
        "image_id": image_id,
        "width": img.width,
        "height": img.height,
        "model_used": model_used,
        "image_b64": image_b64,
        "ground_mask_b64": mask_b64,
    }
    return assets
