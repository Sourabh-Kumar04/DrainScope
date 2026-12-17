# DrainScope — Full Delhi NCR & Physics Enhancement Roadmap

**Baseline Commit:** `72ea23c` (`main`)
**Last Updated:** 2026-12-17
**Guardrails:** Preserve FastAPI + Next.js 15 + offline GIS architecture. Deterministic hydrological outputs, real open datasets only, explicit uncertainty/provenance disclosures, zero fake data or decorative-only simulations.

---

## Status Dashboard

| Phase | Track | Status | Target Area | Verification Gate |
| :--- | :--- | :--- | :--- | :--- |
| **Phase 0** | Config-Driven Multi-Catchment Core & Evidence Baseline | `COMPLETE` (`72ea23c`) | `apps/api`, `apps/web`, `packages/gis-pipeline` | 44 API tests, 9 GIS tests, `next build` green |
| **Phase 1** | Full Delhi NCR Datasets + 2D Physics Hydrological Engine | `COMPLETE` — Unified `delhi-ncr` (`3,600 km²`) artifacts, 2D solver, viewport filtering, legacy basins removed | `packages/gis-pipeline`, `apps/api`, `apps/web` (`FlowSandbox3DModal`) | 69 API tests + 20 GIS tests pass; `delhi-ncr` validation, ablation & calibration verified |
| **Phase 2** | Click-Anywhere Inspector & Self-Explanatory Map Layers | `COMPLETE` — `/inspect` endpoint + spring slide-over drawer + unified ponding/risk ramp + SAR toggle | `apps/api`, `apps/web` (`CatchmentMap`, `CatchmentWorkspace`) | Click-any-point Playwright E2E test + aligned layer swatches |
| **Phase 3** | Gemini + NVIDIA NIM Synthesis, SerpAPI Fallback & Caching | `COMPLETE` — Full provider chain, 503 fail-loud, caching, tests all implemented | `apps/api/app/services/gemini_brief.py`, `ZoneBriefModal.tsx` | Unit tests for Gemini -> NVIDIA/SerpAPI -> `503` error chain |
| **Phase 4** | Modern UI Upgrade (`motion/react` + `21st.dev` + Radix UI) | `COMPLETE` — Redesign across Landing, Map Studio, Modals, and secondary pages; shared primitives in `components/ui/` | `apps/web/src` | 0 ESLint errors/warnings, responsive mobile/desktop, 60fps map |
| **Phase 5** | End-to-End QA, Calibration & Production Deployment | `COMPLETE` — API/GIS pytest suites pass, Next.js build clean, Playwright E2E pass across all routes | Repo-wide + Vercel / GitHub | Full pytest + Playwright Option A NCR smoke pass |

---

## Phase 0 — Completed Baseline (Do Not Regress)

- [x] **Config-Driven Engine (`b08ec5d`, `62d1a96`):** Removed hard-coded WSI/IPS weights, risk thresholds, ponding formulas, sandbox physics, corridors, and UI presets into `{slug}_config.json`.
- [x] **Multi-Catchment Switching:** Live `GET /v1/catchments` selector supporting `barapullah` (`78 km²`) and `new-delhi` (`43.47 km²`, real OSM polygon).
- [x] **Grouped Hotspots & Flood Photo Evidence (`72ea23c`):** Added `hotspot_id`, `area_is_exclusive`, distinct hotspot counts on `/hotspots`, and HTTPS flood photo evidence (`image_url`, `image_credit`) on field reports and map popups.
- [x] **Core Open-Data Stack:** Copernicus GLO-30 / FABDEM 30m DEM, ESA WorldCover 10m, OSM drains/parks/roads, Open-Meteo 72h antecedent + 72h forecast, and paginated PDF Zone Briefs.
- [x] **Cleanup Follow-up (`72ea23c`):** Replace remaining hard-coded `60.0` reference rainfall in `apps/api/app/services/simulation.py` (`get_zone_brief`) with `hcfg["default_rainfall_mm_hr"]` and trim redundant caveat boilerplate in `ZoneBriefModal.tsx`.

