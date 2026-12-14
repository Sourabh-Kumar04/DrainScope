# DrainScope — Full Delhi NCR & Physics Enhancement Roadmap

**Baseline Commit:** `72ea23c` (`main`)
**Last Updated:** 2026-12-14
**Guardrails:** Preserve FastAPI + Next.js 15 + offline GIS architecture. Deterministic hydrological outputs, real open datasets only, explicit uncertainty/provenance disclosures, zero fake data or decorative-only simulations.

---

## Status Dashboard

| Phase | Track | Status | Target Area | Verification Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Config-Driven Multi-Catchment Core & Evidence Baseline | `COMPLETE` (`72ea23c`) | `apps/api`, `apps/web`, `packages/gis-pipeline` | 44 API tests, 9 GIS tests, `next build` green |
| **Phase 1** | Full Delhi NCR Catchments & Multi-Source Datasets | `TODO` | `packages/gis-pipeline`, `apps/api/data` | Manifest SHA-256 valid across all 8 basins + overview |
| **Phase 2** | Physics-Based 2D Rainfall & Surface-Water Solver | `TODO` | `apps/api`, `apps/web` (`FlowSandbox3DModal`) | Mass-balance & monotonicity unit tests pass |
| **Phase 3** | Click-Anywhere Inspector & Self-Explanatory Map Layers | `TODO` | `apps/api`, `apps/web` (`CatchmentMap`) | Click-any-point E2E test + zero-legend legibility check |
| **Phase 4** | Gemini + NVIDIA NIM Synthesis, SerpAPI Fallback & Caching | `TODO` | `apps/api/app/services/gemini_brief.py` | Unit tests for Gemini -> NVIDIA/SerpAPI -> explicit 503 error chain |
| **Phase 5** | Modern UI Upgrade (`motion/react` + `21st.dev` Patterns) | `TODO` | `apps/web/src` | 0 ESLint errors, responsive mobile/desktop, 60fps map |
| **Phase 6** | End-to-End QA, Calibration & Production Deployment | `TODO` | Repo-wide + Vercel / Render | Full pytest + Playwright multi-catchment smoke pass |

---

## Phase 0 — Completed Baseline (Do Not Regress)

- [x] **Config-Driven Engine (`b08ec5d`, `62d1a96`):** Removed hard-coded WSI/IPS weights, risk thresholds, ponding formulas, sandbox physics, corridors, and UI presets into `{slug}_config.json`.
- [x] **Multi-Catchment Switching:** Live `GET /v1/catchments` selector supporting `barapullah` (`78 km²`) and `new-delhi` (`43.47 km²`, real OSM polygon).
- [x] **Grouped Hotspots & Flood Photo Evidence (`72ea23c`):** Added `hotspot_id`, `area_is_exclusive`, distinct hotspot counts on `/hotspots`, and HTTPS flood photo evidence (`image_url`, `image_credit`) on field reports and map popups.
- [x] **Core Open-Data Stack:** Copernicus GLO-30 / FABDEM 30m DEM, ESA WorldCover 10m, OSM drains/parks/roads, Open-Meteo 72h antecedent + 72h forecast, and paginated PDF Zone Briefs.
- [ ] **Cleanup Follow-up (`72ea23c`):** Replace remaining hard-coded `60.0` reference rainfall in `apps/api/app/services/simulation.py` (`get_zone_brief`) with `hcfg["default_rainfall_mm_hr"]` and trim redundant caveat boilerplate in `ZoneBriefModal.tsx`.

---

## Phase 1 — Full Delhi NCR Expansion & Multi-Source Data Integration

