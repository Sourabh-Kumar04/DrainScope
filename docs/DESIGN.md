# DrainScope Interface Guide

This document describes the current web interface in `apps/web`. Keep it aligned with the product as built; proposals belong in `COMPETITIVE_IMPROVEMENT_PLAN.md` until implemented.

## Product framing

DrainScope is an urban pluvial-flood screening and intervention-prioritization workspace covering a unified Delhi NCR (~3,600 km²) extent. It presents deterministic scenario estimates, open-data assets, historical incident records, and candidate street-inlet detections. Do not frame the map as a live local inundation forecast, an engineering-grade hydraulic model, or a verified municipal basin boundary.

## Navigation and workflow

The workspace navigation links to Model Map (`/map`), Hotspots (`/hotspots`), Site Check (`/screener`), Park Impact (`/impact`), and Accuracy (`/about`). The landing page (`/`) introduces the product and links into these tasks.

The intended operational path is:

1. Inspect a modeled zone and its mapped drainage/park context.
2. Change rainfall, stress horizon, or NbS assumptions and compare the scenario.
3. Review source, boundary, and evidence status.
4. Open a zone brief, submit/review field evidence where appropriate, or export the site/hotspot results.

## Map workspace

- Desktop uses a split map and telemetry layout; smaller viewports stack the map and telemetry panel vertically.
- Map controls select 2D/3D view, layers, metric, basemap, zones/H3 geometry, storm timeline, and rainfall intensity.
- The Layers panel provides source provenance, model resolution, validation scope, boundary basis, and per-layer load/count status. Missing source dates are stated as unrecorded.
- H3 rendering is optional and its Deck.gl packages load only after H3 Grid is selected. Loading, API failure, and renderer failure have distinct feedback.
- Flow geometry is static and uses a paint-opacity pulse. Rainfall changes scenario estimates; it does not change path advection.
- The ponding legend identifies the color ramp as an estimated scenario output and says it is not observed water depth.
- Inlet points are candidates requiring field review. Historical incident records, public parks, OSM drains, and workspace-approved reports retain their separate meanings.

## Visual system

- **Canvas:** `#06090F` obsidian void with raised panels at `#0B111A` and subtle slate separators (`border-slate-800`).
- **Primary interaction:** sky blue `#38BDF8` (`#7DD3FC`) with accessible Radix UI primitives (`@radix-ui/react-*`) and `motion/react` spring transitions (`SegmentedControl`, `Slider`, `SpotlightCard`, `AnimatedNumber`).
- **Evidence and relief:** emerald `#10B981` / `#34D399`; moderate sky `#38BDF8`; high amber `#F59E0B`; critical status uses rose `#F43F5E`.
- **Type:** system sans-serif for body copy and a system monospace stack for compact telemetry and numeric controls.
- **Layout:** dense, map-first desktop workspace with compact bordered controls; content pages use wider readable columns, responsive KPI grids, and horizontally scrollable tables where needed.
- **Motion:** use transitions for selection, map navigation, and storm playback. Keep controls responsive and do not animate static flow geometry as if it were a live hydraulic simulation.

## Content and accessibility rules

- Put the decision-relevant caveat beside the result it qualifies. Separate forecasts from analyst-selected scenarios.
- Use “configured bbox” or “configured polygon” according to the active API configuration. The current bbox is exploratory; it is not the authoritative drainage basin.
- Describe model values as screening estimates. Do not imply probability or independent predictive validation when the available metrics are in-sample.
- Use button pressed/expanded state, accessible labels for icon-only controls, visible keyboard focus, and status/error announcements for asynchronous data.
- Keep attribution and license notes available in source panels, briefs, and exports.
