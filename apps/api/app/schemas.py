from datetime import UTC, datetime
from typing import Any, Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, Field, field_validator, model_validator

RiskTier = Literal["Low", "Moderate", "High", "Critical"]
StormReturnPeriod = Literal["2yr", "5yr", "10yr"]
ProjectionYear = Literal[0, 2, 5, 10]
IncidentReviewStatus = Literal["pending", "approved", "rejected"]


class CatchmentLandmark(BaseModel):
    label: str
    subtitle: str = ""
    lng: float
    lat: float
    zoom: float = 14.8


class CatchmentMeta(BaseModel):
    slug: str
    display_name: str = ""
    region_label: str = ""
    area_km2: float = 0.0
    default_zoom: float | None = None
    center_wgs84: list[float] = Field(default_factory=lambda: [0.0, 0.0])
    bbox_wgs84: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0, 0.0])
    boundary_type: Literal["polygon", "bbox"] = "bbox"
    hex_count: int
    zone_count: int = 0
    park_count: int = 0
    has_drains_layer: bool
    default_rainfall_mm_hr: int = 60
    rainfall_presets_mm_hr: list[int] = Field(default_factory=lambda: [25, 60, 100, 140])
    landmarks: list[CatchmentLandmark] = Field(default_factory=list)
    wsi_weights: dict[str, float] = Field(default_factory=dict)
    ips_weights: dict[str, float] = Field(default_factory=dict)
    risk_tier_thresholds: dict[str, float] = Field(default_factory=dict)
    hydrology: dict[str, Any] = Field(default_factory=dict)
    sandbox: dict[str, Any] = Field(default_factory=dict)
    ui: dict[str, Any] = Field(default_factory=dict)
    viewport: dict[str, Any] = Field(default_factory=dict)


class HexFeature(BaseModel):
    h3_id: str
    wsi_score: float = Field(ge=0.0, le=1.0)
    ips_score: float = Field(ge=0.0, le=1.0)
    risk_tier: RiskTier
    twi_p90: float
    sink_max_m: float
    impervious_pct: float = Field(ge=0.0, le=100.0)
    nearest_drain_m: float = Field(ge=0.0)
    underpass_trap: bool
    arterial_road_m: float = Field(ge=0.0)
    park_name: str
    park_area_sqm: float = Field(ge=0.0)
    nearest_park_m: float = Field(ge=0.0)
    wsi_delta: float = 0.0
    ips_delta: float = 0.0
    lng: float | None = None
    lat: float | None = None


class CatchmentSummary(BaseModel):
    catchment_slug: str
    workspace_id: str
    total_hexes: int
    critical_count: int
    high_count: int
    moderate_count: int
    low_count: int
    mean_wsi: float
    mean_ips: float
    mean_wsi_delta: float = 0.0
    storm_return_period: StormReturnPeriod
    rainfall_mm_hr: float = 60.0
    projection_years: ProjectionYear = 0
    nbs_impervious_reduction_pct: float
    park_detention_enabled: bool
    drain_clog_pct: float = 0.0
    data_attribution: str = "Source products could not be verified; consult the catchment provenance documentation."


class SimulationRequest(BaseModel):
    storm_return_period: StormReturnPeriod | None = Field(
        default=None,
        description="Optional legacy return period ('2yr', '5yr', '10yr'); overridden when rainfall_mm_hr is provided.",
    )
    rainfall_mm_hr: float | None = Field(
        default=None,
        ge=10.0,
        le=150.0,
        description="Continuous rainfall intensity in mm/hr (10-150 mm/hr).",
    )
    projection_years: ProjectionYear = Field(
        default=0,
        description="Illustrative stress scenario horizon in years (0, 2, 5, or 10) — not a climate forecast.",
    )
    nbs_impervious_reduction_pct: float = Field(
        default=0.0,
        ge=0.0,
        le=40.0,
        description="Percentage points of paved surface converted to permeable/bioswale cover.",
    )
    park_detention_enabled: bool = Field(
        default=False,
        description="Apply detention credit for zones within 350m of a mapped >=0.25 ha park.",
    )
    drain_clog_pct: float = Field(
        default=0.0,
        ge=0.0,
        le=100.0,
        description="Optional catchment-wide storm drain blockage percentage (0-100%).",
    )
    include_below_cutoff_zones: bool = Field(
        default=False,
        description="Internal: include zones below the display WSI cutoff (0.38) in the response so screener matches stay locked to the same zone under NbS.",
    )
    target_h3_ids: list[str] | None = Field(
        default=None,
        description="Optional subset of H3 IDs for localized simulation; None applies catchment-wide.",
    )
    target_zone_ids: list[str] | None = Field(
        default=None,
        description="Optional subset of organic zone IDs for localized 'Test Fix on This Zone' simulation.",
    )


