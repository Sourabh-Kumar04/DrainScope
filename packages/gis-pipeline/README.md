# DrainScope Offline GIS & CV Pipeline (`packages/gis-pipeline`)

Runs offline on a developer workstation (WSL2 + NVIDIA RTX 3050) or Kaggle T4 GPU to build static Parquet/GeoJSON artifacts served by the CPU-only FastAPI backend.

## Pipeline Scripts

| Script | Output (`data/out/`) | Purpose |
| :--- | :--- | :--- |
| `scripts/barapullah_pipeline.py` | `{slug}_h3_scores.parquet`, `{slug}_waterlogging_zones.geojson`, `{slug}_drains/parks/underpasses.geojson` | Core configured 30 m DEM + 10 m ESA WorldCover + OSM hydrological scoring |
| `scripts/extract_flow_paths.py` | `{slug}_flow_paths.geojson` | WhiteboxTools D8 depression breaching & up to 420 simplified overland streamlines |
| `scripts/extract_road_flow.py` | `{slug}_road_flow.geojson` | Fetches OSM arterial/collector roads via Overpass & orients 650 segments downhill via DEM |
| `scripts/extract_micro_drains.py` | `{slug}_micro_drains.geojson` | Scans Mapillary imagery with `Grounding-DINO-Tiny` + `Depth-Anything-V2-Small` to map unmapped kerbside storm grates & clogs |
| `scripts/extract_micro_drains.py` | `{slug}_micro_drain_*_review.csv` | Writes per-frame and per-detection annotation templates, including frames with zero detections and scan failures |
| `scripts/evaluate_micro_drain_reviews.py` | User-selected JSON report | Computes frame-presence precision/recall, candidate validity precision, condition-class precision/recall, raw pairwise agreement, nominal Krippendorff alpha, and a guarded item-cluster bootstrap interval |
| `scripts/validate_incidents.py` | `{slug}_validation.json` | Evaluates WSI against geocoded historical waterlogging incidents (ROC-AUC, PR-AUC, Lift) |

Organic zone GeoJSON groups severity polygons with `hotspot_id`. Each connected Moderate-or-higher component is divided into mutually exclusive Critical, High, and Moderate bands; `area_ha` describes only that band and `area_is_exclusive` allows safe area aggregation without counting nested contours twice. Rebuild and redeploy the zone artifact for these fields to appear in the API.
| `scripts/validate_artifacts.py` | `{slug}_provenance.json` | Checks raster CRS, catchment coverage, resolution and valid-pixel fractions; checks vector CRS, geometry and extent; hashes inputs and outputs |

## Quick Run

```bash
cd packages/gis-pipeline
export UV_LINK_MODE=copy

uv run python scripts/extract_road_flow.py --config configs/barapullah.json
uv run python scripts/validate_artifacts.py --config configs/barapullah.json
HF_HUB_DISABLE_IMPLICIT_TOKEN=1 uv run python scripts/extract_micro_drains.py \
  --config configs/barapullah.json --corridor all --max-images 80
```

The core pipeline runs artifact validation automatically before reporting success. The standalone command is useful after independently rebuilding flow, road, micro-drain, or validation layers. Flow extraction clips/reprojects its source DEM to the configured buffered pilot extent before D8 tracing.

When a verified pilot boundary becomes available, add its GeoJSON to `data/out/` and set `catchment_boundary_filename` in the catchment config. The API uses that Polygon/MultiPolygon for site membership, field-report admission, incident overlays, and calibration filtering; `validate_incidents.py` uses it to clip validation incidents and labels the evaluation scope accordingly. Artifact validation requires a local, valid, non-empty polygon layer and records its checksum. With no configured file, the pilot remains bbox-based and exploratory. The current repository does not contain an authoritative Barapullah pilot polygon.

## Micro-Drain Review Workflow

After running the micro-drain extractor, review both generated CSVs:

- In `*_frames_review.csv`, mark `ground_truth_drain_present` as `yes` or `no` for every frame with `model_status=ok`.
- In `*_candidates_review.csv`, mark each candidate `review_label` as `non_drain`, `clear`, `silted`, `blocked`, or `needs_review`.
- Fill `reviewer` and an ISO-8601 UTC `reviewed_at_utc` (for example `2026-12-13T10:30:00Z`) for every completed label. Leave scan-error frames excluded; do not turn them into negative examples.
- For independent review, keep the same `image_id` or `candidate_id` and prediction metadata, then add a separate row per reviewer with a distinct `reviewer` value. The evaluator rejects duplicate reviews by the same reviewer and changed model-prediction metadata across reviewer rows.
- Reviewer labels may disagree. Conflicting review labels are reported as disagreement and excluded from consensus model-performance metrics.
- Preserve one unique candidate ID and its predicted label, condition, and confidence for every detection in each successful frame. The evaluator checks that unique candidate rows reconcile with each frame's `prediction_count`, rejects changed prediction metadata across reviewers, and validates UTC review timestamps, so incomplete or altered annotations cannot silently disappear from the reported evaluation.

Then evaluate the reviewed files:

```bash
uv run python scripts/evaluate_micro_drain_reviews.py \
  --frames data/out/barapullah_micro_drain_frames_review.csv \
  --candidates data/out/barapullah_micro_drain_candidates_review.csv \
  --out data/out/barapullah_micro_drain_review_metrics.json
```

The report separates frame-level drain-presence metrics from candidate validity. It reports condition-class precision/recall only for determinate, manually matched drain candidates and counts `needs_review` separately. With multiple reviewers per item it reports raw exact pairwise agreement and nominal Krippendorff alpha, which supports items with unequal numbers of reviewers. Alpha is marked not estimable if no items have multiple reviews or expected disagreement is zero. Its 95% percentile bootstrap interval resamples multiply reviewed items as clusters, uses a deterministic seed derived from the review decisions, and is suppressed with fewer than 10 multiply reviewed items or fewer than 80% defined replicates. This interval describes sampling uncertainty in reviewer agreement; it is not a confidence interval for model performance. Repeated reviewer decisions are not independent samples. The repository currently has no completed human-reviewed set, so no real-world CV performance score, agreement result, or interval is published yet.

The checked-in raster-derived outputs were built from `fabdem_barapullah.tif` because the configured Copernicus source file was not present. Its input hash and CRS, coverage, resolution and nodata statistics are recorded in `data/out/barapullah_provenance.json`. FABDEM v1-2 is CC BY-NC-SA 4.0; obtain a separate license or rebuild with Copernicus GLO-30 before commercial use.

`generated_at_utc` in the provenance manifest is the build time, not the age of the source data. New raster downloads also write `<raster>.source.json` sidecars with the configured source URL and actual retrieval timestamp. Existing raster files without sidecars remain undated. Product vintage (such as ESA WorldCover 2021) is recorded separately from retrieval time. The standalone road-flow Overpass query retains its source snapshot timestamp when the endpoint returns it. Core OSMnx layer queries capture snapshot timestamps from the same raw responses that are converted into drains, parks, underpasses, and arterial features. These per-layer timestamps appear in the provenance manifest and zone brief; the checked-in manifest predates this metadata and remains marked undated until rebuilt.

See [`../../docs/MICRO_DRAINAGE_PIPELINE.md`](../../docs/MICRO_DRAINAGE_PIPELINE.md) for micro-drain CV tuning options.