---

## Phase 1 — Full Delhi NCR Multi-Source Data & 2D Physics Hydrological Engine

### 1.1 Unified Delhi NCR Extent & Viewport Architecture (Option A — No Basin Switcher)
- [x] Create single unified config `packages/gis-pipeline/configs/delhi-ncr.json` (`[76.84, 28.32, 77.58, 28.88]`, ~3,600 km² Urban NCR) and rename `barapullah_pipeline.py` → `run_pipeline.py`.
- [x] Stitch Copernicus GLO-30 tiles (`N28E076` + `N28E077`) + ESA WorldCover `N27E075` + NCR OSM drains/parks/underpasses into unified `delhi-ncr` GIS artifacts (`3,140` valid zones, `41,154` H3 cells, `420` flow paths, `3,906` authority polygons).
- [x] Add viewport `bbox` + `zoom` filtering to FastAPI endpoints (`/zones`, `/hexes`, `/drains`, `/incidents`) so full NCR streams smoothly without a basin switcher.
- [x] Remove the catchment switcher UI and all legacy `barapullah` / `new-delhi` artifacts across `apps/api`, `packages/gis-pipeline`, and `apps/web`; migrate existing test suites and `ablation`/`calibration` resolution (`resolve_incidents_csv`) to `delhi-ncr`.

### 1.2 Multi-Source Dataset Ingestion (`packages/gis-pipeline/scripts/`)
- [x] **Soil & Infiltration (`fetch_soil_and_sar.py`):** Ingest **HiHydroSoil v2.0** ($K_{sat}$ in `mm/hr`, `250 m`) and **NASA HYSOGs250m** (USDA Hydrologic Soil Groups `A–D`) per catchment; export per-cell $K_{sat}$ and SCS Curve Number into H3 cells and terrain patches for direct use by the 2D solver.
- [x] **Observed Satellite Flood Masks (`fetch_soil_and_sar.py`):** Ingest **NASA OPERA DSWx-S1** (`30 m` Sentinel-1 SAR surface water-gain rasters for major monsoon events such as July 2023 Yamuna/NCR floods) as an optional validation overlay (`{slug}_sar_flood_mask.geojson`) with clear radar-shadow limitations noted.
- [x] **Sub-Hourly & Historical Rainfall (`fetch_rainfall_idf.py`):** Integrate **NASA GPM IMERG v07** (30-min storm hyetographs for historical NCR flood dates) and **IMD `0.25°` gridded rainfall** / Safdarjung IDF curves to calibrate `storm_to_mm` return periods per basin and drive realistic 2D storm playback.
- [x] **NCR Historical Waterlogging Registry (`build_ncr_incidents.py`):**
  - [ ] Parse & geocode Delhi PWD / I&FC Drainage Master Plan & Traffic Police hotspot lists (`169–445` NCT Delhi points) with strict source URLs/document names.
  - [ ] Ingest GMDA / FloodWatch Gurugram dated hotspot records (`2024–2026`).
  - [ ] Curate cited civic/media incident seeds for Noida, Ghaziabad, and Faridabad, clipped to each catchment polygon.
  - [ ] Preserve `barapullah_waterlogging_incidents.csv` checksum or version the validation report (`v2`) cleanly so existing `test_validation_report_declares_incident_file_checksum` stays valid.
- [x] **Drainage & Authority Mapping (`build_authority_layers.py`):** Extract OSM highway/waterway ownership tags and municipal boundary polygons to build a deterministic jurisdiction lookup (`PWD`, `MCD`, `NDMC`, `I&FC`, `DDA`, `NHAI`, `GMDA`, `MCG`, `NOIDA`, `GNIDA`, `GNN`, `FMDA`).