class CatchmentResponse(BaseModel):
    summary: CatchmentSummary
    hexes: list[HexFeature]


class GeoJSONFeatureCollection(BaseModel):
    type: Literal["FeatureCollection"] = "FeatureCollection"
    features: list[dict[str, Any]]


class OrganicZonesResponse(BaseModel):
    summary: CatchmentSummary
    zones_geojson: GeoJSONFeatureCollection


class ScreenSiteInput(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)


class ScreenRequest(BaseModel):
    sites: list[ScreenSiteInput] = Field(min_length=1, max_length=100)
    rainfall_mm_hr: float = Field(default=60.0, ge=10.0, le=150.0)
    projection_years: ProjectionYear = Field(default=0)
    nbs_impervious_reduction_pct: float = Field(default=0.0, ge=0.0, le=40.0)
    park_detention_enabled: bool = Field(default=False)


class ScreenedSiteResult(BaseModel):
    name: str
    lat: float
    lng: float
    in_catchment: bool
    matched_zone_id: str | None = None
    matched_hotspot_id: str | None = None
    match_type: Literal[
        "inside_zone", "nearby_zone", "outside_zones", "outside_catchment"
    ]
    assessment_note: str
    screening_score_100: int = Field(ge=0, le=100)
    risk_tier: RiskTier
    est_ponding_cm: int
    rain_to_flood_mm: float | None = None
    impervious_pct: float | None = None
    nearest_drain_name: str | None = None
    nearest_drain_m: float | None = None
    park_name: str | None = None
    nearest_park_m: float | None = None
    top_driver: str
    diagnosis_headline: str


class PortfolioScreenResponse(BaseModel):
    catchment_slug: str
    boundary_source: Literal["configured_polygon", "exploratory_bbox"]
    assessment_note: str
    total_sites: int
    in_catchment_count: int
    critical_count: int
    high_count: int
    moderate_count: int
    low_count: int
    mean_score_100: float
    rainfall_mm_hr: float
    projection_years: ProjectionYear
    data_attribution: str = "Source products could not be verified; consult the catchment provenance documentation."
    sites: list[ScreenedSiteResult]


class ValidationReport(BaseModel):
    catchment_slug: str
    validated: bool
    status_label: str
    evaluation_scope: Literal["exploratory_bbox_fit", "spatial_holdout"] = (
        "exploratory_bbox_fit"
    )
    evaluation_boundary: str | None = None
    validation_design: str | None = None
    source_name: str | None = None
    source_file: str | None = None
    source_sha256: str | None = None
    incident_points_in_aoi: int = 0
    positive_cells: int = 0
    total_cells: int = 0
    roc_auc: float | None = None
    pr_auc: float | None = None
    lift_top_10_pct: float | None = None
    lift_top_20_pct: float | None = None
    hit_rate_top_20_pct: float | None = None
    evaluated_at_utc: str | None = None
    notes: str


class MethodologyReport(BaseModel):
    catchment_slug: str
    dem_resolution_m: int = 30
    boundary_source: Literal["configured_polygon", "exploratory_bbox"] = "exploratory_bbox"
    dem_source_name: str
    spatial_uncertainty_note: str
    dem_license_note: str
    osm_drain_caveat: str
    display_wsi_cutoff: float
    rational_method_max_area_ha: float
    wsi_weights: dict[str, float]
    stress_scenarios: dict[str, dict[str, Any]]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    version: str
    available_catchments: list[str]


class ReadinessResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    version: str
    available_catchments: list[str]
    dependencies: dict[str, Literal["ready", "not_required", "unavailable"]]


