import type { Feature, FeatureCollection, Geometry } from "geojson";

export type MetricMode = "ips_score" | "wsi_score";
export type DisplayMode = "contours" | "h3";
export type BasemapMode = "dark" | "terrain" | "satellite" | "voyager";
export type StormPeriod = "2yr" | "5yr" | "10yr";
export type ProjectionYear = 0 | 2 | 5 | 10;
export type RiskTier = "Low" | "Moderate" | "High" | "Critical";

export interface DriverContribution {
  key: string;
  label: string;
  pct: number;
}

export interface NearbyUnderpass {
  name: string;
  coord: [number, number];
  dist_m: number;
}

export interface ZoneProperties {
  zone_id: string;
  hotspot_id?: string;
  area_is_exclusive?: boolean;
  contour_band: string;
  area_ha: number;
  wsi_score: number;
  ips_score: number;
  risk_tier: RiskTier;
  twi_p90: number;
  sink_max_m: number;
  impervious_pct: number;
  nearest_drain_m: number;
  nearest_drain_name: string;
  underpass_trap: boolean;
  arterial_road_m: number;
  park_name: string;
  park_area_sqm: number;
  nearest_park_m: number;
  wsi_delta: number;
  ips_delta: number;
  centroid_lng: number;
  centroid_lat: number;
  bbox: [number, number, number, number];
  nearest_drain_coord: [number, number] | null;
  nearest_park_coord: [number, number] | null;
  nearby_underpasses: NearbyUnderpass[];
  runoff_volume_kl: number;
  peak_flow_lps: number | null;
  rational_method_valid: boolean;
  rational_scope_note: string;
  est_ponding_cm: number;
  rain_to_flood_mm: number;
  park_capacity_kl: number;
  park_offset_pct: number;
  diagnosis_headline: string;
  diagnosis_summary: string;
  drivers: DriverContribution[];
  recommended_actions: string[];
}

export type ZoneGeoJSONFeature = Feature<Geometry, ZoneProperties>;
export type ZoneFeatureCollection = FeatureCollection<Geometry, ZoneProperties>;
export type GenericFeatureCollection = FeatureCollection<Geometry, Record<string, unknown>>;

export interface CatchmentLandmark {
  label: string;
  subtitle: string;
  lng: number;
  lat: number;
  zoom: number;
}

export interface CatchmentMeta {
  slug: string;
  display_name: string;
  region_label: string;
  area_km2: number;
  default_zoom?: number;
  viewport?: { detail_min_zoom?: number; max_zones_per_viewport?: number; max_hexes_per_viewport?: number };
  center_wgs84: [number, number];
  bbox_wgs84: [number, number, number, number];
  boundary_type: "polygon" | "bbox";
  hex_count: number;
  zone_count: number;
  park_count: number;
  has_drains_layer: boolean;
  default_rainfall_mm_hr: number;
  rainfall_presets_mm_hr: number[];
  landmarks: CatchmentLandmark[];
  wsi_weights?: Record<string, number>;
  risk_tier_thresholds?: { critical?: number; high?: number; moderate?: number };
  hydrology?: {
    rainfall_min_mm_hr?: number;
    rainfall_max_mm_hr?: number;
    rainfall_step_mm_hr?: number;
    default_rainfall_mm_hr?: number;
    rainfall_presets_mm_hr?: number[];
  };
  ips_weights?: Record<string, number>;
  sandbox?: {
    grid_size?: number;
    cell_size_m?: number;
    storm_duration_sec?: number;
    k_sat_pervious_mm_hr?: number;
    k_bioswale_mm_hr?: number;
    bioswale_depth_m?: number;
    pump_rate_lps?: number;
    pump_footprint_cells?: number;
    drain_capacity_mm_hr?: number;
    drain_carve_m?: number;
    underpass_carve_m?: number;
    suction_head_m?: number;
    effective_porosity?: number;
    min_theta_deficit?: number;
    manning_n_pervious?: number;
    manning_n_impervious?: number;
    manning_n_min?: number;
  };
  ui?: {
    incident_driver_tags?: string[];
    default_incident_depth_cm?: number;
    default_capex_inr_per_kl?: number;
    nbs_sensitivity_delta_pct?: number;
    max_nbs_pct?: number;
    calibration_presets?: Array<{
      label: string;
      w_terrain: number;
      w_impervious: number;
      w_drain_gap: number;
      w_underpass: number;
    }>;
  };
}

