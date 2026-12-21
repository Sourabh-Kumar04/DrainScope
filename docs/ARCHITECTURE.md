# DrainScope System Architecture

DrainScope separates **heavy offline compute** (GIS raster hydrology + GPU computer vision) from **lightweight runtime serving** (CPU-only FastAPI + DuckDB + WebGL frontend).

---

## 1. Offline-First Hosting Model (Zero Server GPU)

| Tier | Runtime Environment | Responsibilities | Hardware Needed |
| :--- | :--- | :--- | :--- |
| **Batch Pipeline** (`packages/gis-pipeline`) | Local workstation (WSL2 + RTX 3050) or Kaggle T4 | DEM depression breaching, D8 flow tracing, Overpass road orientation, Grounding-DINO + Depth-Anything street scanning | GPU recommended for CV (CPU works slowly) |
| **API Server** (`apps/api`) | Standard CPU VPS / EC2 / Container | DuckDB/Pandas deterministic scoring, scenario math, site screening, serving precomputed GeoJSON layers | **CPU-only** (~256–512 MB RAM) |
| **Web Studio** (`apps/web`) | Static/SSR Next.js 15.5 + Browser WebGL | MapLibre GL 3D terrain/buildings, static flow paths with opacity pulses, WebGL street flood shader, Three.js sandbox; Deck.gl H3 renderer loads only when selected | Client browser GPU |

> **Important for Production Deployment:** Keep `torch` and `transformers` installed only in `packages/gis-pipeline`. In `apps/api/app/services/street_depth.py`, if PyTorch is absent on a CPU host, the endpoint automatically falls back to a pure-NumPy perspective + edge ground-plane estimator with zero crashes.

---

## 2. Precomputed Data Artifacts (`packages/gis-pipeline/data/out/`)

| Artifact | Producer Script | Consumer Endpoint |
| :--- | :--- | :--- |
| `{slug}_h3_scores.parquet` | `run_pipeline.py` | `GET /hexes`, `POST /simulate` |
| `{slug}_waterlogging_zones.geojson` | `run_pipeline.py` | `POST /zones/simulate`, `POST /screen` |
| `{slug}_drains.geojson` | `run_pipeline.py` | `GET /drains` |
| `{slug}_parks.geojson` | `run_pipeline.py` | `GET /parks` |
| `{slug}_underpasses.geojson` | `run_pipeline.py` | `GET /underpasses` |
| `{slug}_flow_paths.geojson` | `extract_flow_paths.py` | `GET /flow-paths` (`kind: "overland" \| "drain"`) |
| `{slug}_road_flow.geojson` | `extract_road_flow.py` | `GET /flow-paths` (`kind: "road"`); adjacent source metadata records the Overpass snapshot timestamp when returned |
| `{slug}_micro_drains.geojson` | `extract_micro_drains.py` | `GET /micro-drains` |
| `{slug}_validation.json` | `validate_incidents.py` | `GET /validation` |
| `{slug}_provenance.json` | `run_pipeline.py` + `validate_artifacts.py` | Build-time source/config hashes, raster CRS/resolution/coverage/nodata, raster retrieval metadata, same-response OSM snapshot timestamps per layer, and generated vector/table hashes |

`extract_flow_paths.py` reprojects and crops the raw DEM to the configured buffered pilot extent before D8 extraction. Rainfall scenarios do not advect flow paths; the map reuses one GeoJSON source for the dim paths and opacity-pulse highlight instead of parsing and holding a duplicate copy. The optional Deck.gl H3 layer is dynamically imported only when users select H3 Grid.

---

## 3. REST API Reference (`apps/api`)

All catchment endpoints live under `/v1/catchments` (`apps/api/app/routers/catchments.py`).

**Workspace security and shared services:** when OIDC is configured, protected simulation, calibration, terrain-patch, street-depth, field-report, AI-brief, incident-overlay, and scenario requests verify the access-token signature, issuer, audience, expiry, subject, and configured workspace claim. Scenario paths must match the token workspace; contributed reports, overlay features, and calibration inputs are scoped to that workspace. Protected workspace operations use a shared Redis sliding-window rate limit keyed by the verified workspace claim; production startup requires the configured Redis service. Deterministic simulation, zone-scenario, and site-screen responses also use Redis with cache keys derived from app/code version, catchment input checksums, workspace, and full request parameters. Forecast responses share Redis across API replicas while retaining the original retrieval timestamp to prevent cache age from resetting. Cache errors bypass to computation, while the production rate limiter remains fail-closed. New field reports remain pending until approved or rejected by a configured reviewer subject; only approved reports enter overlays, and calibration also requires explicit per-report contributor consent plus an observation timestamp. Reports retain a source type/reference, observed time, and submission time; legacy rows have no observation time and no calibration consent. The browser uses Authorization Code with PKCE and session storage. Unconfigured development uses the local `default` workspace. The versioned scenario/report store supports SQLite and PostgreSQL. Local Docker Compose uses SQLite on a named volume and a non-persistent Redis container for shared response caches; an optional `backups` profile writes daily, integrity-checked snapshots to a separate volume with 30-day local retention, though both volumes share one host. Production PostgreSQL provisioning, independent backups, Redis provisioning, and restore validation remain deployment tasks.