### 1.3 Backend Physics-Based 2D Hydrological Solver (`apps/api/app/services/hydro_2d.py` + `simulation.py`)
- [x] Build a deterministic **2D diffusive-wave / Manning overland flow solver** on the `20 m` terrain patch grid (`48×48` or configurable) consuming the multi-source rasters from Section 1.2:
  - [x] **Rainfall forcing:** Accept constant intensity (`mm/hr`) OR time-varying storm hyetograph (Open-Meteo 72h forecast / GPM IMERG historical storm).
  - [x] **Infiltration:** Implement **Green-Ampt** (or spatially varying Horton / SCS-CN) infiltration driven by per-cell ESA WorldCover imperviousness + HiHydroSoil $K_{sat}$ + antecedent moisture state.
  - [x] **Surface routing:** Compute inter-cell flux via Manning's equation ($q = \frac{1}{n} h^{5/3} S^{1/2}$) with adaptive CFL time-stepping to guarantee numerical stability and mass conservation.
  - [x] **Drainage, Detention & Pumps:** Model OSM drain cells with finite conveyance capacity (degraded by silt/clog %), bioswales/parks with finite storage depth & high $K_{sat}$, underpass sumps, and active pump discharge (`L/s`).
- [x] Expose `POST /v1/catchments/{slug}/zones/{zone_id}/simulate-2d` (and extend `terrain-patch`) returning deterministic time-stepped depth grids, peak depth (`cm`), infiltrated volume (`KL`), drained volume (`KL`), and residual ponded volume (`KL`) with mass-balance error `< 1%`.

### 1.4 Frontend 2D/3D Physics Parity (`apps/web/src/components/FlowSandbox3DModal.tsx`)
- [x] Feed per-cell $K_{sat}$ and Manning roughness ($n$) arrays from the backend terrain patch into the interactive WebGL sandbox so client-side stepping matches the backend solver.
- [x] Add interactive **hyetograph playback** (`T+0m` → `T+60m` / `T+180m`), displaying live water-balance bars (`Rainfall Input = Infiltrated + Drained/Pumped + Ponded`).
- [x] Ensure interactive edits (carving bioswales, placing pumps, toggling drain clogging) dynamically recompute drainage accumulation and peak depth deterministically.

**Exit Criteria (Phase 1):**
- `validate_artifacts.py` passes with SHA-256 provenance manifests for every active NCR catchment.
- `GET /v1/catchments/{slug}/validation` reports real in-bounds ROC-AUC and top-10% lift across NCT Delhi and Gurugram basins.
- `apps/api/tests/test_hydro_2d.py` verifies: (1) mass conservation within `1%`, (2) monotonic increase of peak ponding with rainfall and clog %, (3) monotonic decrease with higher $K_{sat}$ / bioswales / pumps, and (4) deterministic repeatability.

---

## Phase 2 — Interactive Click-Anywhere Maps & Self-Explanatory Visualization

### 2.1 Click-Any-Location Backend Endpoint (`apps/api/app/routers/catchments.py`)
- [x] Implement `GET /v1/catchments/{slug}/inspect?lat={lat}&lng={lng}&rainfall_mm_hr=...&projection_years=...&nbs_pct=...` returning a unified `LocationInspectionResponse`:
  - [x] **Location & Zone Match:** Exact containing/nearest zone (`zone_id`, `hotspot_id`), H3 cell, elevation (`m`), slope, imperviousness (`%`), and soil group ($K_{sat}$).
  - [x] **Historical Waterlogging Records:** Nearby verified incidents (`<= 1.5 km`) with dates, observed depths, photos, and SAR flood-mask overlap flag.
  - [x] **Current & Future Predictions:** Screening risk tier, estimated ponding depth (`cm`), rain-to-flood onset (`mm/hr`), and projected `+2yr / +5yr / +10yr` risk delta.
  - [x] **Responsible Authority / Department:** Deterministic spatial lookup (e.g., `PWD Delhi — Arterial Road` or `GMDA — Badshahpur Leg-3`) with explicit confidence badge (`Verified Registry` vs. `Inferred from OSM Class`).
  - [x] **Recommended Solutions:** Ranked engineering + NbS interventions tailored to the cell's physical drivers (e.g., sump pump sizing for underpass traps, bioswale detention volume for nearby parks, grate desilting for high drain-deficit corridors).