class FlowPathItem(BaseModel):
    id: str
    kind: Literal["overland", "drain", "road"]
    intensity: float = Field(ge=0.0, le=1.0)
    path: list[list[float]]
    timestamps: list[float]


class FlowPathsResponse(BaseModel):
    catchment_slug: str
    source: Literal["dem_d8", "topology_synthesized"]
    paths: list[FlowPathItem]


class TerrainPatchResponse(BaseModel):
    catchment_slug: str
    zone_id: str
    grid_size: int
    cell_size_m: float
    center_lat: float
    center_lng: float
    min_elev_m: float
    max_elev_m: float
    elevations: list[float]
    impervious_mask: list[float]
    drain_cells: list[int]
    underpass_cells: list[int]
    sink_max_m: float
    impervious_pct: float
    est_ponding_cm: int
    nearest_drain_name: str
    dem_source: str
    soil_source: str = ""
    soil_group: str = ""
    ksat_mm_hr: list[float] = Field(default_factory=list)
    manning_n: list[float] = Field(default_factory=list)
    drain_capacity_mm_hr: float = 45.0
    bioswale_depth_m: float = 0.45
    bioswale_ksat_mm_hr: float = 150.0
    pump_rate_lps: float = 450.0
    storm_duration_sec: float = 3600.0



class HyetographEvent(BaseModel):
    label: str
    start: str
    end: str
    steps_mm_hr: list[float]
    step_times_utc: list[str]
    peak_1h_mm_hr: float


class CatchmentHyetographsResponse(BaseModel):
    slug: str
    events: list[HyetographEvent]


class SarGranuleItem(BaseModel):
    collection: str
    granule_id: str
    time_start: str
    time_end: str


class SarManifestResponse(BaseModel):
    slug: str
    temporal_window: list[str]
    granule_count: int
    polygon_mask_ready: bool
    granules: list[SarGranuleItem]


class Simulate2DRequest(BaseModel):
    rainfall_mm_hr: float = Field(default=60.0, ge=0.0, le=300.0)
    hyetograph_mm_hr: list[float] | None = Field(default=None, max_length=120)
    duration_sec: float = Field(default=3600.0, ge=60.0, le=21600.0)
    antecedent_moisture: float = Field(default=0.35, ge=0.0, le=1.0)
    drain_clog_pct: float = Field(default=0.0, ge=0.0, le=100.0)
    pump_rate_lps: float | None = Field(default=None, ge=0.0, le=5000.0)
    bioswale_cells: list[int] = Field(default_factory=list, max_length=1024)
    pump_cells: list[int] = Field(default_factory=list, max_length=256)
    boundary_mode: Literal["open", "closed"] = "open"
    grid_size: int = Field(default=48, ge=24, le=64)
    snapshot_interval_sec: float | None = Field(default=900.0, ge=60.0, le=3600.0)


class Hydro2DSnapshot(BaseModel):
    t_sec: float
    rainfall_mm_hr: float
    peak_depth_cm: float
    ponded_kl: float
    infiltrated_kl: float
    drained_kl: float


class Simulate2DResponse(BaseModel):
    catchment_slug: str
    zone_id: str
    grid_size: int
    cell_size_m: float
    dem_source: str
    soil_source: str
    peak_depth_cm: float
    mean_depth_cm: float
    rainfall_input_kl: float
    infiltrated_kl: float
    drained_kl: float
    pumped_kl: float
    outflow_kl: float
    ponded_kl: float
    mass_balance_error_pct: float
    steps_executed: int
    final_depth_cm: list[float]
    max_depth_cm: list[float]
    snapshots: list[Hydro2DSnapshot]

class StreetDepthRequest(BaseModel):
    image_id: str = Field(min_length=3, max_length=64)
    access_token: str = Field(min_length=10, max_length=256)


class StreetDepthResponse(BaseModel):
    image_id: str
    width: int
    height: int
    model_used: str
    image_b64: str
    ground_mask_b64: str


class ZoneBriefRequest(BaseModel):
    rainfall_mm_hr: float = Field(default=60.0, ge=10.0, le=150.0)
    projection_years: ProjectionYear = Field(default=0)
    nbs_impervious_reduction_pct: float = Field(default=0.0, ge=0.0, le=40.0)
    park_detention_enabled: bool = Field(default=False)


