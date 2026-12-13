# DrainScope API (`apps/api`)

Deterministic FastAPI + DuckDB + Pandas backend serving catchment simulations, site screening, downhill flow paths, 3D terrain patches, and offline CV micro-drainage overlays.

## Local Development

```bash
cd apps/api
uv sync
uv run pytest -v
uv run uvicorn app.main:app --reload --port 8000
```

Interactive OpenAPI docs: `http://localhost:8000/docs`

`GET /health` is the lightweight liveness probe. `GET /ready` checks configured GIS artifacts and workspace storage, plus Redis when it is required or configured; it returns `503` and dependency status when the instance cannot serve requests. Docker Compose uses `/ready` for API health.

The API container runs as the dedicated unprivileged `drainscope` user. Its entrypoint assigns the persistent workspace and backup volumes to that user before dropping privileges, including volumes created by an earlier root-based image.

Zone brief JSON and PDF responses include claim context and source references for the model methodology, terrain products, ESA WorldCover, and OpenStreetMap features. The GIS provenance manifest remains the source of truth for the exact DEM raster used by a pipeline build.

`GET /v1/catchments/{slug}/methodology` reports the served DEM product, resolution, caveats, and active boundary source. `GET /v1/catchments/{slug}/data-sources` returns the source citations and available product year, retrieval/source timestamps, artifact filename, checksum, and provenance notes from the served manifest. The web map uses these responses for its Coverage & Evidence panel; unavailable dates are identified as unrecorded rather than inferred from the build date.

Hotspot and site-screen CSV exports, plus hotspot GeoJSON metadata, carry a per-build attribution string derived from the source raster recorded in that manifest. If the manifest cannot identify the DEM product, exports label it unverified instead of assuming Copernicus GLO-30.

The versioned workspace schema supports SQLite and PostgreSQL. Local Docker uses SQLite on a named volume and the optional backup job writes integrity-checked SQLite snapshots with 30-day local retention. Outside development, configure either `DRAINSCOPE_WORKSPACES_DB` to an explicit persistent SQLite path or `DRAINSCOPE_WORKSPACES_DATABASE_URL` with a managed PostgreSQL URL; the API refuses to start without one. For serverless deployments, use the provider's pooled PostgreSQL URL, then configure independent database backups and test restore in that provider. The local Docker backup volume shares its host and is not disaster recovery.

To restore a local snapshot, stop writes and restore it to a new path; the command checks both databases and refuses to overwrite an existing target. After validating the restored store, point the API at that path before restarting it:

```bash
uv run python scripts/restore_workspace_db.py \
  --backup /path/to/backups/drainscope-workspaces-YYYYMMDDTHHMMSSZ.sqlite3 \
  --database /path/to/workspaces-restored.db
```

To move local workspace data to a new, empty PostgreSQL database, stop writes to the SQLite store and run this one-time migration with both URLs supplied through deployment secrets/environment:

```bash
DRAINSCOPE_WORKSPACES_DB=/path/to/workspaces.db \
DRAINSCOPE_WORKSPACES_DATABASE_URL="$DATABASE_URL" \
uv run python scripts/migrate_workspace_db_to_postgres.py
```

The command upgrades the SQLite schema first, refuses a PostgreSQL target that already contains workspace data, copies scenarios and field reports in one transaction, and verifies row counts before commit. Keep the SQLite source backup until the new deployment and its managed backup/restore procedure have been verified.

### OIDC workspace access

Production workspace and compute-heavy APIs require a signed bearer access token. This includes simulations, calibration, terrain patches, street-depth estimation, field reports, and AI-assisted zone briefs. Field reports are scoped to the claimed workspace and remain pending until approved; only approved reports enter that workspace's incident overlay, and calibration additionally requires explicit per-report consent. Configure `OIDC_ISSUER`, `OIDC_AUDIENCE`, and `OIDC_JWKS_URL` on the API, plus `OIDC_WORKSPACE_CLAIM` (default `workspace_id`). The token must contain that workspace claim. Configure `INCIDENT_REVIEWER_SUBJECTS` as a comma-separated allowlist of trusted OIDC `sub` values permitted to review reports; an empty production allowlist makes review endpoints return `503` until configured. The review queue and approve/reject endpoint remain workspace-scoped. Configure the web app's `NEXT_PUBLIC_OIDC_AUTHORITY`, `NEXT_PUBLIC_OIDC_CLIENT_ID`, `NEXT_PUBLIC_OIDC_SCOPE`, and matching workspace claim. Register `/auth/callback` as the browser redirect URI, `/auth/silent-callback` as the silent-renew redirect URI, and the app origin as the post-logout URI. The browser uses Authorization Code with PKCE and session storage; `oidc-client-ts` handles automatic silent renewal, and API calls use the latest stored unexpired user. For local development, leave OIDC unset; the API and web app use workspace `default`, and the local development principal can review reports.