export interface HexFeature {
  h3_id: string;
  wsi_score: number;
  ips_score: number;
  risk_tier: RiskTier;
  twi_p90: number;
  sink_max_m: number;
  impervious_pct: number;
  nearest_drain_m: number;
  underpass_trap: boolean;
  arterial_road_m: number;
  park_name: string;
  park_area_sqm: number;
  nearest_park_m: number;
  wsi_delta: number;
  ips_delta: number;
}

export interface CatchmentSummary {
  catchment_slug: string;
  workspace_id: string;
  total_hexes: number;
  critical_count: number;
  high_count: number;
  moderate_count: number;
  low_count: number;
  mean_wsi: number;
  mean_ips: number;
  mean_wsi_delta: number;
  storm_return_period: StormPeriod;
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
  drain_clog_pct?: number;
  data_attribution?: string;
}

export interface OrganicZonesResponse {
  summary: CatchmentSummary;
  zones_geojson: ZoneFeatureCollection;
}

export interface CatchmentHexResponse {
  summary: CatchmentSummary;
  hexes: HexFeature[];
}

export interface ScreenSiteInput {
  name: string;
  lat: number;
  lng: number;
}

export interface ScreenRequest {
  sites: ScreenSiteInput[];
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
}

export interface ScreenedSiteResult {
  name: string;
  lat: number;
  lng: number;
  in_catchment: boolean;
  matched_zone_id: string | null;
  match_type: "inside_zone" | "nearby_zone" | "outside_zones" | "outside_catchment";
  assessment_note: string;
  screening_score_100: number;
  risk_tier: RiskTier;
  est_ponding_cm: number;
  rain_to_flood_mm: number | null;
  impervious_pct: number | null;
  nearest_drain_name: string | null;
  nearest_drain_m: number | null;
  park_name: string | null;
  nearest_park_m: number | null;
  top_driver: string;
  diagnosis_headline: string;
}

export interface PortfolioScreenResponse {
  catchment_slug: string;
  boundary_source: "configured_polygon" | "exploratory_bbox";
  assessment_note: string;
  total_sites: number;
  in_catchment_count: number;
  critical_count: number;
  high_count: number;
  moderate_count: number;
  low_count: number;
  mean_score_100: number;
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  data_attribution: string;
  sites: ScreenedSiteResult[];
}

export interface ValidationReport {
  catchment_slug: string;
  validated: boolean;
  status_label: string;
  evaluation_scope?: "exploratory_bbox_fit" | "spatial_holdout";
  evaluation_boundary?: string | null;
  validation_design?: string | null;
  source_name?: string | null;
  source_file?: string | null;
  source_sha256?: string | null;
  incident_points_in_aoi: number;
  positive_cells: number;
  total_cells: number;
  roc_auc?: number | null;
  pr_auc?: number | null;
  lift_top_10_pct?: number | null;
  lift_top_20_pct?: number | null;
  hit_rate_top_20_pct?: number | null;
  evaluated_at_utc?: string | null;
  notes: string;
}

export interface MethodologyReport {
  catchment_slug: string;
  dem_resolution_m: number;
  boundary_source: "configured_polygon" | "exploratory_bbox";
  dem_source_name: string;
  spatial_uncertainty_note: string;
  dem_license_note: string;
  osm_drain_caveat: string;
  display_wsi_cutoff: number;
  rational_method_max_area_ha: number;
  wsi_weights: Record<string, number>;
  stress_scenarios: Record<
    string,
    { label: string; imp_creep: number; rain_mult: number; drain_decay: number; rationale: string }
  >;
}

export interface DataSourceCitation {
  supports: string;
  source_name: string;
  url?: string | null;
  note: string;
  source_file?: string | null;
  source_sha256?: string | null;
  product_year?: number | null;
  retrieved_at_utc?: string | null;
  source_timestamp_utc?: string | null;
}

export interface SimulationParams {
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
  drain_clog_pct?: number;
  include_below_cutoff_zones?: boolean;
  target_zone_ids?: string[] | null;
}


export interface FlowPathItem {
  id: string;
  kind: "overland" | "drain" | "road";
  intensity: number;
  path: [number, number][];
  timestamps: number[];
}