### 1.1 Catchment Partitioning (Urban Delhi NCR ~3,600 km²)
- [ ] Create regional overview config `packages/gis-pipeline/configs/delhi-ncr.json` (H3 Res 7 overview + major trunk drains + NCR-wide incident pins).
- [ ] Upgrade `barapullah.json` from the `78 km²` exploratory bounding box to the full South/Central Delhi Barapullah basin polygon (`~139 km²`) using Copernicus GLO-30 (replacing FABDEM fallback).
- [ ] Generate configs and run the full GIS pipeline (`build_catchment.py` → `barapullah_pipeline.py` → `extract_flow_paths.py` → `extract_road_flow.py` → `validate_artifacts.py`) for all remaining NCR basins:
  - [ ] `najafgarh` (West/NW/SW Delhi + Dwarka, Najafgarh Drain outfall)
  - [ ] `shahdara` (East/NE Delhi Trans-Yamuna, Shahdara/Ghazipur outfall)
  - [ ] `gurugram` (GMDA sectors, Badshahpur Drain Leg-3 & Leg-4)
  - [ ] `noida-greater-noida` (Hindon & Yamuna floodplains)
  - [ ] `ghaziabad` (GNN/GDA + Hindon corridor)
  - [ ] `faridabad` (Buriya Nallah & Badkhal belt)
- [ ] Sync all generated artifacts into `apps/api/data/` (or object storage manifest if total repo size exceeds Git/Render limits) and register all basins in `GET /v1/catchments`.

### 1.2 Multi-Source Dataset Ingestion (`packages/gis-pipeline/scripts/`)
- [ ] **Soil & Infiltration (`fetch_soil_and_sar.py`):** Ingest **HiHydroSoil v2.0** ($K_{sat}$ in `mm/hr`, `250 m`) and **NASA HYSOGs250m** (USDA Hydrologic Soil Groups `A–D`) per catchment; sample mean/per-cell $K_{sat}$ and SCS Curve Number into H3 cells and terrain patches.
- [ ] **Observed Satellite Flood Masks (`fetch_soil_and_sar.py`):** Ingest **NASA OPERA DSWx-S1** (`30 m` Sentinel-1 SAR surface water-gain rasters for major monsoon events such as July 2023 Yamuna/NCR floods) as an optional validation overlay (`{slug}_sar_flood_mask.geojson`) with clear radar-shadow limitations noted.
- [ ] **Sub-Hourly & Historical Rainfall (`fetch_rainfall_idf.py`):** Integrate **NASA GPM IMERG v07** (30-min storm hyetographs for historical NCR flood dates) and **IMD `0.25°` gridded rainfall** / Safdarjung IDF curves to calibrate `storm_to_mm` return periods per basin instead of uniform defaults.
- [ ] **NCR Historical Waterlogging Registry (`build_ncr_incidents.py`):**
  - [ ] Parse & geocode Delhi PWD / I&FC Drainage Master Plan & Traffic Police hotspot lists (`169–445` NCT Delhi points) with strict source URLs/document names.
  - [ ] Ingest GMDA / FloodWatch Gurugram dated hotspot records (`2024–2026`).
  - [ ] Curate cited civic/media incident seeds for Noida, Ghaziabad, and Faridabad, clipped to each catchment polygon.
  - [ ] Preserve `barapullah_waterlogging_incidents.csv` checksum or version the validation report (`v2`) cleanly so existing `test_validation_report_declares_incident_file_checksum` stays valid.
- [ ] **Drainage & Authority Mapping (`build_authority_layers.py`):** Extract OSM highway/waterway ownership tags and municipal boundary polygons to build a deterministic jurisdiction lookup (`PWD`, `MCD`, `NDMC`, `I&FC`, `DDA`, `NHAI`, `GMDA`, `MCG`, `NOIDA`, `GNIDA`, `GNN`, `FMDA`).

**Exit Criteria (Phase 1):**
- `validate_artifacts.py` passes with SHA-256 provenance manifests for every active NCR catchment.
- `GET /v1/catchments/{slug}/validation` reports real in-bounds ROC-AUC and top-10% lift across NCT Delhi and Gurugram basins.

---

## Phase 2 — Physics-Based 2D Rainfall & Surface-Water Simulation

