# DrainScope

**Open-data urban hydrology, 3D pluvial flood visualization, and street-level micro-drainage mapping — piloted on a ~78 km² configured Barapullah screening extent in South Delhi; an authoritative pilot drainage polygon is still pending.**

DrainScope combines two complementary layers using 100% open geospatial data and open-weights computer vision:
1. **Basin-Scale Terrain Screening (`packages/gis-pipeline` + `apps/api`):** Deterministic runoff susceptibility (`WSI`), intervention priority (`IPS`), downhill overland & road flow paths, and what-if rainfall/NbS simulation built from the configured DEM, ESA WorldCover 10m, and OpenStreetMap. The checked-in raster-derived artifacts record FABDEM v1-2 as their source in the provenance manifest.
2. **Street-Level Micro-Drainage & Clog Mapping (`extract_micro_drains.py`):** An offline GPU computer-vision pipeline (`Grounding-DINO-Tiny` + `Depth-Anything-V2-Small`) that scans Mapillary street imagery along South Delhi corridors to detect and geo-tag **unmapped kerbside storm grates, silted inlets, and blocked gutters**—directly addressing OpenStreetMap's lack of minor street-drain coverage.

> **Zero-GPU Production Hosting:** All heavy GIS raster processing and PyTorch CV inference run offline in batch (e.g., on a local RTX 3050 or Kaggle T4) to emit static GeoJSON/Parquet artifacts. The hosted FastAPI backend and Next.js frontend run entirely on CPU with minimal RAM.

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. OFFLINE BATCH PIPELINE (Local GPU / Kaggle T4 — packages/gis-pipeline)  │
│  • run_pipeline.py          : 30m DEM + 10m WorldCover + OSM -> Parquet/GJ │
│  • extract_flow_paths.py    : WhiteboxTools D8 -> 420 overland streamlines │
│  • extract_road_flow.py     : Overpass OSM + DEM -> 650 downhill road flows│
│  • extract_micro_drains.py  : Mapillary + Grounding-DINO + Depth-Anything  │
│                               -> geo-tagged street inlets + bbox proof     │
│  • 2D diffusive-wave Manning solver · /inspect click-anywhere · Gemini→NVIDIA NIM fail-loud brief chain│
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ Static Parquet & GeoJSON artifacts
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 2. CPU-ONLY DETERMINISTIC API (apps/api — FastAPI + DuckDB + Pandas)       │
│  • Real-time rainfall (10–150 mm/hr), stress scenario & NbS simulation     │
│  • Analytical `rain_to_flood_mm` inverse & <=50 ha Rational Method cap     │
│  • Batch site screener (1–100 coords) & 48×48 3D terrain patch sampler     │
│  • Street depth-mask endpoint (CUDA Depth-Anything or pure-NumPy fallback) │
└────────────────────────────────────┬───────────────────────────────────────┘
                                     │ REST JSON / GeoJSON
                                     ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 3. INTERACTIVE 3D CLIENT (apps/web — Next.js 15.5 + MapLibre + Three.js)   │
