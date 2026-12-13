# DrainScope Web Studio (`apps/web`)

Next.js 15.5 + TypeScript + MapLibre GL + Deck.gl + Three.js + WebGL frontend.

## Environment Variables (`apps/web/.env.local`)

```env
NEXT_PUBLIC_API_URL=http://localhost:8000
NEXT_PUBLIC_MAPILLARY_TOKEN=MLY|your_mapillary_client_token
```

## Development & Production Build

```bash
cd apps/web
npm install
npm run lint
npm run build
npm run start
```

The Docker image uses a multi-stage standalone production build and runs as an unprivileged user. For Compose or other container builds, pass `NEXT_PUBLIC_API_URL`, OIDC public settings, and optional Mapillary/basemap values as build arguments; Next.js embeds `NEXT_PUBLIC_*` values in browser bundles during `npm run build`, so rebuild the image after changing them. These values are public to browser users and must not contain server secrets.

### Routes
* `/` — Project overview, rainfall scenario preview, and current exploratory validation summary
* `/map` — 2D/3D screening map, rainfall/NbS scenarios, incident and street-inlet layers, forecast context, zone briefs, and flow sandbox
* `/hotspots` — Ranked priority register with risk-tier filters and CSV/GeoJSON exports
* `/screener` — Batch site and portfolio screening (`1–100` coordinates)
* `/impact` — Park detention and scenario sensitivity estimates
* `/about` — Accuracy, methodology, data sources, calibration, field reports, and review queue

The map's Layers panel shows the active pilot-boundary basis, model resolution, validation scope, provenance dates/checksums when recorded, and supporting-layer load status. Deck.gl is loaded only when H3 grid view is selected; the initial contour view does not load the optional H3 renderer.

## Troubleshooting Port 3000 (WSL2)

```bash
fuser -k 3000/tcp || pkill -f "next-server"
npm run start
```