### 2.1 Backend Hydrological Solver (`apps/api/app/services/hydro_2d.py` + `simulation.py`)
- [ ] Replace uniform scalar ponding approximations inside patch simulations with a deterministic **2D diffusive-wave / Manning overland flow solver** on the `20 m` patch grid (`48×48` or configurable):
  - [ ] **Rainfall forcing:** Accept constant intensity (`mm/hr`) OR time-varying storm hyetograph (Open-Meteo 72h forecast / GPM IMERG historical storm).
  - [ ] **Infiltration:** Implement **Green-Ampt** (or spatially varying Horton / SCS-CN) infiltration driven by per-cell WorldCover imperviousness + HiHydroSoil $K_{sat}$ + antecedent moisture state.
  - [ ] **Surface routing:** Compute inter-cell flux via Manning's equation ($q = \frac{1}{n} h^{5/3} S^{1/2}$) with adaptive CFL time-stepping to guarantee numerical stability and mass conservation.
  - [ ] **Drainage, Detention & Pumps:** Model OSM drain cells with finite conveyance capacity (degraded by silt/clog %), bioswales/parks with finite storage depth & high $K_{sat}$, underpass sumps, and active pump discharge (`L/s`).
- [ ] Expose `POST /v1/catchments/{slug}/zones/{zone_id}/simulate-2d` (or extend `terrain-patch`) returning deterministic time-stepped depth grids, peak depth (`cm`), total infiltrated volume (`KL`), drained volume (`KL`), and residual ponded volume (`KL`) with mass-balance error `< 1%`.

### 2.2 Frontend 2D/3D Physics Parity (`apps/web/src/components/FlowSandbox3DModal.tsx`)
- [ ] Feed per-cell $K_{sat}$ and roughness ($n$) arrays from the backend terrain patch into the interactive WebGL sandbox so client-side stepping matches the backend hydrological model.
- [ ] Add interactive **hyetograph playback** (`T+0m` → `T+60m` / `T+180m`), showing live water balance bars (Rainfall Input = Infiltrated + Drained/Pumped + Ponded).
- [ ] Ensure interactive edits (carving bioswales, placing pumps, toggling drain clogging) dynamically recompute drainage accumulation and peak depth deterministically.

**Exit Criteria (Phase 2):**
- New unit tests in `apps/api/tests/test_hydro_2d.py` verify: (1) mass conservation within `1%`, (2) monotonic increase of peak ponding with rainfall and clog %, (3) monotonic decrease with higher $K_{sat}$ / bioswales / pumps, and (4) deterministic repeatability.

---

## Phase 3 — Interactive Click-Anywhere Maps & Self-Explanatory Visualization

### 3.1 Click-Any-Location Backend Endpoint (`apps/api/app/routers/catchments.py`)
- [ ] Implement `GET /v1/catchments/{slug}/inspect?lat={lat}&lng={lng}&rainfall_mm_hr=...&projection_years=...&nbs_pct=...` returning a unified `LocationInspectionResponse`:
  - [ ] **Location & Zone Match:** Exact containing/nearest zone (`zone_id`, `hotspot_id`), H3 cell, elevation (`m`), slope, imperviousness (`%`), and soil group ($K_{sat}$).
  - [ ] **Historical Waterlogging Records:** Nearby verified incidents (`<= 1.5 km`) with dates, observed depths, photos, and SAR flood-mask overlap flag.
  - [ ] **Current & Future Predictions:** Screening risk tier, estimated ponding depth (`cm`), rain-to-flood onset (`mm/hr`), and projected `+2yr / +5yr / +10yr` risk delta.
  - [ ] **Responsible Authority / Department:** Deterministic spatial lookup (e.g., `PWD Delhi — Arterial Road` or `GMDA — Badshahpur Leg-3`) with explicit confidence badge (`Verified Registry` vs. `Inferred from OSM Class`).
  - [ ] **Recommended Solutions:** Ranked engineering + NbS interventions tailored to the cell's physical drivers (e.g., sump pump sizing for underpass traps, bioswale detention volume for nearby parks, grate desilting for high drain-deficit corridors).