For catchment membership, a config may set `catchment_boundary_filename` to a local GeoJSON file in the API data directory. The API checks the Polygon/MultiPolygon type, closed rings, and finite WGS84 coordinates, then uses it for site screening, field-report admission, incident overlays, and calibration inputs; GIS incident validation and artifact checks use the same configured file and also check topological validity. If no file is configured, the pilot continues to use its explicitly exploratory bounding box; a configured but missing or structurally invalid file fails instead of silently falling back. The authoritative Barapullah pilot polygon has not yet been supplied.

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/health` | Service health check & available catchment slugs |
| `GET` | `/ready` | Readiness check for GIS assets, workspace storage, and configured/required Redis |
| `GET` | `/v1/catchments` | List available catchments with hex counts |
| `POST` | `/v1/catchments/{slug}/zones/simulate` | Run organic contour susceptibility simulation (`rainfall_mm_hr`, `projection_years`, `nbs_impervious_reduction_pct`, `park_detention_enabled`, optional `target_zone_ids`) |
| `GET` | `/v1/catchments/{slug}/hexes` | Baseline unsmoothed H3 hex grid |
| `POST` | `/v1/catchments/{slug}/simulate` | Run H3 grid simulation |
| `GET` | `/v1/catchments/{slug}/hexes/{h3_id}` | Single H3 cell telemetry profile |
| `POST` | `/v1/catchments/{slug}/screen` | Batch screen 1–100 sites against `catchment_boundary_filename` when a verified local Polygon/MultiPolygon is configured; otherwise uses the explicitly exploratory pilot bbox, then exact contour geometry + 220 m nearest-pocket fallback |
| `GET` | `/v1/catchments/{slug}/drains` | OSM trunk drains GeoJSON |
| `GET` | `/v1/catchments/{slug}/parks` | Nearby public parks (`>=0.25 ha`) GeoJSON |
| `GET` | `/v1/catchments/{slug}/underpasses` | OSM `layer=-1` road underpasses GeoJSON |
| `GET` | `/v1/catchments/{slug}/incidents` | Historical waterlogging incident points GeoJSON |
| `GET` | `/v1/catchments/{slug}/micro-drains` | Offline CV-detected kerbside storm grates, silted inlets & blocked gutters |
| `GET` | `/v1/catchments/{slug}/flow-paths` | Merged downhill road flows (`kind="road"`), DEM D8 overland streamlines, and drain flows |
| `GET` | `/v1/catchments/{slug}/zones/{zone_id}/terrain-patch` | 48×48 local elevation + imperviousness grid for the Three.js 3D Shallow-Water Sandbox |
| `GET` | `/v1/catchments/{slug}/validation` | Historical incident validation metrics (ROC-AUC, PR-AUC, Lift) |
| `GET` | `/v1/catchments/{slug}/methodology` | Model weights, spatial uncertainty notes, stress scenario parameters, and the active boundary source (configured polygon or exploratory bbox) |
| `GET` | `/v1/catchments/{slug}/data-sources` | Source citations, product years, available retrieval/source timestamps, filenames, checksums, and caveats from the served provenance manifest |
| `POST` | `/v1/catchments/{slug}/zones/{zone_id}/brief` | Deterministic hotspot telemetry, nearby incident records, modeled high-risk threshold and screening-area comparison; optional Gemini Google Search synthesis with returned web citations |
| `POST` | `/v1/catchments/{slug}/zones/{zone_id}/brief/pdf` | Render the returned brief as PDF without repeating model computation or web search |
| `GET` | `/v1/basins` | Canonical river basin registry metadata |
| `POST` | `/v1/street/depth` | Fetches Mapillary frame and computes ground-plane height mask (`Depth-Anything-V2-Small` or NumPy fallback) |
| `POST` | `/v1/catchments/{slug}/zones` | Short canonical organic zone simulation route (`/zones/simulate` deprecated alias) |
| `POST` | `/v1/catchments/{slug}/compare` | Compare two simulation scenarios and return delta counts/scores (`/scenarios/compare` deprecated alias) |
| `GET` / `POST` | `/v1/catchments/{slug}/reports` | List or submit field flood incident reports (`/incidents/reports` deprecated alias) |
| `POST` | `/v1/catchments/{slug}/reports/{report_id}/review` | Approve or reject a field incident report (`/incidents/{report_id}/review` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/sources` | Data source citations (`/data-sources` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/sar` | Sentinel-1 SAR flood mask GeoJSON (`/sar-flood-mask` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/flows` | Hydrological flow paths (`/flow-paths` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/micro` | Street-scale micro-drains GeoJSON (`/micro-drains` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/zones/{zone_id}/terrain` | 48×48 elevation terrain patch (`/terrain-patch` deprecated alias) |
| `POST` | `/v1/catchments/{slug}/zones/{zone_id}/sim-2d` | 2D shallow-water physics simulation (`/simulate-2d` deprecated alias) |
| `GET` | `/v1/catchments/{slug}/export` | Download baseline zones, drains, parks, underpasses, or incidents as GeoJSON or CSV (formula-sanitized) |
| `GET` | `/v1/catchments/{slug}/search` | Tenant-scoped search across underpasses, drains, parks, and incidents |
| `GET` | `/v1/catchments/{slug}/alerts` | Live rainfall threshold alerts combining forecast and underpasses |

---

Zone briefs use point-based historical records within 2 km of the modeled zone centroid. When Gemini is configured and returns Google Search citations plus the associated search suggestions, its unmodified structured result is shown in a separate research view; the normal screening view and PDF use deterministic telemetry and supplied records. The modeled rainfall threshold is not a guaranteed safe limit, and modeled High/Critical zone footprints are not observed flood extent. PDF export uses the already generated deterministic brief and does not repeat Gemini searches. GIS hotspot components share a `hotspot_id` across mutually exclusive severity band polygons. Zone area sums are enabled only when the served artifact flags these areas as exclusive, preventing legacy nested contours from being counted more than once.

Field incident reports may provide an HTTPS flood-event photo URL and attribution. These are stored on the workspace-scoped report and shown to reviewers; map popups receive the photo only after approval. Mapillary street imagery and simulated flood overlays remain a separate street-context feature and do not claim to depict historical flood events.

### Click-Anywhere Inspector & 2D Solver

### GET /v1/catchments/{slug}/inspect

Returns a `LocationInspectionResponse` for any WGS84 coordinate inside the catchment.

**Query params:** `lat`, `lng`, `rainfall_mm_hr` (default 60), `projection_years` (0/2/5/10), `nbs_pct` (0–40), `park_detention` (bool)

**Response fields (key subset):**
- `in_catchment`, `matched_zone_id`, `h3_id`, `elevation_m`, `slope_pct`
- `impervious_pct`, `soil_group`, `ksat_mm_hr`
- `risk_tier`, `est_ponding_cm`, `rain_to_flood_mm`, `screening_score_100`
- `drivers[]` — relative model contribution breakdown
- `projections[]` — +2yr / +5yr / +10yr risk and ponding estimates
- `nearby_incidents[]` with `sar_flood_mask_overlap` flag
- `sar_mask_available` — true when `{slug}_sar_flood_mask.geojson` is present
- `responsible_authority{name, badge, basis}` — badge is `'Verified Registry'` or `'Inferred from OSM Class'`
- `recommended_solutions[]` — `{kind: 'engineering'|'nbs'|'maintenance', title, detail, rationale}`

### POST /v1/catchments/{slug}/zones/{zone_id}/simulate-2d

**Request additions over baseline:** `hyetograph_mm_hr[]`, `antecedent_moisture`, `drain_clog_pct`, `bioswale_cells[]`, `pump_cells[]`, `boundary_mode` (`open`/`closed`), `snapshot_interval_sec`.

**Response additions:** `snapshots[{t_sec, rainfall_mm_hr, peak_depth_cm, ponded_kl, infiltrated_kl, drained_kl}]`, `mass_balance_error_pct` (< 1%), `soil_source`, `dem_source`.

### GET terrain-patch — Physics parity fields

New fields returned: `ksat_mm_hr[]` (n×n), `manning_n[]` (n×n), `soil_source`, `soil_group`, `drain_capacity_mm_hr`, `bioswale_depth_m`, `bioswale_ksat_mm_hr`, `pump_rate_lps`, `storm_duration_sec`. These parity arrays let the WebGL sandbox use the same physics constants as the Python solver.

### Viewport Filtering

All overlay endpoints (`/zones/simulate`, `/hexes`, `/drains`, `/parks`, `/underpasses`, `/micro-drains`, `/incidents`) accept `bbox=min_lng,min_lat,max_lng,max_lat` and `limit=N` for NCR-scale streaming.

### Phase 3 LLM/Search Provider Chain

| Env var | Default | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | — | Tier 1: Gemini + Google Search grounding |
| `GEMINI_MODEL` | `gemini-2.5-flash` | Gemini model name |
| `NVIDIA_API_KEY` | — | Tier 2: NVIDIA NIM chat completions |
| `NVIDIA_BASE_URL` | `https://integrate.api.nvidia.com/v1` | NIM endpoint |
| `NVIDIA_MODEL` | `meta/llama-3.3-70b-instruct` | NIM model |
| `LLM_PROVIDER_PRIORITY` | `gemini,nvidia` | Tier ordering |
| `SERPAPI_API_KEY` | — | Web retrieval for Tier 2 |
| `SEARCH_PROVIDER_PRIORITY` | `gemini,serpapi,none` | Search ordering |
| `WEB_RESEARCH_CACHE_TTL_HOURS` | `168` | Cache lifetime (7 days) |

**Fail-loud:** when all configured providers fail or are absent, `POST .../brief` returns HTTP 503 `{"detail": "Brief is not available due to server-side error"}`. No deterministic fallback prose.

**Cache:** SQLite/Postgres `web_research_cache` table, keyed by `(catchment_slug, hotspot_id, query_hash)`, TTL-based expiry.

### GIS Pipeline Scripts

| Script | Outputs | Notes |
|---|---|---|
| `run_pipeline.py` | H3 scores, zones, drains, parks, underpasses | Renamed from `barapullah_pipeline.py` |
| `fetch_soil_and_sar.py` | `{slug}_soil_summary.json`, `{slug}_sar_flood_mask.geojson` | HiHydroSoil Ksat + HYSOGs250m; OPERA DSWx-S1 SAR |
| `fetch_rainfall_idf.py` | `{slug}_rainfall_idf.json`, `{slug}_rainfall_hyetographs.json` | IMD IDF curves; GPM IMERG (best-effort) |
| `build_ncr_incidents.py` | `{slug}_incidents.csv` | Geocode + clip waterlogging records |
| `build_authority_layers.py` | `{slug}_authority.geojson` | Polygon features with `authority`/`badge`/`basis` props |

## 4. 3D MapLibre Rendering & Z-Order Stack (`CatchmentMap.tsx`)

To avoid blocky extruded flood slabs obscuring roads and buildings, `CatchmentMap.tsx` enforces a strict bottom-to-top cartographic stack anchored below the basemap's `firstSymbolId`:

1. **Basemap & 3D Terrain:** CARTO Dark Matter or Esri World Imagery + separate AWS Terrarium `raster-dem` sources for 3D terrain (`exaggeration: 2.0`) and hillshade (keeping them separate avoids the MapLibre v4 black-canvas bug).
2. **Parks (`ds-parks-fill`, `ds-parks-outline`):** Draped translucent emerald polygons.
3. **Draped, Feathered Floodwater (`ds-zones-fill`, `ds-zones-feather`):** Translucent depth-interpolated water ramp (`10 cm` `#38bdf8` → `30 cm` `#0284c7` → `55 cm` `#2563eb` → `80+ cm` `#e11d48`) with soft blurred shorelines (`line-blur: 4`).
4. **Trunk Drains & Flow Paths (`ds-drains-*`, `ds-flow-beds-*`, `ds-flow-pulses-*`):** D8/road/drain paths use one static GeoJSON source with whole-path opacity pulses. Rainfall scenario changes do not currently drive path advection speed.
5. **Lit 3D OSM Buildings (`drainscope-3d-buildings`):** OpenFreeMap vector extrusions with directional `map.setLight(...)`, `fill-extrusion-vertical-gradient: true`, and atmospheric `map.setSky(...)` fog so buildings rise cleanly out of the draped floodwater.
6. **Basemap Road & Place Labels:** Native symbol layers remain legible above rooftops.
7. **Interactive Markers (`ds-underpasses-pts`, `ds-incidents-pts`, `ds-micro-drains-pts`, `ds-sel-*`):** Clickable pins for street-mapped micro-drains (emerald/amber/crimson), underpasses, and selected-zone connectors.

---

## 5. Depth-Aware Street Flood Shader (`StreetViewModal.tsx`)

The Street View modal offers three tabs over the active Mapillary image:
* **Live 3D Flood:** A custom WebGL GLSL fragment shader combines the Mapillary RGB texture with the 8-bit ground-plane height mask (`u_ground`). Floodwater is occluded by pillars, curbs, and vehicles (`waterLevel - groundH`), darkens a wet asphalt collar above the waterline, renders perspective-foreshortened ripples, and samples inverted planar mirror reflections from the street scene above.
* **Before / After NbS:** Renders current storm depth on the left of a draggable split line (`u_splitX`) and NbS-mitigated depth (`-48%`) on the right at 60 FPS.
* **360° Explore:** Mounts `mapillary-js` so users can move down the street and click **Simulate Flood Here** to re-run depth estimation on the new frame.
