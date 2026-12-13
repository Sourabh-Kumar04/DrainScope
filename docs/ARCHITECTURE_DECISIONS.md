# Architecture Decision Records — Initial decisions and current status

These records began as Phase 1 design notes. Status lines below describe the current repository; deployment dependencies and later implementation details are recorded in `IMPLEMENTATION_PLAN.md`.

## ADR-01: Elevation Data & Commercial SaaS Licensing
- **Current status:** The pipeline supports a configured Copernicus GLO-30 source with a FABDEM fallback. The checked-in raster-derived artifacts use FABDEM v1-2, as recorded in `packages/gis-pipeline/data/out/barapullah_provenance.json`; commercial distribution requires separate FABDEM authorization or a rebuild from a commercially licensed source.
- **Decision:** Dual-mode 30m DEM configuration — **FABDEM v1-2** (bare-earth DTM, `CC BY-NC-SA 4.0`) for research/mentor validation, and **Copernicus GLO-30** (open commercial license) for instant setup and commercial SaaS tiers.
- **Why:** FABDEM removes building and tree height bias natively for cleaner urban sink depth and TWI; abstracting the raster filename behind `configs/*.json` allows swapping between Copernicus and FABDEM with zero pipeline code changes.
- **Better Alternative (At Scale):** Commercial 1m–5m UAV/LiDAR DEMs or height-masked Copernicus GLO-30 using Google Open Buildings footprints.

## ADR-02: Organic 30m Waterlogging Contours Over Blocky 3D Hexagons
- **Current status:** Both smoothed zones and H3 grid are available. H3 rendering is optional and its Deck.gl packages load only when the user selects H3 Grid.
- **Decision:** Extract Gaussian-smoothed 30m continuous flood-risk contours (`{slug}_waterlogging_zones.geojson`) alongside real OSM drains, parks (`>=0.25 ha`), and `layer=-1` underpass pins, while keeping the H3 Res-9 Parquet table for backward-compatible analytics.
- **Why:** 3D H3 hexagon carpets obscure South Delhi streets and drains; organic 2D contours follow real topographic pooling pockets and visually shrink as NbS interventions bring zones below the pooling threshold (`<0.38`).
- **Better Alternative (At Scale):** Pre-computed 2D Shallow Water Equation (`Landlab OverlandFlow`) depth rasters for high-priority corridors (Phase 4).

## ADR-03: Deterministic Hydrology Core + Continuous Rain & Timeline Projection
- **Current status:** Scenario math and screening scores remain deterministic; Gemini is optional for grounded zone briefs and the PDF reports disclose which synthesis mode was used. Rainfall scenarios do not advect the displayed static flow paths. Validation metrics currently describe exploratory in-sample fit.
- **Decision:** Keep 100% of scoring, Rational Method 1-hr runoff volume (`KL`) / peak discharge (`L/s`) screening, driver attribution, `10–150 mm/hr` rainfall scaling, and `Now / +2 / +5 / +10 Yr` urban projection math deterministic in FastAPI (`apps/api/app/services/simulation.py`).
- **Why:** Keeps scenario values reproducible and makes the projection assumptions (concrete creep, rainfall multiplier, drain decay) inspectable. Do not promise a response-time target without production measurements.
- **Optional narrative synthesis:** The API can use a configurable Gemini model with a structured response and temperature `0.2` to generate source-grounded zone briefs. Deterministic briefs remain available when the provider is unavailable or unconfigured.

## ADR-04: Spatial Serving and Workspace Persistence
- **Current status:** DuckDB/Pandas continue to serve the precomputed GIS model. Workspace scenarios and field reports use a versioned SQLite or PostgreSQL store. PostgreSQL support is implemented; production provisioning, independent backups, and restore validation remain deployment work. PostGIS is not currently used.
- **Decision:** Keep spatial scoring over the checked-in Parquet/GeoJSON assets and use the smallest durable store appropriate for workspace records.
- **Why:** This keeps the GIS serving path separate from authentication and workspace persistence while supporting local development and managed PostgreSQL deployments.

## ADR-05: Map Rendering Stack (MapLibre GL JS + Deck.gl)
- **Current status:** MapLibre renders the Carto Dark Matter or Esri imagery basemap, terrain, map features, and OSM buildings. Deck.gl's H3 overlay loads on demand; Three.js powers the local terrain sandbox. Mapillary provides street imagery and frame navigation.
- **Decision:** Use MapLibre for the interactive map, Deck.gl for the optional H3 grid, and Three.js for the isolated 3D sandbox.
- **Why:** The optional renderer keeps the default map route lighter, while each rendering library stays scoped to the feature that needs it.