### 3.2 Self-Explanatory Map Layers (`apps/web/src/components/CatchmentMap.tsx` & `CatchmentWorkspace.tsx`)
- [ ] Wire click-anywhere map interaction (not only existing polygons/pins) to drop a clean coordinate marker and open the slide-over **Location Inspector** backed by `/inspect`.
- [ ] Enforce a unified, intuitive color & visual hierarchy readable without a separate reference guide:
  - [ ] **Predicted Ponding / Risk Zones:** Deep blue/cyan water depth ramp or semantic severity ramp (`Emerald` Safe/Park Detention → `Amber` Moderate → `Orange` High → `Crimson` Critical) with direct on-map callout chips for top critical hotspots.
  - [ ] **Drainage & Flow Paths:** Directional cyan channels scaled by flow accumulation; dashed amber indicators for drain-deficit segments.
  - [ ] **Historical Incidents:** High-contrast circular pins with photo indicator badge when approved flood imagery exists.
  - [ ] **Satellite SAR Mask (Optional Toggle):** Translucent indigo hatched footprint clearly labeled `Observed SAR Water Gain (Jul 2023)`.
- [ ] Add compact inline color-swatch chips directly inside each layer toggle button so users immediately see what each layer represents without opening a separate legend.

**Exit Criteria (Phase 3):**
- Clicking any arbitrary coordinate inside `barapullah`, `new-delhi`, or any new NCR catchment opens the full historical + predictive + authority + solution drawer with zero HTTP errors.

---

## Phase 4 — Search Grounding, NVIDIA NIM & SerpAPI Fallback