class BriefCitation(BaseModel):
    supports: str
    source_name: str
    url: str | None = None
    note: str = ""
    source_file: str | None = None
    source_sha256: str | None = None
    product_year: int | None = None
    retrieved_at_utc: str | None = None
    source_timestamp_utc: str | None = None


class ZoneBriefResponse(BaseModel):
    catchment_slug: str
    zone_id: str
    hotspot_id: str | None = None
    risk_tier: RiskTier
    headline: str
    executive_summary: str
    scenario_label: str
    est_ponding_cm: int
    runoff_volume_kl: float
    rain_to_flood_mm: float
    impervious_pct: float
    nearest_drain_name: str
    nearest_drain_m: float
    park_name: str
    park_capacity_kl: float
    field_checklist: list[str]
    nearby_incidents: list[dict[str, Any]] = Field(default_factory=list)
    historical_summary: str = "No nearby incident records are available."
    cause_assessment: list[str] = Field(default_factory=list)
    documented_temporary_fixes: str = "No temporary repair information is present in the available records."
    responsible_authority: str = "Not identified in the available records."
    prevention_actions: list[str] = Field(default_factory=list)
    high_risk_area_ha: float | None = None
    baseline_high_risk_area_ha: float | None = None
    high_risk_area_change_pct: float | None = None
    gemini_web_research_text: str | None = None
    gemini_search_suggestions_html: str | None = None
    web_research_sources: list[BriefCitation] = Field(default_factory=list)
    citations: list[BriefCitation]
    provenance_disclaimer: str
    synthesis_mode: Literal[
        "gemini_grounded",
        "gemini_structured",
        "nvidia_serpapi_grounded",
        "nvidia_grounded",
        "cached",
        "deterministic_local",
    ]
    synthesis_provider: Literal[
        "gemini_grounded",
        "gemini_structured",
        "nvidia_serpapi_grounded",
        "nvidia_grounded",
        "cached",
        "deterministic_local",
    ] | None = None
    web_research_cached: bool = False


class SavedScenarioCreate(BaseModel):
    catchment_slug: str = Field(default="delhi-ncr", min_length=2, max_length=64)
    name: str = Field(min_length=1, max_length=80)
    rainfall_mm_hr: float = Field(default=60.0, ge=10.0, le=150.0)
    projection_years: ProjectionYear = Field(default=0)
    nbs_impervious_reduction_pct: float = Field(default=0.0, ge=0.0, le=40.0)
    park_detention_enabled: bool = Field(default=False)
    target_zone_id: str | None = Field(default=None, max_length=32)


class SavedScenario(SavedScenarioCreate):
    id: str
    workspace_id: str
    created_at_utc: str


class ForecastHourPoint(BaseModel):
    time_ist: str
    precip_mm_hr: float


class CatchmentForecastResponse(BaseModel):
    catchment_slug: str
    location_label: str
    source: Literal["open_meteo_live", "fallback_monsoon_reference"]
    retrieved_at_utc: str
    cache_age_seconds: float = Field(ge=0.0)
    antecedent_72h_mm: float
    moisture_regime: Literal["Dry", "Moderate", "Saturated"]
    forecast_72h_total_mm: float
    peak_1h_mm_hr: float
    recommended_sim_rain_mm_hr: int
    peak_timestamp_ist: str
    hourly_preview: list[ForecastHourPoint]


class AblationRow(BaseModel):
    removed_factor: str
    nominal_weight: str
    ablated_roc_auc: float
    delta_roc_auc: float
    ablated_lift_10_pct: float
    delta_lift_10_pct: float


class SpatialBlockFold(BaseModel):
    quadrant: str
    cell_count: int
    positive_cells: int
    roc_auc: float
    lift_top_10_pct: float


class AblationReport(BaseModel):
    catchment_slug: str
    baseline_roc_auc: float
    baseline_pr_auc: float
    baseline_lift_10_pct: float
    incident_count: int
    total_cells: int
    ablations: list[AblationRow]
    spatial_blocks: list[SpatialBlockFold]
    notes: str


class CalibrateWeightsRequest(BaseModel):
    w_terrain: float = Field(default=0.35, ge=0.0, le=1.0)
    w_impervious: float = Field(default=0.25, ge=0.0, le=1.0)
    w_drain_gap: float = Field(default=0.25, ge=0.0, le=1.0)
    w_underpass: float = Field(default=0.15, ge=0.0, le=1.0)


