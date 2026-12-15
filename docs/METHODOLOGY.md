# Hydrological Methodology & Limitations

All basin-scale calculations in `apps/api/app/services/simulation.py` are **100% deterministic** (zero LLM inference). Regression tests cover API behavior and pipeline condition classification.

---

## 1. Waterlogging Susceptibility Index (`WSI`)

Each H3 cell and organic contour pocket is scored on `[0, 1]` from five normalized physical factors:

$$\text{WSI} = \text{clip}_{[0,1]}\left(0.25 \cdot \text{TWI}_n + 0.20 \cdot \text{Trap}_n + 0.20 \cdot \text{Runoff}_n + 0.20 \cdot \text{DrainDef}_n + 0.15 \cdot S(I)\right)$$

* **Terrain Pooling (`0.25`, $\text{TWI}_n$):** 90th-percentile Topographic Wetness Index derived from the configured 30 m DEM. The checked-in raster-derived artifacts were generated from the FABDEM v1-2 fallback; see the provenance manifest for input hashes and raster metadata.
* **Depression & Underpass Trap (`0.20`, $\text{Trap}_n$):** Equal blend of DEM sink depth (`sink_max_m`) and OSM sunken road underpass presence (`layer=-1`).
* **Concrete Runoff (`0.20`, $\text{Runoff}_n$):** Impervious surface fraction from ESA WorldCover 10 m, adjusted by stress-scenario infill and NbS bio-retention reductions (`0% – 40%`).
* **Mapped Trunk Drain Gap (`0.20`, $\text{DrainDef}_n$):** Distance to nearest OSM waterway/drain, scaled by stress-scenario drain siltation decay and reduced by `28%` (`× 0.72`) when park detention is enabled within `350 m` of a public park `>= 0.25 ha`.
* **Storm Load (`0.15`, $S(I)$):** Continuous rainfall intensity scalar for $I \in [10, 150]\text{ mm/hr}$:
  $$S(I) = \text{clip}_{[0.10, 1.0]}\left(\left(\frac{I}{110.0}\right)^{0.75}\right)$$

### Risk Tiers
* **Critical:** `WSI >= 0.68`
* **High:** `0.52 <= WSI < 0.68`
* **Moderate:** `0.35 <= WSI < 0.52` (organic contour display cutoff defaults to `0.38`)
* **Low:** `WSI < 0.35`

### Analytical `rain_to_flood_mm` Threshold
For every zone, the engine analytically inverts $S(I)$ to report the rainfall intensity (`mm/hr`) at which that pocket crosses into **High** susceptibility (`WSI >= 0.52`), given its current static drivers and active NbS interventions. This is a modeled screening threshold, not a maximum safe rainfall or an official warning level. Hotspot briefs compare summed High/Critical screening-zone areas at the selected intensity with 60 mm/hr under the same scenario assumptions; they do not measure actual inundated area.

### Nested hotspot geometry
The GIS build labels connected areas above the Moderate contour threshold as hotspot groups (`hotspot_id`). Critical, High, and Moderate contour polygons are emitted as mutually exclusive severity bands across the full catchment; stronger bands are claimed before weaker bands, including across nearby components whose smoothed edges meet. `area_ha` is therefore the area of that exclusive band, not the area of the full nested contour. Summing High and Critical band areas avoids double counting. Until the served GeoJSON explicitly marks `area_is_exclusive`, area comparisons are unavailable rather than summing legacy overlapping polygons. This is a screening footprint and does not represent observed flood extent.

### Event photographs
Field reports may include an HTTPS link to an actual flood-event photograph and required attribution. The link and credit are retained with the report; a reviewer must approve the report before its photograph appears in the incident map popup. Mapillary street imagery remains street context and is not labeled as an observed flood photograph unless the submitted evidence identifies it as such. Photo hosts may restrict embedding, so the source link remains available.

---

## 2. "Fix First" Intervention Priority Score (`IPS`)

$$\text{IPS} = \sqrt{\text{WSI} \cdot \text{Impact}_n}$$

where $\text{Impact}_n = 0.55 \cdot \text{ArterialRoadExposure}_n + 0.25 \cdot \text{ParkNbSFeasibility}_n + 0.10$. This prioritizes flood pockets that both disrupt major arterial roads and have nearby public park space for practical bio-retention retrofits.

---

## 3. Zone-Scale Rational Method & Park Detention Screening

For a 1-hour storm at effective intensity $I_{\text{eff}}$ (`mm/hr`):
* Runoff coefficient: $C = 0.25 + 0.65 \cdot \text{Runoff}_n$
* 1-hour runoff volume (`KL`): $V = C \cdot (I_{\text{eff}} / 1000) \cdot \text{Area}_{m^2}$
* Peak flow (`L/s`): $Q = (V \cdot 1000) / 3600$ — **strictly suppressed whenever zone area exceeds `50 ha`** (`rational_method_max_area_ha = 50.0`) because the Rational Method breaks down on larger catchments.
* Screening park bioswale capacity (`KL`): assumes `15%` of a nearby mapped park (`>= 2,500 m²`, within `350 m`) is converted into a `30 cm` shallow detention basin (`0.15 × park_area_sqm × 0.30`).

---

## 4. Illustrative Stress Scenarios (What-If Only)

