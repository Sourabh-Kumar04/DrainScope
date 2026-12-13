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
| `{slug}_h3_scores.parquet` | `barapullah_pipeline.py` | `GET /hexes`, `POST /simulate` |
| `{slug}_waterlogging_zones.geojson` | `barapullah_pipeline.py` | `POST /zones/simulate`, `POST /screen` |
| `{slug}_drains.geojson` | `barapullah_pipeline.py` | `GET /drains` |
| `{slug}_parks.geojson` | `barapullah_pipeline.py` | `GET /parks` |
| `{slug}_underpasses.geojson` | `barapullah_pipeline.py` | `GET /underpasses` |
| `{slug}_flow_paths.geojson` | `extract_flow_paths.py` | `GET /flow-paths` (`kind: "overland" \| "drain"`) |
| `{slug}_road_flow.geojson` | `extract_road_flow.py` | `GET /flow-paths` (`kind: "road"`); adjacent source metadata records the Overpass snapshot timestamp when returned |
| `{slug}_micro_drains.geojson` | `extract_micro_drains.py` | `GET /micro-drains` |
| `{slug}_validation.json` | `validate_incidents.py` | `GET /validation` |
| `{slug}_provenance.json` | `barapullah_pipeline.py` + `validate_artifacts.py` | Build-time source/config hashes, raster CRS/resolution/coverage/nodata, raster retrieval metadata, same-response OSM snapshot timestamps per layer, and generated vector/table hashes |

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
| `POST` | `/v1/catchments/street/depth-flood` | Fetches Mapillary frame and computes ground-plane height mask (`Depth-Anything-V2-Small` or NumPy fallback) |

---

Zone briefs use point-based historical records within 2 km of the modeled zone centroid. When Gemini is configured and returns Google Search citations plus the associated search suggestions, its unmodified structured result is shown in a separate research view; the normal screening view and PDF use deterministic telemetry and supplied records. The modeled rainfall threshold is not a guaranteed safe limit, and modeled High/Critical zone footprints are not observed flood extent. PDF export uses the already generated deterministic brief and does not repeat Gemini searches. GIS hotspot components share a `hotspot_id` across mutually exclusive severity band polygons. Zone area sums are enabled only when the served artifact flags these areas as exclusive, preventing legacy nested contours from being counted more than once.

Field incident reports may provide an HTTPS flood-event photo URL and attribution. These are stored on the workspace-scoped report and shown to reviewers; map popups receive the photo only after approval. Mapillary street imagery and simulated flood overlays remain a separate street-context feature and do not claim to depict historical flood events.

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