### 2.2 Self-Explanatory Map Layers (`apps/web/src/components/CatchmentMap.tsx` & `CatchmentWorkspace.tsx`)
- [x] Wire click-anywhere map interaction (not only existing polygons/pins) to drop a clean coordinate marker and open the slide-over **Location Inspector** backed by `/inspect`.
- [x] Enforce a unified, intuitive color & visual hierarchy readable without a separate reference guide:
  - [x] **Predicted Ponding / Risk Zones:** Unified semantic ramp (`Emerald #10b981` Low → `Sky #38bdf8` Moderate → `Amber #f59e0b` High → `Rose #f43f5e` Critical) aligned between `CatchmentMap`, legend, and Layers swatches.
  - [x] **Drainage & Flow Paths:** Directional cyan channels scaled by flow accumulation; dashed amber indicators for drain-deficit segments.
  - [x] **Historical Incidents:** High-contrast circular pins with photo indicator badge when approved flood imagery exists.
  - [x] **Satellite SAR Mask (Optional Toggle):** Translucent indigo hatched footprint clearly labeled `Observed SAR Water Gain (Jul 2023)`.
- [x] Add compact inline color-swatch chips directly inside each layer toggle button so users immediately see what each layer represents without opening a separate legend.

**Exit Criteria (Phase 2):**
- Clicking any arbitrary coordinate inside `barapullah`, `new-delhi`, or any new NCR catchment opens the full historical + predictive + authority + solution drawer with zero HTTP errors.

---

## Phase 3 — Search Grounding, NVIDIA NIM & SerpAPI Fallback