| Horizon | Impervious Creep | Storm Intensity Multiplier | Drain Siltation Decay |
| :--- | :--- | :--- | :--- |
| **Baseline (`0 yr`)** | `+0.0%` | `1.00×` | `1.00×` |
| **+2 Yr Stress** | `+2.5%` | `1.04×` | `1.05×` |
| **+5 Yr Stress** | `+6.0%` | `1.10×` | `1.12×` |
| **+10 Yr Stress** | `+11.5%` | `1.18×` | `1.22×` |

These are illustrative stress-test multipliers exposed via `GET /v1/catchments/{slug}/methodology` and should not be cited as downscaled CMIP6 climate projections.

---

## 5. Known Limitations

1. **30 m DEM Resolution:** Neither the configured Copernicus GLO-30 source nor the checked-in FABDEM fallback resolves micro-topography such as kerbs, medians, or narrow underpass ramps (hence OSM `layer=-1` is explicitly injected as a structural trap flag). FABDEM v1-2 is CC BY-NC-SA 4.0; commercial use requires separate licensing.
2. **OSM Trunk-Drain Bias:** OSM reliably maps primary nallahs (e.g., Barapullah) but misses minor colony drains—which is why the offline Street-Level Micro-Drainage Mapper (`extract_micro_drains.py`) was introduced to build a ground-level inlet inventory.
3. **Operational Interventions Not in Static DEM:** Active municipal measures (such as PWD pre-deployed sump pumps at Moolchand Underpass or seasonal desilting) can keep structurally high-risk dips clear during real storms.
4. **Monocular Depth Projection Error:** Street-level micro-drain GPS positions are projected from camera coordinates using `compass_angle` and monocular depth (`~3–16 m`) and carry approximate curb-level uncertainty (`±3–8 m`).
5. **Micro-Drain Condition Is a Candidate:** Image labels and color cues are not field verification. New pipeline outputs use `needs_review` when evidence is ambiguous and attach a low heuristic confidence to blockage/silt candidates. The evaluator supports multiple reviewers per frame/candidate and reports raw exact pairwise agreement and nominal Krippendorff alpha. When there are at least 10 multiply reviewed items and at least 80% of 1,000 item-cluster bootstrap replicates yield a defined alpha, it also reports a 95% percentile interval for reviewer agreement. This interval does not measure model performance. No manually labeled set has been completed, so no real-world accuracy, agreement, or uncertainty result is available.
6. **Incident Metrics Are Exploratory:** The published ROC-AUC, PR-AUC, and lift values are in-sample ranking metrics clipped to a configured bounding box. They are not spatial/temporal holdout results and should not be described as predictive accuracy.
7. **Pilot Membership Boundary:** The API and GIS pipeline support a configured Polygon/MultiPolygon. This repository does not include an authoritative Barapullah pilot polygon, so the current pilot uses its explicitly exploratory configured WGS84 bounding box. UI and site-screen responses report which boundary basis is active.

---

## 2D Diffusive-Wave Manning Overland Solver

The `POST .../simulate-2d` endpoint runs a deterministic finite-volume overland-flow solver on a 48×48 terrain patch (default 20 m cells).

**Governing equation (Manning diffusive-wave):**

$$q = \frac{1}{n} h^{5/3} S^{1/2}$$

where $q$ is unit discharge (m²/s), $n$ is Manning roughness, $h$ is water depth (m), and $S = |\Delta\text{WSE}|/\Delta x$ is the water-surface-elevation gradient between adjacent cells.

**Numerical scheme:**
- Cardinal-face finite-volume fluxes (4-connectivity)
- Adaptive CFL: $\Delta t \in [1\text{ s},\ 15\text{ s}]$, safety factor 0.35
- Upwind flux cap at 90% of per-cell available water per step → mass-balance error < 1%

**Green-Ampt infiltration:**

$$f = K_{\text{sat}} \left(1 + \frac{\psi\,\Delta\theta}{F}\right)$$

$K_{\text{sat}}$ from HiHydroSoil prior (or config fallback); $\psi = 0.11$ m (suction head); $\Delta\theta = \phi(1-\text{AMC})$ soil-moisture deficit; $F$ cumulative infiltration. Capped at $8K_{\text{sat}}$ to avoid the initial singularity.

**Sinks:** drain conveyance degraded by clog %; bioswale elevated $K_{\text{sat}}$ + storage depression; pump discharge sink.

**Boundary modes:** `open` (Manning free outfall) or `closed` (zero-flux).

**Caveats:** 48×48 screening patch only. Same ±30 m spatial uncertainty as the screening WSI scores. Not a calibrated basin-scale hydrodynamic model.

---

## Click-Anywhere Location Inspector

**Matching rules (`GET .../inspect`):**
1. Exact point-in-polygon against all displayed screening zones at the requested storm scenario.
2. If no polygon matches: nearest zone centroid within the screener radius (default 220 m), score discounted 15%.
3. If still no match: inside-catchment fallback score with no ponding estimate.

**Responsible Authority badge:**
- `Verified Registry` — point falls inside a polygon in `{slug}_authority.geojson` built from municipal boundary data by `build_authority_layers.py`.
- `Inferred from OSM Class` — no registry polygon matched; authority assigned by OSM highway/waterway class rules in `hydro_defaults.json`.

**SAR flood-mask overlap caveat:** When `{slug}_sar_flood_mask.geojson` exists (from OPERA DSWx-S1 granules), nearby incidents are tagged `sar_flood_mask_overlap: true` if their coordinates fall inside a water-gain polygon. Radar-shadow, layover, and geometric distortion artifacts may cause false positives or negatives; treat as a qualitative cross-reference only, not a verified inundation boundary.