class CalibrateWeightsResponse(BaseModel):
    catchment_slug: str
    normalized_weights: dict[str, float]
    baseline_roc_auc: float
    calibrated_roc_auc: float
    delta_roc_auc: float
    calibrated_pr_auc: float
    baseline_lift_10_pct: float
    calibrated_lift_10_pct: float
    hit_rate_top_20_pct: float
    incident_count: int
    total_cells: int


class FieldIncidentCreate(BaseModel):
    location: str = Field(min_length=2, max_length=120)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    observed_depth_cm: int = Field(default=30, ge=5, le=250)
    driver_tag: str = Field(default="Silted Roadside Grate", min_length=1, max_length=64)
    reporter_note: str = Field(default="", max_length=280)
    source_type: Literal[
        "field_observation", "official_record", "media_report", "other"
    ] = "field_observation"
    source_reference: str = Field(default="", max_length=500)
    image_url: str = Field(default="", max_length=1000)
    image_credit: str = Field(default="", max_length=160)
    observed_at_utc: datetime | None = None
    consent_to_calibration: bool = False

    @field_validator(
        "location", "driver_tag", "reporter_note", "source_reference",
        "image_url", "image_credit", mode="before"
    )
    @classmethod
    def strip_report_text(cls, value: Any) -> Any:
        return value.strip() if isinstance(value, str) else value

    @field_validator("observed_at_utc")
    @classmethod
    def normalize_observation_time(cls, value: datetime | None) -> datetime | None:
        if value is None:
            return None
        if value.tzinfo is None or value.utcoffset() is None:
            raise ValueError("observed_at_utc must include a timezone offset.")
        return value.astimezone(UTC)

    @model_validator(mode="after")
    def validate_source_reference(self) -> "FieldIncidentCreate":
        # Preserve readable legacy rows written before URL validation was added.
        if hasattr(self, "id"):
            return self
        reference = self.source_reference.strip()
        image_url = self.image_url.strip()
        if image_url:
            parsed_image = urlsplit(image_url)
            if (
                parsed_image.scheme != "https"
                or not parsed_image.hostname
                or parsed_image.username is not None
                or parsed_image.password is not None
            ):
                raise ValueError("Photo links must use HTTPS and include a valid host.")
            if not self.image_credit.strip():
                raise ValueError("Photo attribution is required when a photo link is supplied.")
        if self.source_type in {"official_record", "media_report"}:
            parsed = urlsplit(reference)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.hostname
                or parsed.username is not None
                or parsed.password is not None
            ):
                raise ValueError(
                    "Official records and media reports need a valid HTTP(S) source URL."
                )
        elif "://" in reference:
            parsed = urlsplit(reference)
            if (
                parsed.scheme not in {"http", "https"}
                or not parsed.hostname
                or parsed.username is not None
                or parsed.password is not None
            ):
                raise ValueError("Source URLs must use HTTP(S) and include a hostname.")
        if any(ord(char) < 32 or ord(char) == 127 for char in reference):
            raise ValueError("Source references cannot contain control characters.")
        if any(ord(char) < 32 or ord(char) == 127 for char in image_url):
            raise ValueError("Photo links cannot contain control characters.")
        return self


class FieldIncidentRecord(FieldIncidentCreate):
    id: str
    catchment_slug: str
    workspace_id: str = "default"
    reported_at_utc: str
    review_status: IncidentReviewStatus = "pending"
    reviewed_at_utc: str | None = None
    reviewed_by: str | None = None


class FieldIncidentReviewRequest(BaseModel):
    review_status: Literal["approved", "rejected"]


class BasinRegistryEntry(BaseModel):
    slug: str
    name: str
    city: str = ""
    area_km2: float
    status: Literal["active_pilot", "schema_ready", "active"] = "active_pilot"
    dem_source: str = ""
    notes: str


class InspectedIncidentRecord(BaseModel):
    name: str
    source: str
    distance_m: float
    observed_at_utc: str | None = None
    observed_depth_cm: int | None = None
    image_url: str | None = None
    image_credit: str | None = None
    sar_flood_mask_overlap: bool = False


