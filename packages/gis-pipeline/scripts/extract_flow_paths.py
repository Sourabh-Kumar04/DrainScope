"""Extract real DEM-driven downhill overland flow streamlines using WhiteboxTools D8 flow direction.

Outputs: data/out/{slug}_flow_paths.geojson
Each LineString feature carries `timestamps` (0..100) for Deck.gl TripsLayer 3D water flow animation.
"""

import argparse
import json
import tempfile
from pathlib import Path

import numpy as np
import rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds
from shapely.geometry import LineString, box
from whitebox.whitebox_tools import WhiteboxTools

# WhiteboxTools D8 pointer bitmask -> (d_row, d_col)
D8_OFFSETS = {
    1: (-1, 1),    # NE
    2: (0, 1),     # E
    4: (1, 1),     # SE
    8: (1, 0),     # S
    16: (1, -1),   # SW
    32: (0, -1),   # W
    64: (-1, -1),  # NW
    128: (-1, 0),  # N
}


def prepare_catchment_dem(src_path: Path, dst_path: Path, bbox_wgs84: tuple[float, float, float, float], crs_utm: str, resolution_m: float = 30.0) -> None:
    min_lng, min_lat, max_lng, max_lat = bbox_wgs84
    with rasterio.open(src_path) as src:
        if src.crs is None:
            raise ValueError(f"Source DEM has no CRS: {src_path}")
        min_x, min_y, max_x, max_y = transform_bounds(
            "EPSG:4326", crs_utm, min_lng, min_lat, max_lng, max_lat, densify_pts=21
        )
        width = int(np.ceil((max_x - min_x) / resolution_m))
        height = int(np.ceil((max_y - min_y) / resolution_m))
        nodata = src.nodata if src.nodata is not None else -9999.0
        profile = src.profile.copy()
        profile.update(
            driver="GTiff",
            crs=crs_utm,
            transform=from_origin(min_x, max_y, resolution_m, resolution_m),
            width=width,
            height=height,
            count=1,
            dtype="float32",
            nodata=nodata,
            tiled=False,
            compress="lzw",
        )
        with rasterio.open(dst_path, "w", **profile) as dst:
            reproject(
                source=rasterio.band(src, 1),
                destination=rasterio.band(dst, 1),
                src_transform=src.transform,
                src_crs=src.crs,
                dst_transform=dst.transform,
                dst_crs=crs_utm,
                src_nodata=src.nodata,
                dst_nodata=nodata,
                resampling=Resampling.bilinear,
            )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", type=Path, default=Path("configs/barapullah.json"))
    parser.add_argument("--max-paths", type=int, default=420)
    parser.add_argument("--simplify-m", type=float, default=15.0, help="Projected line simplification tolerance; default is half of the 30 m DEM cell size.")
    args = parser.parse_args()

    cfg = json.loads(args.config.read_text(encoding="utf-8"))
    slug = cfg["slug"]
    bbox = tuple(float(value) for value in cfg["bbox_wgs84"])
    buffer_deg = float(cfg.get("buffer_deg", 0.0))
    bbox_buffered = (
        bbox[0] - buffer_deg, bbox[1] - buffer_deg,
        bbox[2] + buffer_deg, bbox[3] + buffer_deg,
    )
    crs_utm = cfg["crs_utm"]
    bbox_buffered_utm = transform_bounds("EPSG:4326", crs_utm, *bbox_buffered, densify_pts=21)
    raw_dir = Path("data/raw").resolve()
    out_dir = Path("data/out").resolve()
    out_dir.mkdir(parents=True, exist_ok=True)

    dem_src = raw_dir / cfg["rasters"]["dem_filename"]
    if not dem_src.exists() and cfg["rasters"].get("dem_fallback_filename"):
        dem_src = raw_dir / cfg["rasters"]["dem_fallback_filename"]
    if not dem_src.exists():
        raise FileNotFoundError(f"DEM not found: {dem_src}. Run fetch_rasters.py first.")

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td).resolve()
        dem_uncomp = tmp / "dem_uncompressed.tif"
        breached = tmp / "breached.tif"
        d8_ptr = tmp / "d8_ptr.tif"
        d8_acc = tmp / "d8_acc.tif"

        # Reproject/crop the 1-degree source tile to this catchment before D8.
        prepare_catchment_dem(dem_src, dem_uncomp, bbox_buffered, crs_utm)

        wbt = WhiteboxTools()
        wbt.set_working_dir(str(tmp))
        wbt.set_verbose_mode(False)

        wbt.breach_depressions_least_cost(str(dem_uncomp), str(breached), dist=5)
        if not breached.exists():
            # Fallback to standard depression filling if least-cost breaching fails
            wbt.fill_depressions(str(dem_uncomp), str(breached))
        if not breached.exists():
            raise RuntimeError("WhiteboxTools failed to produce breached.tif from DEM.")

        wbt.d8_pointer(str(breached), str(d8_ptr))
        wbt.d8_flow_accumulation(str(breached), str(d8_acc), out_type="cells")

        if not d8_ptr.exists() or not d8_acc.exists():
            raise RuntimeError("WhiteboxTools failed to generate d8_ptr.tif / d8_acc.tif.")

        with rasterio.open(d8_ptr) as psrc, rasterio.open(d8_acc) as asrc:
            ptr = psrc.read(1)
            acc = asrc.read(1)
            transform = psrc.transform
            crs = psrc.crs

        if crs is None:
            raise ValueError("WhiteboxTools D8 pointer output is missing CRS metadata")
        transformer = Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
        rows, cols = ptr.shape

        pos_acc = acc[np.isfinite(acc) & (acc > 0)]
        thresh = float(np.nanpercentile(pos_acc, 78)) if pos_acc.size > 0 else 1.0
        valid = np.isfinite(acc) & (acc >= thresh)
        ys, xs = np.where(valid)
        order = np.argsort(-acc[ys, xs])

        features = []
        visited_starts = set()

        for idx in order:
            if len(features) >= args.max_paths:
                break
            r0, c0 = int(ys[idx]), int(xs[idx])
            bucket = (r0 // 5, c0 // 5)
            if bucket in visited_starts:
                continue
            visited_starts.add(bucket)

            r, c = r0, c0
            coords = []
            seen = set()
            for _ in range(45):
                if (r, c) in seen or r < 0 or r >= rows or c < 0 or c >= cols:
                    break
                seen.add((r, c))
                x, y = transform * (c + 0.5, r + 0.5)
                if not (bbox_buffered_utm[0] <= x <= bbox_buffered_utm[2] and bbox_buffered_utm[1] <= y <= bbox_buffered_utm[3]):
                    break
                coords.append([round(float(x), 6), round(float(y), 6)])
                code = int(ptr[r, c])
                if code not in D8_OFFSETS:
                    break
                dr, dc = D8_OFFSETS[code]
                r += dr
                c += dc

            if len(coords) >= 5:
                simplified = LineString(coords).simplify(args.simplify_m, preserve_topology=True)
                if simplified.is_empty or len(simplified.coords) < 2:
                    continue
                coords_wgs84 = [transformer.transform(x, y) for x, y in simplified.coords]
                clip_poly = box(*bbox_buffered)
                if cfg.get("catchment_boundary_filename") and (out_dir / cfg["catchment_boundary_filename"]).is_file():
                    import geopandas as gpd
                    clip_poly = gpd.read_file(out_dir / cfg["catchment_boundary_filename"]).to_crs("EPSG:4326").geometry.union_all().buffer(0.003)
                clipped = LineString(coords_wgs84).intersection(clip_poly)
                parts = [clipped] if clipped.geom_type == "LineString" else list(getattr(clipped, "geoms", []))
                for part in parts:
                    if part.geom_type != "LineString" or len(part.coords) < 2:
                        continue
                    line_coords = [[round(float(x), 6), round(float(y), 6)] for x, y in part.coords]
                    n = len(line_coords)
                    timestamps = [round(100.0 * i / (n - 1), 2) for i in range(n)]
                    features.append({
                        "type": "Feature",
                        "geometry": {"type": "LineString", "coordinates": line_coords},
                        "properties": {
                            "id": f"FP-{len(features) + 1:03d}",
                            "kind": "overland",
                            "intensity": round(float(min(1.0, np.log1p(acc[r0, c0]) / 8.0)), 3),
                            "timestamps": timestamps,
                        },
                    })

    out_path = out_dir / f"{slug}_flow_paths.geojson"
    out_path.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")
    print(f"Extracted {len(features)} DEM downhill flow paths -> {out_path}")


if __name__ == "__main__":
    main()