│  • 3D draped, feathered floodwater underneath lit 3D OSM buildings         │
│  • D8-derived downhill road & drain paths with pulsing highlights           │
│  • Clickable Street-Mapped Micro-Drain pins with SVG bounding-box proof    │
│  • WebGL Depth-Aware Street Flood viewer + Before/After NbS split slider   │
│  • 60 FPS Three.js 3D Shallow-Water Physics Sandbox (carve swales / pumps) │
└────────────────────────────────────────────────────────────────────────────┘
```

---

## Key Capabilities

* **Street-Level Micro-Drain Inventory:** Detects kerbside storm-grate candidates from Mapillary frames, marks ambiguous condition as `needs_review`, and flags blockage/silt cues for field verification. It projects approximate curb locations from `compass_angle` + monocular depth, deduplicates sightings within 10 m, and renders clickable photo evidence (`MicroDrainEvidenceCard`) on the 3D map.
* **Draped 3D Cartography & Flow Paths:** Terrain-draped translucent floodwater sits underneath lit 3D OSM buildings (OpenFreeMap) and street labels, paired with 650 DEM-oriented OSM road flow streamlines and 420 clipped, simplified D8 overland paths. A paint-opacity pulse highlights the static paths; rainfall changes the scenario results but not path advection.
* **Depth-Aware 3D Street Flood View:** Uses a local monocular ground-plane height mask and a custom WebGL GLSL shader so simulated monsoon water wraps around flyover pillars and vehicles with planar reflections, alongside a draggable **Before / After NbS** split view and a **360° Mapillary Explorer**.
* **Interactive 3D Shallow-Water Sandbox:** Extracts a local `48×48` (~960 m × 960 m) terrain patch for any hotspot so users can carve bioswales, drop sump pumps, and adjust drain blockage (`0–100%`) at 60 FPS in Three.js.
* **Deterministic Screening Workflows:**
  * `/map` — 3D catchment studio, local area X-Ray, and storm playback (`0–60 min`).
  * `/hotspots` — "Fix First" (`IPS`) ranked priority register with underpass filters and CSV/GeoJSON export.
  * `/screener` — Batch coordinate screener (`1–100` sites) with zone matching.
  * `/impact` and `/about` — Park impact, validation, and model caveats.

---

## Honest Scope & Engineering Caveats

DrainScope is a **screening, visualization, and micro-drainage inventory tool**, not a calibrated 2D hydrodynamic engineering model or insurance underwriting engine:
* **Spatial Resolution:** Organic flood pockets are derived from the configured 30 m DEM and Gaussian-smoothed (`sigma=1.15`). The checked-in raster-derived layers use FABDEM v1-2. Treat zone edges as `±30 m` screening indicators, not parcel-exact flood lines.
* **Static DEM vs. Active Operations:** A satellite DEM captures structural low spots (like underpasses and basins) but cannot see temporary municipal pump deployments or recent drain desilting.
* **Rational Method Cap:** Peak flow (`L/s`) is automatically suppressed for any zone exceeding `50 ha` to respect small-catchment hydrological validity limits.
* **Illustrative Stress Scenarios:** `+2 Yr`, `+5 Yr`, and `+10 Yr` toggles represent documented what-if stress assumptions (infill, rainfall uplift, drain siltation)—not climate forecasts.
* **Exploratory Incident Metrics:** API and GIS pipeline now use the same 65-row incident snapshot (64 points within the configured pilot rectangle) and point-in-cell labeling against the shared H3 scoring grid. The resulting AUC/lift scores are still in-sample exploratory measures, not held-out predictive validation; source rows still need independently auditable report links and dates.
* **Pilot Boundary:** Screening and field-report membership currently use the configured WGS84 rectangle, not an authoritative drainage-basin polygon. Reported coordinates outside that rectangle are rejected.
* **Workspace Security & Storage:** When OIDC is configured, the API validates signed access tokens and takes workspace identity from the configured token claim; URL workspace IDs are checked against that identity. Field reports stay pending until approved by a workspace-scoped subject from `INCIDENT_REVIEWER_SUBJECTS`; approved reports enter overlays, while calibration additionally requires the reporter's explicit per-report consent and a recorded observation time. Reports retain a source type, optional reference, observed time, and submission time; legacy records default to no calibration consent and no observed time. Protected workspace operations share a Redis-backed per-workspace rate limit across API replicas. Set OIDC issuer, audience, JWKS URL, reviewer subjects, Redis URL, and matching frontend authority/client ID before enabling production access. Development without OIDC uses a local `default` workspace. The API supports managed PostgreSQL through `DRAINSCOPE_WORKSPACES_DATABASE_URL`; the deployment still needs a provisioned database, independent backups, and a tested restore procedure.
* **Raster Licensing:** The checked-in artifacts were built from the configured FABDEM fallback (recorded with SHA-256 in the provenance manifest). FABDEM v1-2 is CC BY-NC-SA 4.0; commercial use requires separate authorization. Regenerate from Copernicus GLO-30 or obtain the required FABDEM license before commercial distribution.

See [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md) for full equations and assumptions.

---

## Repository Structure

```text
Drainscope/
├── apps/
│   ├── api/                  # FastAPI + DuckDB deterministic simulation backend (CPU-only in prod)
│   └── web/                  # Next.js 15.5 + MapLibre GL + Deck.gl + Three.js frontend
├── packages/
│   └── gis-pipeline/         # Offline DEM hydrology, road flow & GPU micro-drainage CV scripts
├── docs/
│   ├── ARCHITECTURE.md       # System design, API reference & 3D rendering stack
│   ├── METHODOLOGY.md        # Hydrology formulas, weights & explicit caveats
│   └── MICRO_DRAINAGE_PIPELINE.md  # Grounding-DINO + Depth-Anything street mapping guide
└── README.md
```

---

## Quickstart (Linux / WSL2)

### Prerequisites
* Python 3.12+ with [`uv`](https://docs.astral.sh/uv/)
* Node.js 20+ and `npm`
* Free [Mapillary API Client Token](https://www.mapillary.com/dashboard/developers) (`MLY|...`) for street-level imagery and micro-drain scanning
* *(Optional, offline batch only)* NVIDIA CUDA GPU (tested on RTX 3050 4GB/6GB) for fast micro-drainage CV scanning

### 1. Configure Environment Variables

Create `apps/web/.env.local`:
```env
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_MAPILLARY_TOKEN=MLY|your_mapillary_client_token
```

Optional overrides:
* `NEXT_PUBLIC_BASEMAP_STYLE_URL` — custom MapLibre dark basemap JSON URL
* `NEXT_PUBLIC_CARTO_API_KEY` — CARTO API key if using authenticated tiles
* `DRAINSCOPE_DATA_DIR` *(API)* — override path to `packages/gis-pipeline/data/out`

### 2. Run Offline Geospatial & Micro-Drain Pipelines (Optional if artifacts already exist)

```bash
cd packages/gis-pipeline
export UV_LINK_MODE=copy