### 4.1 LLM Synthesis & Web Grounding Chain (`apps/api/app/services/gemini_brief.py` & `app/config.py`)
- [ ] Add environment settings: `GEMINI_API_KEY`, `GEMINI_MODEL`, `NVIDIA_API_KEY`, `NVIDIA_BASE_URL` (`https://integrate.api.nvidia.com/v1`), `NVIDIA_MODEL` (e.g., `meta/llama-3.3-70b-instruct`), `LLM_PROVIDER_PRIORITY` (`gemini,nvidia`), `SERPAPI_API_KEY`, `SEARCH_PROVIDER_PRIORITY` (`gemini,serpapi,none`), and `WEB_RESEARCH_CACHE_TTL_HOURS` (default `168` = 7 days).
- [ ] Implement a 2-tier provider pipeline with fail-loud error handling for hotspot web research & brief synthesis:
  1. **Tier 1 — Gemini + Google Search Grounding (`GEMINI_API_KEY`):** Call configured Gemini model with `google_search` tool enabled (compatible with Free-tier eligible models or Paid Tier 1's 5,000 free monthly grounded requests). Gracefully detect `429` / `403` / unsupported-tool responses.
  2. **Tier 2 — NVIDIA NIM (`NVIDIA_API_KEY`) + SerpAPI (`SERPAPI_API_KEY`):**
     - **Web Retrieval:** Fall back to SerpAPI (`engine=google`, `250/mo` free tier) querying `"{hotspot_name} {city} waterlogging flood drainage"` for verified organic titles, snippets, dates, and URLs.
     - **Brief Synthesis:** Use NVIDIA NIM's OpenAI-compatible chat-completions endpoint (`NVIDIA_API_KEY`) to synthesize the executive summary and field checklist strictly from fixed zone numbers + verified SerpAPI snippets (or local catchment metrics alone if SerpAPI is unconfigured).
  3. **Fail-Loud Error State (No Deterministic Fallback):** If Gemini, NVIDIA NIM, and SerpAPI are unconfigured, rate-limited, or fail, log the provider error server-side only, return `503 Service Unavailable` with `{"detail": "Brief is not available due to server-side error"}`, and display `"Brief is not available due to server-side error"` in `ZoneBriefModal.tsx` instead of deterministic fallback prose.
- [ ] Persist web research & synthesis results in SQLite (`ScenarioStore`) keyed by `(slug, hotspot_id, query_hash)` so repeated views of the same hotspot consume zero API quota.
- [ ] Surface active provider + cache hit status cleanly in `ZoneBriefResponse` (`gemini_grounded`, `nvidia_serpapi_grounded`, `nvidia_grounded`, `serpapi_grounded`, or `cached`), or display `"Brief is not available due to server-side error"` on failure.

**Exit Criteria (Phase 4):**
- Unit tests in `apps/api/tests/test_search_grounding.py` verify Gemini success, Gemini `429` → NVIDIA NIM + SerpAPI failover, NVIDIA-only synthesis without SerpAPI, `503` response returning `"Brief is not available due to server-side error"` when all providers fail or are unconfigured, and cache hit behavior without live network calls.

---

## Phase 5 — Modern UI Upgrade (`motion/react` + `21st.dev` Patterns)

### 5.1 Animation & Composable Primitives (`apps/web`)
- [ ] Install `motion` (`npm install motion`) and wrap root layout in `<MotionConfig reducedMotion="user">`.
- [ ] Refactor key interactive surfaces using clean `21st.dev`-style composable components aligned to DrainScope's minimalist dark hydro-operations theme (`#090D12` / `#101722` / `#5BB4F8`):
  - [ ] **Slide-Over Location Inspector Drawer:** Spring-animated open/close + staggered reveal of Historical / Predictive / Authority / Solutions sections.
  - [ ] **Animated Tab Indicators (`layoutId`):** Smooth pill transitions across Studio tabs (`Map`, `Hotspots`, `Screener`, `Impact`, `Accuracy`), Zone Brief views, and rainfall presets.
  - [ ] **Numeric KPI Transitions:** Tabular animated counters when switching catchments, rainfall intensity, or NbS sliders.
  - [ ] **Responsive Mobile/Tablet Layout:** Collapsible bottom sheet for controls and inspector on `< 768px` viewports while keeping the full-bleed map interactive.
- [ ] Keep all MapLibre/Deck.gl/Three.js render loops outside React Motion state to guarantee zero frame drops during pan/zoom/3D simulation.

**Exit Criteria (Phase 5):**
- `npm run lint` passes with `0` errors and `npm run build` succeeds cleanly.
- Verified responsive rendering at `1440×900` (desktop) and `390×844` (mobile) in Playwright.

---

## Phase 6 — End-to-End Verification & Review Protocol

- [ ] **Backend Tests:** `(cd apps/api && uv run pytest -v)` — all existing 44+ tests plus new `test_hydro_2d.py`, `test_inspect_endpoint.py`, and `test_search_grounding.py` pass.
- [ ] **GIS Pipeline Tests:** `(cd packages/gis-pipeline && uv run pytest -v)` — all artifact manifests, CRS checks, and soil/SAR ingestion tests pass.
- [ ] **Web Build & Live E2E Smoke:** `(cd apps/web && npm run lint && npm run build)` + Playwright check switching across Delhi NCR catchments, clicking arbitrary map coordinates, running 2D physics sandbox, opening Zone Brief + PDF download, with `0` console/page/HTTP `>=400` errors.
- [ ] **Docs Sync:** Update `docs/ARCHITECTURE.md` and `docs/METHODOLOGY.md` to document HiHydroSoil/HYSOGs250m, OPERA DSWx-S1, 2D Manning solver equations, NCR catchment list, and Gemini / NVIDIA NIM / SerpAPI fallback.

---

## Review Checkpoint Guide
When asking for a progress review, share:
1. `git log -n 10 --oneline`
2. Updated checkboxes in this file (`docs/NCR_ENHANCEMENT_ROADMAP.md`)
3. Latest output of API pytest, GIS pytest, and `npm run build`