Field reports store their source type, reference, observation timestamp, and separate submission timestamp per record. Optional flood-event photo links must use HTTPS and include attribution. Official-record and media-report submissions require an HTTP(S) reference; field observations and other sources may use an optional free-form identifier. Naive observation timestamps are rejected; the browser converts local input to UTC. Reports enter the incident overlay, including their photo link and credit, only after reviewer approval. Calibration additionally requires `consent_to_calibration=true` from the reporter and a recorded observation timestamp; consent defaults to false. Schema migration v4 backfills existing reports as `field_observation`, with no source reference or calibration consent; migration v5 adds a null observation timestamp; migration v6 adds optional photo URL and attribution fields. The review queue shows these provenance, photo, and consent fields before approval.

Protected workspace operations use a shared Redis sliding-window budget, keyed by the verified workspace claim, across API replicas. Production startup requires `RATE_LIMIT_REDIS_URL` and pings the configured Redis service; set `RATE_LIMIT_REQUESTS_PER_WINDOW` and `RATE_LIMIT_WINDOW_SECONDS` to tune the budget (defaults: 120 requests in any 60-second period). Redis server time keeps replicas aligned. Redis errors fail closed with `503`, and over-budget requests return `429` with `Retry-After` and rate-limit headers. Development and test environments skip the shared limiter. Local Compose starts Redis for shared response caching; production deployments should use a private Redis endpoint with TLS (`rediss://`) and credentials supplied through deployment secrets.

Deterministic site screening and storm simulation responses also use this Redis service when configured. Cache keys include the application and response-schema versions, simulation code and catchment artifact/config checksums, verified workspace, and normalized request parameters; equivalent set ordering and overridden legacy rainfall inputs share a cache entry. Cached responses expire after `SIMULATION_CACHE_TTL_SECONDS` (default 300) and are stored only when they are within `SIMULATION_CACHE_MAX_RESPONSE_BYTES` (default 2 MB). Set either limit to `0` to disable response caching. Oversized results and cache read/write or fingerprint failures fall back to returning the computed response. The separate production rate limiter still requires Redis and fails closed if the service is unavailable.

Forecast responses also use Redis across API replicas when configured. Their shared TTL defaults to 900 seconds and is controlled by `FORECAST_SHARED_CACHE_TTL_SECONDS` (`0` disables the shared cache). Cache age is recalculated from the original UTC retrieval time, and the cache will not extend an older in-process forecast past its remaining freshness window. Concurrent cache misses share a short Redis refresh lease; waiters use the populated result when it arrives and fetch independently after a bounded wait. A process-local refresh lock also coalesces provider calls if Redis is disabled or unavailable. Live forecasts retain the 15-minute window, while fallback forecasts expire after `FORECAST_FALLBACK_CACHE_TTL_SECONDS` (default 60 seconds, maximum 900) so the provider can be retried sooner. The existing per-process provider cache remains active when shared caching is disabled or unavailable.

## CPU-Only Production Deployment

This service **does not require a GPU** or PyTorch in production:
* All heavy DEM hydrology and street-level micro-drain CV detections are precomputed offline in `packages/gis-pipeline/data/out/`.
* `app/services/street_depth.py` automatically falls back to a lightweight NumPy perspective ground-plane estimator if `torch` and `transformers` are not installed.
* Street-depth image downloads accept HTTPS thumbnails only from Mapillary or its Meta image CDN, follow redirects only to those hosts, cap response bytes, and reject decoded images above 20 megapixels.
* Set `DRAINSCOPE_DATA_DIR` if mounting precomputed `.parquet` and `.geojson` artifacts outside the default monorepo path.

## Troubleshooting Port 8000 (WSL2)

```bash
fuser -k 8000/tcp || pkill -f uvicorn
uv run uvicorn app.main:app --reload --port 8000
```