# Core DEM + WorldCover + OSM catchment scores & organic zones
uv run python scripts/run_pipeline.py --config configs/barapullah.json

# 420 DEM D8 overland flow streamlines
uv run python scripts/extract_flow_paths.py --config configs/barapullah.json

# 650 downhill-oriented OSM arterial & collector road water-flow paths
uv run python scripts/extract_road_flow.py --config configs/barapullah.json

# Offline GPU scan for street-level micro-drains & clogs (uses apps/web/.env.local token)
HF_HUB_DISABLE_IMPLICIT_TOKEN=1 uv run python scripts/extract_micro_drains.py \
  --config configs/barapullah.json --corridor all --max-images 80

# Soil & SAR flood mask (HiHydroSoil Ksat + NASA OPERA DSWx-S1 SAR manifest)
# Requires free NASA Earthdata account: https://urs.earthdata.nasa.gov/
# Set env vars: EARTHDATA_USERNAME and EARTHDATA_PASSWORD (or ~/.netrc entry)
# Without credentials the script writes a config-prior soil_summary.json and exits gracefully.
uv run python scripts/fetch_soil_and_sar.py --config configs/delhi-ncr.json

# Rainfall IDF curves + GPM IMERG hyetographs (best-effort network)
# NASA GPM IMERG requires the same free Earthdata credentials as above.
# Without credentials the script writes only the cited IMD IDF table and exits 0.
uv run python scripts/fetch_rainfall_idf.py --config configs/delhi-ncr.json

# NCR historical waterlogging incidents (requires curated input CSV)
uv run python scripts/build_ncr_incidents.py --input <your_incidents.csv> --config configs/delhi-ncr.json

# Drainage jurisdiction authority layers
uv run python scripts/build_authority_layers.py --config configs/delhi-ncr.json
```

### 3. Start Backend API (Terminal 1)

```bash
cd apps/api
uv run pytest -v
uv run uvicorn app.main:app --reload --port 8000
```

### 4. Build & Start Web App (Terminal 2)

```bash
cd apps/web
npm install
npm run lint && npm run build && npm run start
```

Open **`http://localhost:3000/map`** (or `/` for the landing page).

---

## Open Data & Licensing

| Dataset / Service | Usage | License / Terms |
| :--- | :--- | :--- |
| **Copernicus GLO-30 DEM** | Primary 30 m elevation model, D8 flow, road slope orientation | Copernicus Open Commercial License |
| **FABDEM v1-2** | Fallback DEM; source of the current checked-in raster-derived artifacts (see provenance manifest) | CC BY-NC-SA 4.0; non-commercial unless separately licensed |
| **ESA WorldCover 10 m** | Built-up / impervious cover calculation | CC BY 4.0 |
| **OpenStreetMap & Overpass** | Trunk drains, parks, `layer=-1` underpasses, arterial roads | ODbL 1.0 |
| **AWS Terrarium Elevation Tiles** | 3D terrain mesh & hillshade in MapLibre GL | Open Public Terrain Dataset |
| **OpenFreeMap** | 3D OSM building extrusions | Open / Free Vector Tiles |
| **Mapillary API** | Street-level imagery for micro-drain detection & 360° viewer | CC BY-SA 4.0 (via Mapillary Graph API) |
| **Grounding-DINO-Tiny & Depth-Anything-V2-Small** | Offline zero-shot drain detection & monocular depth | Apache 2.0 |
| **HiHydroSoil v2.0** | Saturated hydraulic conductivity ($K_{sat}$) prior | ISRIC, non-commercial research |
| **NASA HYSOGs250m** | USDA Hydrologic Soil Groups A–D | NASA Open Data |
| **NASA OPERA DSWx-S1** | SAR surface-water gain flood mask (optional overlay) | NASA Open Data |
| **NASA GPM IMERG v07** | 30-min storm hyetographs for historical events (best-effort) | NASA Open Data |

---

## Further Documentation
* [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — System design, artifact contracts, MapLibre Z-order, and full REST API reference.
* [`docs/MICRO_DRAINAGE_PIPELINE.md`](docs/MICRO_DRAINAGE_PIPELINE.md) — Offline CV micro-drainage & clog mapping pipeline.
* [`docs/METHODOLOGY.md`](docs/METHODOLOGY.md) — Hydrological equations, stress scenarios, and validation framework.
* [`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) — Review follow-up work, verification results, and remaining dependencies.
* [`docs/COMPETITIVE_IMPROVEMENT_PLAN.md`](docs/COMPETITIVE_IMPROVEMENT_PLAN.md) — Competitor comparison, UI/feature review, and prioritized product improvements.
* [`packages/gis-pipeline/data/out/barapullah_provenance.json`](packages/gis-pipeline/data/out/barapullah_provenance.json) — Build-time raster and output checksums for checked-in GIS artifacts.