export interface FlowPathsResponse {
  catchment_slug: string;
  source: "dem_d8" | "topology_synthesized";
  paths: FlowPathItem[];
}

export interface TerrainPatchResponse {
  catchment_slug: string;
  zone_id: string;
  grid_size: number;
  cell_size_m: number;
  center_lat: number;
  center_lng: number;
  min_elev_m: number;
  max_elev_m: number;
  elevations: number[];
  impervious_mask: number[];
  drain_cells: number[];
  underpass_cells: number[];
  sink_max_m: number;
  impervious_pct: number;
  est_ponding_cm: number;
  nearest_drain_name: string;
  dem_source: string;
  soil_source?: string;
  soil_group?: string;
  ksat_mm_hr?: number[];
  manning_n?: number[];
  drain_capacity_mm_hr?: number;
  bioswale_depth_m?: number;
  bioswale_ksat_mm_hr?: number;
  pump_rate_lps?: number;
  storm_duration_sec?: number;
}

export interface Simulate2DRequest {
  rainfall_mm_hr: number;
  hyetograph_mm_hr?: number[] | null;
  duration_sec: number;
  antecedent_moisture: number;
  drain_clog_pct: number;
  pump_rate_lps?: number | null;
  bioswale_cells: number[];
  pump_cells: number[];
  boundary_mode: "open" | "closed";
  grid_size: number;
  snapshot_interval_sec?: number | null;
}

export interface Hydro2DSnapshot {
  t_sec: number;
  rainfall_mm_hr: number;
  peak_depth_cm: number;
  ponded_kl: number;
  infiltrated_kl: number;
  drained_kl: number;
}

export interface Simulate2DResponse {
  catchment_slug: string;
  zone_id: string;
  grid_size: number;
  cell_size_m: number;
  dem_source: string;
  soil_source: string;
  peak_depth_cm: number;
  mean_depth_cm: number;
  rainfall_input_kl: number;
  infiltrated_kl: number;
  drained_kl: number;
  pumped_kl: number;
  outflow_kl: number;
  ponded_kl: number;
  mass_balance_error_pct: number;
  steps_executed: number;
  final_depth_cm: number[];
  max_depth_cm: number[];
  snapshots: Hydro2DSnapshot[];
}

export interface InspectIncidentRecord {
  name: string;
  source: string;
  distance_m: number;
  observed_at_utc?: string | null;
  observed_depth_cm?: number | null;
  image_url?: string | null;
  image_credit?: string | null;
  sar_flood_mask_overlap?: boolean;
}

export interface InspectAuthority {
  name: string;
  badge: "Verified Registry" | "Inferred from OSM Class";
  basis: string;
}

export interface InspectProjection {
  projection_years: ProjectionYear;
  risk_tier: RiskTier;
  est_ponding_cm: number;
  high_risk_area_change_pct?: number | null;
}

export interface InspectSolution {
  kind: "engineering" | "nbs" | "maintenance";
  title: string;
  detail: string;
  rationale: string;
}

export interface LocationInspectionResponse {
  catchment_slug: string;
  lat: number;
  lng: number;
  in_catchment: boolean;
  boundary_note: string;
  matched_zone_id?: string | null;
  matched_hotspot_id?: string | null;
  h3_id?: string | null;
  elevation_m?: number | null;
  slope_pct?: number | null;
  impervious_pct?: number | null;
  soil_group?: string | null;
  ksat_mm_hr?: number | null;
  risk_tier?: RiskTier | null;
  est_ponding_cm?: number | null;
  rain_to_flood_mm?: number | null;
  screening_score_100?: number | null;
  diagnosis_headline?: string | null;
  drivers: DriverContribution[];
  projections: InspectProjection[];
  nearby_incidents: InspectIncidentRecord[];
  sar_mask_available: boolean;
  responsible_authority?: InspectAuthority | null;
  recommended_solutions: InspectSolution[];
  assessment_note: string;
}

export interface LocationInspectParams {
  lat: number;
  lng: number;
  rainfall_mm_hr?: number;
  projection_years?: ProjectionYear;
  nbs_pct?: number;
  park_detention?: boolean;
}



export interface StreetDepthResponse {
  image_id: string;
  width: number;
  height: number;
  model_used: string;
  image_b64: string;
  ground_mask_b64: string;
}