class InspectedAuthority(BaseModel):
    name: str
    badge: Literal["Verified Registry", "Inferred from OSM Class"]
    basis: str


class InspectedProjection(BaseModel):
    projection_years: ProjectionYear
    risk_tier: RiskTier
    est_ponding_cm: int
    high_risk_area_change_pct: float | None = None


class InspectedSolution(BaseModel):
    kind: Literal["engineering", "nbs", "maintenance"]
    title: str
    detail: str
    rationale: str


class LocationInspectionResponse(BaseModel):
    catchment_slug: str
    lat: float
    lng: float
    in_catchment: bool
    boundary_note: str
    matched_zone_id: str | None = None
    matched_hotspot_id: str | None = None
    h3_id: str | None = None
    elevation_m: float | None = None
    slope_pct: float | None = None
    impervious_pct: float | None = None
    soil_group: str | None = None
    ksat_mm_hr: float | None = None
    risk_tier: RiskTier | None = None
    est_ponding_cm: int | None = None
    rain_to_flood_mm: float | None = None
    screening_score_100: int | None = None
    diagnosis_headline: str | None = None
    drivers: list[dict[str, Any]] = Field(default_factory=list)
    projections: list[InspectedProjection] = Field(default_factory=list)
    nearby_incidents: list[InspectedIncidentRecord] = Field(default_factory=list)
    sar_mask_available: bool = False
    responsible_authority: InspectedAuthority | None = None
    recommended_solutions: list[InspectedSolution] = Field(default_factory=list)
    assessment_note: str


class ScenarioCompareRequest(BaseModel):
    baseline: SimulationRequest = Field(default_factory=SimulationRequest)
    candidate: SimulationRequest = Field(default_factory=SimulationRequest)
    top_k: int = Field(default=12, ge=1, le=50)


class ScenarioZoneDiff(BaseModel):
    zone_id: str
    zone_name: str
    baseline_wsi: float
    candidate_wsi: float
    delta_wsi: float
    baseline_tier: RiskTier
    candidate_tier: RiskTier
    lat: float | None = None
    lng: float | None = None


class ScenarioCompareDelta(BaseModel):
    critical_count_delta: int
    high_count_delta: int
    moderate_count_delta: int
    low_count_delta: int
    mean_wsi_delta: float
    mean_ips_delta: float


class ScenarioCompareResponse(BaseModel):
    catchment_slug: str
    baseline_summary: CatchmentSummary
    candidate_summary: CatchmentSummary
    delta: ScenarioCompareDelta
    top_improved_zones: list[ScenarioZoneDiff] = Field(default_factory=list)
    top_worsened_zones: list[ScenarioZoneDiff] = Field(default_factory=list)


class SearchResultItem(BaseModel):
    id: str
    layer: Literal["zone", "underpass", "drain", "park", "incident"]
    name: str
    subtitle: str
    lat: float
    lng: float


class SearchResponse(BaseModel):
    catchment_slug: str
    query: str
    total: int
    results: list[SearchResultItem] = Field(default_factory=list)


class RainfallAlertItem(BaseModel):
    id: str
    name: str
    severity: Literal["normal", "watch", "advisory", "warning"]
    lat: float
    lng: float
    trigger_reason: str


class CatchmentAlertsResponse(BaseModel):
    catchment_slug: str
    alert_level: Literal["normal", "watch", "advisory", "warning"]
    headline: str
    recommended_action: str
    peak_1h_mm_hr: float
    forecast_72h_total_mm: float
    antecedent_72h_mm: float
    moisture_regime: Literal["Dry", "Moderate", "Saturated"]
    peak_timestamp_ist: str
    source: Literal["open_meteo_live", "fallback_monsoon_reference"]
    retrieved_at_utc: str
    monitored_underpasses: list[RainfallAlertItem] = Field(default_factory=list)


class ZoneHistoryIncident(BaseModel):
    name: str
    distance_m: int
    source: str
    lat: float
    lng: float


class ZoneHistoryResponse(BaseModel):
    catchment_slug: str
    zone_id: str
    nearby_incidents: list[ZoneHistoryIncident] = Field(default_factory=list)
    sar_mask_available: bool = False
    sar_overlap_detected: bool = False
