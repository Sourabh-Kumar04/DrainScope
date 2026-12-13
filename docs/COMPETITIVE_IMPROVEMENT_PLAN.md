# DrainScope Competitive Review and Improvement Plan

**Review date:** 2026-12-13  
**Scope:** Current DrainScope UI and implemented workflows compared with public flood information products and professional drainage modelling software. This is a product-positioning review, not a feature-by-feature procurement evaluation.

## Product position

DrainScope is strongest as an open-data, urban pluvial-flood screening and intervention-prioritization workspace. Its distinct combination is 30 m terrain screening, OSM drainage context, scenario comparisons, site portfolios, park detention estimates, field reports, and street-level micro-drain evidence. It does not currently have the validated live inundation forecast or coupled sewer/surface-water hydraulics advertised by some established alternatives. Keep the product language and UI explicit about that boundary.

## Competitor comparison

| Product | Strengths visible in its public product | DrainScope comparison | Product opportunity |
|---|---|---|---|
| [Google Flood Hub](https://support.google.com/flood-hub/answer/15636593?hl=en) | Public, frequently updated river forecasts, local inundation maps, probability/history layers, gauge details, and alerts. Its map explains coverage and distinguishes higher- and lower-confidence gauges. | DrainScope has more urban asset and intervention context for one pilot catchment, plus user-defined rainfall/NbS scenarios. Its weather forecast context does not drive a validated local pluvial forecast, and the map lacks an at-a-glance confidence/coverage summary. | Show what is observed, modelled, stale, exploratory, or unavailable beside every decision. Add alerts only when a reliable operational forecast feed and escalation policy exist. |
| [Autodesk InfoWorks ICM](https://www.autodesk.com/products/infoworks-icm/overview) | Integrated natural and engineered drainage networks, detailed scenario modelling, planning/design workflows, and collaboration. | DrainScope is much lighter and open-data oriented, but its map screening and scenario controls do not reproduce calibrated 1D/2D sewer hydraulics, asset-network simulation, or engineering design. | Stay focused on early screening and field intelligence. Improve auditable scenario comparison, asset evidence, exports, and handoff to engineering models instead of implying hydraulic equivalence. |
| [FEMA National Risk Index](https://www.fema.gov/flood-maps/products-tools/national-risk-index) | Communicates community-level hazard together with social vulnerability and resilience indicators, with documented data and methodology. | DrainScope gives local terrain/asset-level screening but does not estimate social vulnerability, expected annual loss, or community resilience. FEMA's U.S.-specific datasets are not a direct replacement for a Delhi pilot. | Make the decision question and geographic scale explicit; later add exposure/equity context only with suitable local datasets and transparent methods. |

## UI and feature review

- **Landing page:** Fast entry to core workflows and a useful scenario selector. However, the storm graphic was a generated curve rather than a returned hydrograph, was titled “Live Storm Hydrograph Preview,” and the validation KPI was hard-coded to figures that did not match the served artifact. The park count was also described as “reservoirs” although the source layer contains public parks.
- **Model Map:** The main differentiator: 2D/3D layers, rainfall scenarios, hotspot selection, street evidence, and sandbox. The map is information-dense; the new Coverage & Evidence panel brings provenance, validation scope, boundary basis, and per-layer status into the layer controls. Mobile usability and a lower-end hardware profile remain open.
- **Hotspots / Site Check:** Useful operational triage, sorting, filters, scenario-aware screening, and exports. The product should keep qualifying site scores as screening indicators, not calibrated probabilities, and make boundary limitations prominent at the point of use.
- **Park Impact:** Useful scenario comparison and cost assumptions. Its estimates are assumption-driven; future work should explain input provenance and ranges without presenting scenario sensitivity as statistical confidence.
- **Accuracy / Sources:** Strong methodological disclosure, validation metadata, calibration controls, field reports, and reviewer workflow. A spatial/temporal holdout, authoritative pilot polygon, and independently sourced incident records are prerequisites for stronger predictive claims.
- **Micro-drain evidence:** Distinctive street-level inventory direction, but no representative reviewed image set yet. Keep detections explicitly unverified until reviewers establish measured quality.

## Prioritized implementation roadmap

### P0 — Trustworthy product claims (started)

- [x] Replace the landing page's unsupported “live hydrograph” label/illustration with an accurately described rainfall scenario preview.
- [x] Load validation summary values from the API artifact instead of hard-coding stale metrics; identify the result as in-sample exploratory fit.
- [x] Correct the landing-page park inventory label to match the public-park source layer.
- [ ] Reconcile all public/landing-page numbers with served artifacts and add source/freshness/boundary labels where users make decisions.

### P1 — Decision confidence and provenance in context

- [x] Show data coverage, source date (including an explicit unrecorded state), spatial resolution, validation scope, and per-layer load/count status in the map layer panel; link source citations and checksums to the currently served build.
- [x] Give model outputs clear status labels: historical incident records, cited open-data assets, estimated scenario ponding, and unreviewed CV candidates.
- Keep forecast freshness and forecast/scenario separation visible near map controls and exported briefs.
- [x] Add accessible names, expanded state, and pressed state to the map search, layer panel, metric, basemap, geometry, and layer controls.
- Add accessible legends, mobile-friendly controls, and a first-use path for “inspect hotspot → compare scenario → export brief.”
- [x] Label the pilot extent as an exploratory bbox or configured polygon based on the active API configuration, including on the landing page and map.

Implementation note (2026-12-13): added `GET /v1/catchments/{slug}/data-sources`, backed by the served provenance manifest. The map's Layers panel now shows terrain resolution, validation incident count and scope, data source year/retrieval/snapshot status, artifact basename/checksum, source caveats, and feature counts/load failures for each supporting layer. The methodology endpoint reports the current boundary source; the landing page and map distinguish a configured polygon from the current exploratory bbox. Street inlet detections are labeled as candidates that need field review; public parks are not described as reservoirs. The map legend calls the water-depth layer an estimated scenario output and says it is not observed water depth.

Performance/accessibility note (2026-12-13): Deck.gl map overlay and H3 packages are now imported on demand. A production build passed and reduced `/map` from 539 kB to 236 kB (first-load JS from 659 kB to 356 kB). H3 package load failure presents a retry action; missing H3 data has a separate load/error message. The Layers button exposes expanded state, and metric/basemap/geometry/layer controls expose accessible group and pressed state.

### P2 — Operational workflow depth

- Bring the existing workspace-scoped submit/review/approval flow into a dedicated field-operations view with clear queue ownership and status transitions.
- Add saved comparison sets and reproducible scenario snapshots with inputs, data version, and exportable change summaries.
- Add alerting only after a dependable local forecast source, confidence policy, and delivery/ownership model are established.

### P3 — Evidence and scale

- [x] Lazy-load the optional Deck.gl H3 renderer only after H3 mode is selected, with loading/error/retry feedback. The production map route fell from 539 kB to 236 kB and its first-load JS from 659 kB to 356 kB.
- Acquire the authoritative pilot boundary; do not infer it from an indicative map.
- Secure auditable incident references and a spatially or temporally independent holdout; report confidence intervals and subgroup coverage where the data supports them.
- Complete representative human review of micro-drain imagery before publishing detection metrics.
- Profile the map on lower-end mobile hardware; introduce vector tiles/server-side table operations if measured payloads require them.
- Add local exposure/equity context only when authoritative, appropriately licensed data and a defensible method are available.

## Dependencies and guardrails

P1 data-status indicators should reflect actual API/manifests, never inferred confidence. Predictive claims require independent validation; forecast alerts require an operational source and ownership. Infrastructure provisioning, authoritative geometry, incident provenance/holdout, and reviewed imagery remain external dependencies already listed in `IMPLEMENTATION_PLAN.md`.

