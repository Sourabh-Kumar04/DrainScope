# AI-Assisted Engineering Playbook (Mandatory Guardrails)

## A. UI/UX Rules When Building Frontend With AI
1. **Read `DESIGN.md` First:** Use `docs/DESIGN.md` as the as-built interface guide. Update it when product navigation, interaction patterns, or visual tokens change; do not treat old mockups as current implementation.
2. **Modular Bento Components:** Keep `CatchmentMap`, `TopBar`, `KpiStrip`, `SimulatorDock`, and `HexInspector` cleanly separated instead of generating monolithic pages.
3. **Isolate WebGL Map Lifecycle:** Initialize MapLibre once. Load the optional Deck.gl H3 renderer only when H3 mode is selected, and update its layers reactively so UI state changes do not remount the map canvas.
4. **Explicit Loading & Error States:** Never ship happy-path-only UI. Display subtle glass loaders during recalculation and clear actionable error banners if the backend or Parquet dataset is unavailable.
5. **Evidence With Results:** Keep source, boundary, load, and validation status close to the map layers and decisions they qualify. Distinguish observed reports, open-data assets, deterministic scenarios, and unreviewed CV candidates.

## B. Backend Rules When Building APIs With AI
1. **Contract-First Pydantic Schemas:** Define all request/response models in `app/schemas.py` first so OpenAPI docs and frontend TypeScript interfaces stay strictly synchronized.
2. **Zero Silent Mock Fallbacks:** Return HTTP `503 Service Unavailable` with clear setup instructions when real geospatial data is missing—never fabricate dummy flood scores.
3. **Workspace Isolation:** Version routes (`/v1/...`) and obtain protected workspace identity from a verified principal. Do not trust a caller-supplied workspace header as authorization.
4. **Path Traversal Protection:** Strictly validate catchment slugs (`^[a-z0-9_-]+$`) before resolving Parquet/GeoJSON paths on disk.
5. **Observability & Automated Tests:** Include `/health`, `X-Process-Time-Ms` latency headers, structured logs, and a fast `pytest` suite that runs without 500 MB satellite rasters.