export type BriefSynthesisProvider =
  | "gemini_grounded"
  | "nvidia_serpapi_grounded"
  | "nvidia_grounded"
  | "cached"
  | "deterministic_local";

export interface BriefCitationRecord {
  supports: string;
  source_name: string;
  url?: string | null;
  note?: string | null;
  source_file?: string | null;
  source_sha256?: string | null;
  product_year?: number | null;
  retrieved_at_utc?: string | null;
  source_timestamp_utc?: string | null;
}

export interface ZoneBriefRequest {
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
}

export interface ZoneBriefResponse {
  catchment_slug: string;
  zone_id: string;
  hotspot_id: string | null;
  risk_tier: string;
  headline: string;
  executive_summary: string;
  scenario_label: string;
  est_ponding_cm: number;
  runoff_volume_kl: number;
  rain_to_flood_mm: number;
  impervious_pct: number;
  nearest_drain_name: string;
  nearest_drain_m: number;
  park_name: string;
  park_capacity_kl: number;
  field_checklist: string[];
  nearby_incidents: Array<{ name: string; source: string; distance_m: number }>;
  historical_summary: string;
  cause_assessment: string[];
  documented_temporary_fixes: string;
  responsible_authority: string;
  prevention_actions: string[];
  high_risk_area_ha: number | null;
  baseline_high_risk_area_ha: number | null;
  high_risk_area_change_pct: number | null;
  gemini_web_research_text?: string | null;
  gemini_search_suggestions_html?: string | null;
  web_research_sources: BriefCitationRecord[];
  citations: BriefCitationRecord[];
  provenance_disclaimer: string;
  synthesis_mode: BriefSynthesisProvider;
  synthesis_provider?: BriefSynthesisProvider | null;
  web_research_cached?: boolean;
}


export interface MicroDrainProperties {
  id: string;
  corridor: string;
  label: string;
  condition: "clear" | "silted" | "blocked" | "needs_review";
  condition_note: string;
  condition_confidence?: number;
  confidence: number;
  est_dist_m: number;
  bbox_norm: [number, number, number, number];
  image_id: string;
  thumb_url: string;
  captured_date: string;
  compass_angle: number;
  sightings?: number;
  detector?: string;
}

/** Alias for Hydro2DSnapshot — used by FlowSandbox hyetograph playback */
export type Simulate2DSnapshot = Hydro2DSnapshot;

export interface HyetographEvent {
  label: string;
  start: string;
  end: string;
  steps_mm_hr: number[];
  step_times_utc: string[];
  peak_1h_mm_hr: number;
}

export interface CatchmentHyetographsResponse {
  slug: string;
  events: HyetographEvent[];
}

export interface SarGranuleItem {
  collection: string;
  granule_id: string;
  time_start: string;
  time_end: string;
}

export interface SarManifestResponse {
  slug: string;
  temporal_window: string[];
  granule_count: number;
  polygon_mask_ready: boolean;
  granules: SarGranuleItem[];
}

export interface LandmarkTarget {
  label: string;
  subtitle: string;
  lng: number;
  lat: number;
  zoom: number;
}

export interface SavedScenarioItem {
  id: string;
  workspace_id: string;
  catchment_slug: string;
  name: string;
  rainfall_mm_hr: number;
  projection_years: ProjectionYear;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
  target_zone_id?: string | null;
  created_at_utc?: string;
}

export interface CatchmentForecastResponse {
  catchment_slug: string;
  location_label: string;
  source: "open_meteo_live" | "fallback_monsoon_reference";
  retrieved_at_utc: string;
  cache_age_seconds: number;
  antecedent_72h_mm: number;
  moisture_regime: "Dry" | "Moderate" | "Saturated";
  forecast_72h_total_mm: number;
  peak_1h_mm_hr: number;
  recommended_sim_rain_mm_hr: number;
  peak_timestamp_ist: string;
  hourly_preview: Array<{
    time_ist: string;
    precip_mm: number;
    soil_moisture?: number | null;
  }>;
}

export interface BasinRegistryEntry {
  slug: string;
  name: string;
  city: string;
  area_km2: number;
  status: "active_pilot" | "schema_ready" | "active";
  dem_source: string;
  notes: string;
}

