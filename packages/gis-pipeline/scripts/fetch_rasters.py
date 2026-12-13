#!/usr/bin/env python3
"""Stream clipped DEM & ESA WorldCover windows from public AWS S3 COGs for any config."""

import argparse
import json
from datetime import UTC, datetime
from pathlib import Path

import rasterio
from rasterio.merge import merge
from rasterio.windows import from_bounds


def clip_remote_cogs(src_urls: list[str], dst_path: Path, bbox_buf: tuple[float, float, float, float]) -> None:
    if dst_path.exists():
        print(f"[OK] Already present: {dst_path}")
        return
    if not src_urls:
        raise ValueError(f"No source URLs configured for {dst_path.name}")
    print(f"[DL] Streaming clipped window ({len(src_urls)} tile(s)) -> {dst_path.name} ...")
    with rasterio.Env(AWS_NO_SIGN_REQUEST="YES", GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        if len(src_urls) == 1:
            with rasterio.open(src_urls[0]) as src:
                window = from_bounds(*bbox_buf, transform=src.transform).round_offsets().round_lengths()
                data = src.read(1, window=window)
                retrieved_at_utc = datetime.now(UTC).isoformat()
                profile = src.profile.copy()
                profile.update({
                    "height": data.shape[0],
                    "width": data.shape[1],
                    "transform": src.window_transform(window),
                    "compress": "deflate",
                })
                dst_path.parent.mkdir(parents=True, exist_ok=True)
                with rasterio.open(dst_path, "w", **profile) as dst:
                    dst.write(data, 1)
        else:
            datasets = [rasterio.open(u) for u in src_urls]
            try:
                mosaic, out_transform = merge(datasets, bounds=bbox_buf)
                retrieved_at_utc = datetime.now(UTC).isoformat()
                profile = datasets[0].profile.copy()
                profile.update({
                    "height": mosaic.shape[1],
                    "width": mosaic.shape[2],
                    "transform": out_transform,
                    "compress": "deflate",
                })
                dst_path.parent.mkdir(parents=True, exist_ok=True)
                with rasterio.open(dst_path, "w", **profile) as dst:
                    dst.write(mosaic)
            finally:
                for ds in datasets:
                    ds.close()

    metadata = {
        "source_url": src_urls[0] if len(src_urls) == 1 else src_urls,
        "retrieved_at_utc": retrieved_at_utc,
        "retrieval_method": "rasterio COG window read",
    }
    dst_path.with_suffix(dst_path.suffix + ".source.json").write_text(
        json.dumps(metadata, indent=2) + "\n", encoding="utf-8"
    )
    print(f"[OK] Saved {dst_path}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=Path("configs/barapullah.json"))
    parser.add_argument("--raw-dir", type=Path, default=Path("data/raw"))
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    b = cfg["bbox_wgs84"]
    buf = float(cfg.get("buffer_deg", 0.015))
    bbox_buf = (b[0] - buf, b[1] - buf, b[2] + buf, b[3] + buf)
    rc = cfg["rasters"]

    dem_urls = rc.get("copernicus_s3_urls") or ([rc["copernicus_s3_url"]] if rc.get("copernicus_s3_url") else [])
    wc_urls = rc.get("worldcover_s3_urls") or ([rc["worldcover_s3_url"]] if rc.get("worldcover_s3_url") else [])

    clip_remote_cogs(dem_urls, args.raw_dir / rc["dem_filename"], bbox_buf)
    clip_remote_cogs(wc_urls, args.raw_dir / rc["worldcover_filename"], bbox_buf)


if __name__ == "__main__":
    main()