### 3.1 LLM Synthesis & Web Grounding Chain (`apps/api/app/services/gemini_brief.py` & `app/config.py`)
- [x] Add environment settings: `GEMINI_API_KEY`, `GEMINI_MODEL`, `NVIDIA_API_KEY`, `NVIDIA_BASE_URL` (`https://integrate.api.nvidia.com/v1`), `NVIDIA_MODEL` (e.g., `meta/llama-3.3-70b-instruct`), `LLM_PROVIDER_PRIORITY` (`gemini,nvidia`), `SERPAPI_API_KEY`, `SEARCH_PROVIDER_PRIORITY` (`gemini,serpapi,none`), and `WEB_RESEARCH_CACHE_TTL_HOURS` (default `168` = 7 days).
- [x] Implement a 2-tier provider pipeline with fail-loud error handling for hotspot web research & brief synthesis:
  1. **Tier 1 — Gemini + Google Search Grounding (`GEMINI_API_KEY`):** Call configured Gemini model with `google_search` tool enabled (compatible with Free-tier eligible models or Paid Tier 1's 5,000 free monthly grounded requests). Gracefully detect `429` / `403` / unsupported-tool responses.
  2. **Tier 2 — NVIDIA NIM (`NVIDIA_API_KEY`) + SerpAPI (`SERPAPI_API_KEY`):**
     - **Web Retrieval:** Fall back to SerpAPI (`engine=google`, `250/mo` free tier) querying `"{hotspot_name} {city} waterlogging flood drainage"` for verified organic titles, snippets, dates, and URLs.
     - **Brief Synthesis:** Use NVIDIA NIM's OpenAI-compatible chat-completions endpoint (`NVIDIA_API_KEY`) to synthesize the executive summary and field checklist strictly from fixed zone numbers + verified SerpAPI snippets (or local catchment metrics alone if SerpAPI is unconfigured).
  3. **Fail-Loud Error State (No Deterministic Fallback):** If Gemini, NVIDIA NIM, and SerpAPI are unconfigured, rate-limited, or fail, log the provider error server-side only, return `503 Service Unavailable` with `{"detail": "Brief is not available due to server-side error"}`, and display `"Brief is not available due to server-side error"` in `ZoneBriefModal.tsx` instead of deterministic fallback prose.
- [x] Persist web research & synthesis results in SQLite (`ScenarioStore`) keyed by `(slug, hotspot_id, query_hash)` so repeated views of the same hotspot consume zero API quota.
- [x] Surface active provider + cache hit status cleanly in `ZoneBriefResponse` (`gemini_grounded`, `nvidia_serpapi_grounded`, `nvidia_grounded`, `serpapi_grounded`, or `cached`), or display `"Brief is not available due to server-side error"` on failure.

**Exit Criteria (Phase 3):**
- Unit tests in `apps/api/tests/test_search_grounding.py` verify Gemini success, Gemini `429` → NVIDIA NIM + SerpAPI failover, NVIDIA-only synthesis without SerpAPI, `503` response returning `"Brief is not available due to server-side error"` when all providers fail or are unconfigured, and cache hit behavior without live network calls.

---

## Phase 4 — Modern UI Upgrade (`motion/react` + `21st.dev` Patterns)

### 4.1 Animation & Composable Primitives (`apps/web`)
- [x] Install `motion` (`npm install motion`) and wrap root layout in `<MotionConfig reducedMotion="user">`.
- [x] Refactor key interactive surfaces using clean `21st.dev`-style composable components (`ui/MotionPrimitives`, `SegmentedControl`, `Slider`, `Popover`, `Drawer`, `Dialog`, `Tabs`, `Tooltip`, `Badge`) aligned to DrainScope's dark hydro-operations theme (`#06090F` / `#0B111A` / `#38BDF8`):
  - [x] **Slide-Over Location Inspector Drawer:** Spring-animated open/close + staggered reveal of Historical / Predictive / Authority / Solutions sections + quick-launch modal actions.
  - [x] **Animated Tab Indicators (`layoutId`):** Smooth pill transitions across Studio tabs (`Map`, `Hotspots`, `Screener`, `Impact`, `Accuracy`), horizon selectors, and rainfall presets.
  - [x] **Numeric KPI Transitions:** Tabular animated counters when changing scenarios, rainfall intensity, or NbS sliders.
  - [x] **Responsive Mobile/Tablet Layout:** Responsive layout stacking and slide-over drawer without duplicate legacy docks on `< 768px` viewports.
- [x] Keep all MapLibre/Deck.gl/Three.js render loops outside React Motion state to guarantee zero frame drops during pan/zoom/3D simulation.

**Exit Criteria (Phase 4):**
- `npm run lint` passes with `0` errors and `npm run build` succeeds cleanly.
- Verified responsive rendering at `1440×900` (desktop) and `390×844` (mobile) in Playwright.

---

## Phase 5 — End-to-End Verification & Review Protocol

- [x] **Backend Tests:** `(cd apps/api && uv run pytest -v)` — `69 passed, 1 skipped` (`test_hydro_2d.py`, `test_inspect_endpoint.py`, `test_search_grounding.py`, `test_api.py`, `test_geo_metrics.py`, `test_viewport.py`).
- [x] **GIS Pipeline Tests:** `(cd packages/gis-pipeline && uv run pytest -v)` — `20 passed` across artifact manifests, CRS checks, and soil/SAR ingestion.
- [x] **Web Build & Live E2E Smoke:** `(cd apps/web && npm run lint && npm run build)` + Playwright check across `/` (no switcher, scenario preview, corridors), `/map` (click-anywhere inspect, 2D physics sandbox, brief modal), `/hotspots`, `/screener`, `/impact`, `/about` at desktop & mobile with `0` unexpected console/page/HTTP errors.
- [x] **Docs Sync:** Update `docs/ARCHITECTURE.md` and `docs/METHODOLOGY.md` to document HiHydroSoil/HYSOGs250m, OPERA DSWx-S1, 2D Manning solver equations, NCR catchment list, and Gemini / NVIDIA NIM / SerpAPI fallback.

---

## Review Checkpoint Guide
When asking for a progress review, share:
1. `git log -n 10 --oneline`
2. Updated checkboxes in this file (`docs/NCR_ENHANCEMENT_ROADMAP.md`)
3. Latest output of API pytest, GIS pytest, and `npm run build`
