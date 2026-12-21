# DrainScope

**Open-data urban hydrology, 3D pluvial flood visualization, and street-level micro-drainage mapping — piloted on the ~3,600 km² Delhi NCR screening extent.**

Live deployment: **[drainscope.vercel.app](https://drainscope.vercel.app)**

DrainScope combines two complementary layers using 100% open geospatial data and open-weights computer vision:
1. **Basin-Scale Terrain Screening (`packages/gis-pipeline` + `apps/api`):** Deterministic runoff susceptibility (`WSI`), intervention priority (`IPS`), downhill overland & road flow paths, drain-clog and NbS what-if simulation built from the configured 30 m DEM, ESA WorldCover 10m, and OpenStreetMap.
2. **Street-Level Micro-Drainage & Clog Mapping (`extract_micro_drains.py`):** An offline GPU computer-vision pipeline (`Grounding-DINO-Tiny` + `Depth-Anything-V2-Small`) that scans Mapillary street imagery along Delhi corridors to detect and geo-tag **unmapped kerbside storm grates, silted inlets, and blocked gutters**.

> **Zero-GPU Production Hosting:** All heavy GIS raster processing and PyTorch CV inference run offline in batch to emit static GeoJSON/Parquet artifacts. The hosted FastAPI backend and Next.js frontend run entirely on CPU with gzipped responses.

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. OFFLINE BATCH PIPELINE (packages/gis-pipeline)                          │
│  • run_pipeline.py          : 30m DEM + 10m WorldCover + OSM -> Parquet/GJ │
│  • extract_flow_paths.py    : WhiteboxTools D8 -> overland streamlines     │
│  • extract_road_flow.py     : Overpass OSM + DEM -> downhill road flows    │
│  • extract_micro_drains.py  : Mapillary + Grounding-DINO + Depth-Anything  │
│  • build_authority_layers.py & build_ncr_incidents.py                      │
│  • apps/api/scripts/onboard_basin.py : Validate & onboard new city basins  │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Static Parquet & GeoJSON artifacts
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 2. CPU-ONLY DETERMINISTIC API (apps/api — FastAPI + DuckDB + Pandas)       │
│  • Real-time rainfall (10–150 mm/hr), horizon, NbS, park detention & clog% │
│  • Analytical `rain_to_flood_mm` inverse & <=50 ha Rational Method cap     │
│  • Short canonical REST API (/v1/basins, /v1/street/depth, /zones, ...)    │
│  • GZip compression (~5× smaller GeoJSON) + hardened HTTP security headers │
│  • 2D diffusive-wave Manning solver (/zones/{id}/sim-2d) & /inspect X-Ray  │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ REST JSON / GeoJSON (gzipped)
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 3. INTERACTIVE 3D CLIENT (apps/web — Next.js 15.5 + MapLibre + Three.js)   │
│  • 3D draped floodwater under lit 3D OSM buildings + 4 map style modes     │
│  • Command Palette (⌘K) quick navigation across zones & studio routes      │
│  • WebGL Depth-Aware Street Flood viewer + Before/After NbS split slider   │
│  • 60 FPS Three.js 3D Shallow-Water Physics Sandbox (swales / pumps / clog)│
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Web App Routes

| Route | Purpose |
| :--- | :--- |
| `/` | Landing page with interactive 3D topography hero |
| `/map` | 3D catchment studio, click-anywhere X-Ray inspector, storm playback, 4 basemap modes |
| `/hotspots` | Priority (`IPS`) register with filtering, CSV/GeoJSON export, and top-25 **`Checklist .md`** work-order download |
| `/zone` | Shareable engineering dossier with 3D Flow Sim, PDF Brief, and **Historical Incidents & SAR Overlap** card |
| `/compare` | Scenario Diff Studio comparing baseline vs. candidate rainfall, horizon, NbS %, park detention, and **drain blockage %** |
| `/alerts` | Live Open-Meteo rainfall advisory feed and monitored underpass alert statuses |
| `/incidents` | Field flood incident reporting form and workspace-scoped reviewer queue |
| `/screener` | Batch coordinate screener (`1–100` sites) with zone matching |
| `/impact` | Park detention impact, validation, and model ablation view |
| `/about` | Methodology, open-data provenance, licensing, and engineering caveats |

## Canonical API Endpoints

| Method & Path | Description |
| :--- | :--- |
| `GET /health` · `GET /ready` | Liveness and dependency readiness probes |
| `GET /v1/basins` | Configured river basin registry metadata |
| `POST /v1/street/depth` | Monocular depth estimation & flood-mask synthesis |
| `POST /v1/catchments/{slug}/zones` | Organic zone simulation (`rainfall_mm_hr`, `projection_years`, `nbs_impervious_reduction_pct`, `park_detention_enabled`, `drain_clog_pct`) |
| `GET /v1/catchments/{slug}/zones/{zone_id}/history` | Nearby verified incidents & SAR flood-mask overlap (polygon containment + point fallback) |
| `GET /v1/catchments/{slug}/zones/{zone_id}/terrain` | 48×48 local elevation terrain patch |
| `POST /v1/catchments/{slug}/zones/{zone_id}/sim-2d` | 2D shallow-water physics solver with mass-balance metrics |
| `POST /v1/catchments/{slug}/compare` | Side-by-side scenario delta comparison |
| `GET /v1/catchments/{slug}/alerts` | Live rainfall forecast & underpass alert thresholds |
| `GET /v1/catchments/{slug}/search` | Tenant-scoped feature search (rate-limited) |
| `GET /v1/catchments/{slug}/export` | CSV (formula-injection sanitized) / GeoJSON layer exports |
| `GET/POST /v1/catchments/{slug}/reports` | Field incident submission & review list (`POST .../reports/{id}/review`) |
| `GET /v1/catchments/{slug}/{sources,flows,micro,sar,drains,parks,underpasses,incidents}` | Provenance & GeoJSON overlays |

---

## Honest Scope & Engineering Caveats

DrainScope is a **screening, visualization, and micro-drainage inventory tool**, not a calibrated 2D hydrodynamic engineering model or insurance underwriting engine:
* **Spatial Resolution:** Organic flood pockets are derived from a 30 m DEM and Gaussian-smoothed. Treat zone edges as `±30 m` screening indicators, not parcel-exact flood lines.
* **SAR Flood Mask Availability:** `delhi-ncr_sar_flood_mask.geojson` and local DEM `.tif` rasters are not bundled in the repository (`fetch_soil_and_sar.py` requires Earthdata credentials). When absent, `/zones/{id}/history` honestly reports `sar_mask_available: false`.
* **Rational Method Cap:** Peak flow (`L/s`) is suppressed for any zone exceeding `50 ha` to respect small-catchment validity limits.
* **Illustrative Stress Scenarios:** `+2 Yr`, `+5 Yr`, and `+10 Yr` horizons and drain blockage % represent documented what-if stress assumptions — not climate forecasts.
* **Security Headers & Compression:** FastAPI enables `GZipMiddleware(minimum_size=1024)` and sets `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, and `Strict-Transport-Security` in non-dev environments.
* **Workspace Auth & Storage:** Optional OIDC bearer auth scopes workspace scenarios, rate limiting (Redis in prod), and incident review queues. Managed PostgreSQL is supported via `DRAINSCOPE_WORKSPACES_DATABASE_URL`.
* **Raster Licensing:** Check `apps/api/data/delhi-ncr_provenance.json` for exact DEM provenance and SHA-256 checksums. FABDEM v1-2 is CC BY-NC-SA 4.0; regenerate from Copernicus GLO-30 before commercial distribution.

See [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md) for full equations and assumptions.

---

## Repository Structure

```text
Drainscope/
├── apps/
│   ├── api/                  # FastAPI + DuckDB simulation backend (data/ holds delhi-ncr artifacts)
│   │   └── scripts/          # onboard_basin.py, backup/restore/migrate workspace DB
│   └── web/                  # Next.js 15.5 + MapLibre GL + Deck.gl + Three.js frontend
│       └── tests/            # Node built-in unit tests (npm test)
├── packages/
│   └── gis-pipeline/         # Offline DEM hydrology, road flow & GPU micro-drainage CV scripts
├── docs/                     # Architecture, methodology & micro-drainage docs
└── README.md
```

---

## Quickstart (Linux / WSL2)

### Prerequisites
* Python 3.12+ with [`uv`](https://docs.astral.sh/uv/)
* Node.js 22+ and `npm`
* Free [Mapillary API Client Token](https://www.mapillary.com/dashboard/developers) (`MLY|...`) for street-level imagery

### 1. Configure Environment Variables

Create `apps/web/.env.local`:
```env
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_MAPILLARY_TOKEN=MLY|your_mapillary_client_token
```

### 2. Validate / Onboard a Basin (Optional)

```bash
cd apps/api
.venv/bin/python scripts/onboard_basin.py --slug delhi-ncr
```

### 3. Run Tests & Start Backend API (Terminal 1)

```bash
cd apps/api
ruff check . && .venv/bin/pytest -q
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### 4. Run GIS Pipeline Tests (Optional)

```bash
cd packages/gis-pipeline
.venv/bin/pytest -q
```

### 5. Run Tests, Build & Start Web App (Terminal 2)

```bash
cd apps/web
npm install
npm test && npm run lint && npm run build && npm run start
```

Open **`http://localhost:3000/map`** (or `/` for the landing page). Press **`⌘K`** (or `Ctrl+K`) anywhere in the studio to jump between routes and hotspots.

---

## Further Documentation
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System design, artifact contracts, MapLibre Z-order, and REST API reference.
* [`docs/MICRO_DRAINAGE_PIPELINE.md`](docs/MICRO_DRAINAGE_PIPELINE.md) — Offline CV micro-drainage & clog mapping pipeline.
* [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md) — Hydrological equations, stress scenarios, and validation framework.
* [`apps/api/data/delhi-ncr_provenance.json`](apps/api/data/delhi-ncr_provenance.json) — Build-time raster and output checksums for checked-in Delhi NCR GIS artifacts.