export interface ScenarioZoneDiff {
  zone_id: string;
  zone_name: string;
  baseline_wsi: number;
  candidate_wsi: number;
  delta_wsi: number;
  baseline_tier: RiskTier;
  candidate_tier: RiskTier;
  lat?: number | null;
  lng?: number | null;
}

export interface ScenarioCompareDelta {
  critical_count_delta: number;
  high_count_delta: number;
  moderate_count_delta: number;
  low_count_delta: number;
  mean_wsi_delta: number;
  mean_ips_delta: number;
}

export interface ScenarioCompareResponse {
  catchment_slug: string;
  baseline_summary: CatchmentSummary;
  candidate_summary: CatchmentSummary;
  delta: ScenarioCompareDelta;
  top_improved_zones: ScenarioZoneDiff[];
  top_worsened_zones: ScenarioZoneDiff[];
}

export interface SearchResultItem {
  id: string;
  layer: "zone" | "underpass" | "drain" | "park" | "incident";
  name: string;
  subtitle: string;
  lat: number;
  lng: number;
}

export interface SearchResponse {
  catchment_slug: string;
  query: string;
  total: number;
  results: SearchResultItem[];
}

export interface RainfallAlertItem {
  id: string;
  name: string;
  severity: "normal" | "watch" | "advisory" | "warning";
  lat: number;
  lng: number;
  trigger_reason: string;
}

export interface CatchmentAlertsResponse {
  catchment_slug: string;
  alert_level: "normal" | "watch" | "advisory" | "warning";
  headline: string;
  recommended_action: string;
  peak_1h_mm_hr: number;
  forecast_72h_total_mm: number;
  antecedent_72h_mm: number;
  moisture_regime: "Dry" | "Moderate" | "Saturated";
  peak_timestamp_ist: string;
  source: "open_meteo_live" | "fallback_monsoon_reference";
  retrieved_at_utc: string;
  monitored_underpasses: RainfallAlertItem[];
}

export type IncidentReviewStatus = "pending" | "approved" | "rejected";

export interface FieldIncidentCreatePayload {
  location: string;
  lat: number;
  lng: number;
  observed_depth_cm: number;
  driver_tag: string;
  reporter_note?: string;
  source_type?: "field_observation" | "official_record" | "media_report" | "other";
  source_reference?: string;
  image_url?: string;
  image_credit?: string;
  observed_at_utc?: string | null;
  consent_to_calibration?: boolean;
}

export interface FieldIncidentRecord extends FieldIncidentCreatePayload {
  id: string;
  catchment_slug: string;
  workspace_id: string;
  reported_at_utc: string;
  review_status: IncidentReviewStatus;
  reviewed_at_utc?: string | null;
  reviewed_by?: string | null;
  reporter_note: string;
  source_type: "field_observation" | "official_record" | "media_report" | "other";
  source_reference: string;
  image_url: string;
  image_credit: string;
  observed_at_utc: string | null;
  consent_to_calibration: boolean;
}

export interface AblationFactorRow {
  removed_factor: string;
  nominal_weight: string;
  ablated_roc_auc: number;
  delta_roc_auc: number;
  ablated_lift_10_pct: number;
}

export interface AblationSpatialBlock {
  quadrant: string;
  cell_count: number;
  positive_cells: number;
  roc_auc: number;
  lift_top_10_pct: number;
}

export interface AblationReportResponse {
  baseline_roc_auc: number;
  baseline_pr_auc: number;
  baseline_lift_10_pct: number;
  incident_count: number;
  total_cells: number;
  ablations: AblationFactorRow[];
  spatial_blocks: AblationSpatialBlock[];
}

export interface CalibrateWeightsRequest {
  w_terrain: number;
  w_impervious: number;
  w_drain_gap: number;
  w_underpass: number;
}

export interface CalibrateWeightsResponse {
  calibrated_roc_auc: number;
  delta_roc_auc: number;
  calibrated_pr_auc: number;
  calibrated_lift_10_pct: number;
  hit_rate_top_20_pct: number;
}

export interface ZoneHistoryIncident {
  name: string;
  distance_m: number;
  source: string;
  lat: number;
  lng: number;
}

export interface ZoneHistoryResponse {
  catchment_slug: string;
  zone_id: string;
  nearby_incidents: ZoneHistoryIncident[];
  sar_mask_available: boolean;
  sar_overlap_detected: boolean;
}
