import type {
  AblationReportResponse,
  BasinRegistryEntry,
  CalibrateWeightsRequest,
  CalibrateWeightsResponse,
  CatchmentAlertsResponse,
  CatchmentForecastResponse,
  CatchmentHexResponse,
  CatchmentMeta,
  DataSourceCitation,
  FieldIncidentCreatePayload,
  FieldIncidentRecord,
  FlowPathsResponse,
  GenericFeatureCollection,
  IncidentReviewStatus,
  LocationInspectParams,
  LocationInspectionResponse,
  MethodologyReport,
  OrganicZonesResponse,
  PortfolioScreenResponse,
  SavedScenarioItem,
  ScenarioCompareResponse,
  ScreenRequest,
  SearchResponse,
  Simulate2DRequest,
  Simulate2DResponse,
  SimulationParams,
  StreetDepthResponse,
  TerrainPatchResponse,
  ValidationReport,
  ZoneBriefRequest,
  ZoneBriefResponse,
  ZoneHistoryResponse,
} from "./types";
import { getApiAuthHeaders, getApiWorkspaceId } from "./api-auth";
import { readSnapshot, writeSnapshot } from "./snapshot-cache";

const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ??
  (process.env.NODE_ENV === "production" ? "" : "http://localhost:8000")
).replace(/\/$/, "");

export function resolveApiUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${API_BASE}${normalized}`;
}

function catchmentPath(slug: string, suffix = ""): string {
  return `${API_BASE}/v1/catchments/${encodeURIComponent(slug)}${suffix}`;
}

export class ApiError extends Error {
  status: number;
  detail: string | null;

  constructor(message: string, status: number, detail: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.detail = detail;
  }
}

async function parseErrorDetail(res: Response): Promise<string | null> {
  const body = (await res.json().catch(() => ({}))) as { detail?: unknown };
  if (typeof body.detail === "string") return body.detail;
  if (Array.isArray(body.detail)) {
    const msgs = body.detail
      .map((item) =>
        item && typeof item === "object" && "msg" in item
          ? String((item as { msg: unknown }).msg)
          : null,
      )
      .filter((m): m is string => Boolean(m));
    if (msgs.length > 0) return msgs.join("; ");
  }
  return null;
}

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const detail = await parseErrorDetail(res);
    throw new ApiError(detail || `API request failed (${res.status})`, res.status, detail);
  }
  return res.json() as Promise<T>;
}



export interface ViewportQuery {
  bbox?: [number, number, number, number];
  limit?: number;
}

function buildViewportQueryString(vp?: ViewportQuery): string {
  if (!vp) return "";
  const q = new URLSearchParams();
  if (vp.bbox) q.set("bbox", vp.bbox.map((v) => v.toFixed(5)).join(","));
  if (vp.limit !== undefined) q.set("limit", String(vp.limit));
  const s = q.toString();
  return s ? `?${s}` : "";
}

const zonesCache = new Map<string, { at: number; data: OrganicZonesResponse }>();
type ZonesInflightRequest = {
  controller: AbortController;
  promise: Promise<OrganicZonesResponse>;
  subscribers: number;
  settled: boolean;
};
const zonesInflight = new Map<string, ZonesInflightRequest>();
const ZONES_CACHE_TTL_MS = 60_000;
const MAX_ZONES_CACHE_ENTRIES = 8;

function cacheZonesResponse(key: string, data: OrganicZonesResponse): void {
  const now = Date.now();
  for (const [cachedKey, value] of zonesCache) {
    if (now - value.at >= ZONES_CACHE_TTL_MS) zonesCache.delete(cachedKey);
  }
  zonesCache.delete(key);
  zonesCache.set(key, { at: now, data });
  while (zonesCache.size > MAX_ZONES_CACHE_ENTRIES) {
    const oldestKey = zonesCache.keys().next().value as string | undefined;
    if (oldestKey === undefined) break;
    zonesCache.delete(oldestKey);
  }
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function zonesCacheKey(slug: string, params: SimulationParams): string {
  return `${slug}:${stableStringify(params)}`;
}

function subscribeToZonesRequest(
  request: ZonesInflightRequest,
  signal?: AbortSignal,
): Promise<OrganicZonesResponse> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException("The operation was aborted.", "AbortError"));
  }
  request.subscribers += 1;

  return new Promise((resolve, reject) => {
    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      signal?.removeEventListener("abort", onAbort);
      request.subscribers -= 1;
      if (request.subscribers === 0 && !request.settled) request.controller.abort();
    };
    const onAbort = () => {
      release();
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    request.promise.then(
      (data) => {
        if (!active) return;
        release();
        resolve(data);
      },
      (error: unknown) => {
        if (!active) return;
        release();
        reject(error);
      },
    );
  });
}

export async function simulateOrganicZones(
  slug: string,
  params: SimulationParams,
  signal?: AbortSignal,
  viewport?: ViewportQuery
): Promise<OrganicZonesResponse> {
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  const workspaceId = await getApiWorkspaceId();
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  const vpQs = buildViewportQueryString(viewport);
  const key = `${workspaceId}:${zonesCacheKey(slug, params)}:${vpQs}`;
  const hit = zonesCache.get(key);
  if (hit && Date.now() - hit.at < ZONES_CACHE_TTL_MS) {
    zonesCache.delete(key);
    zonesCache.set(key, hit);
    return hit.data;
  }
  if (hit) zonesCache.delete(key);
  const pending = zonesInflight.get(key);
  if (pending && !pending.controller.signal.aborted) {
    return subscribeToZonesRequest(pending, signal);
  }
  const controller = new AbortController();
  const req = (async () => {
    const res = await fetch(`${catchmentPath(slug, "/zones")}${vpQs}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
      body: JSON.stringify(params),
      signal: controller.signal,
    });
    const data = await handleJson<OrganicZonesResponse>(res);
    cacheZonesResponse(key, data);
    return data;
  })();
  const request: ZonesInflightRequest = {
    controller,
    promise: req,
    subscribers: 0,
    settled: false,
  };
  request.promise = req.finally(() => {
    request.settled = true;
    if (zonesInflight.get(key) === request) zonesInflight.delete(key);
  });
  zonesInflight.set(key, request);
  return subscribeToZonesRequest(request, signal);
}

export async function simulateH3Grid(
  slug: string,
  params: SimulationParams,
  signal?: AbortSignal,
  viewport?: ViewportQuery
): Promise<CatchmentHexResponse> {
  const res = await fetch(`${catchmentPath(slug, "/simulate")}${buildViewportQueryString(viewport)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(params),
    signal,
  });
  return handleJson<CatchmentHexResponse>(res);
}

export async function screenPortfolioSites(
  slug: string,
  req: ScreenRequest,
  signal?: AbortSignal
): Promise<PortfolioScreenResponse> {
  const res = await fetch(catchmentPath(slug, "/screen"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(req),
    signal,
  });
  return handleJson<PortfolioScreenResponse>(res);
}

const OVERLAY_PATH_MAP: Record<
  "drains" | "parks" | "underpasses" | "incidents" | "micro-drains" | "micro" | "sar-flood-mask" | "sar",
  string
> = {
  drains: "/drains",
  parks: "/parks",
  underpasses: "/underpasses",
  incidents: "/incidents",
  "micro-drains": "/micro",
  micro: "/micro",
  "sar-flood-mask": "/sar",
  sar: "/sar",
};

export async function fetchOverlay(
  slug: string,
  layer: keyof typeof OVERLAY_PATH_MAP,
  signal?: AbortSignal,
  viewport?: ViewportQuery
): Promise<GenericFeatureCollection> {
  const headers = layer === "incidents" ? await getApiAuthHeaders() : undefined;
  const res = await fetch(
    `${catchmentPath(slug, OVERLAY_PATH_MAP[layer])}${buildViewportQueryString(viewport)}`,
    { signal, headers },
  );
  return handleJson<GenericFeatureCollection>(res);
}

const staticCache = new Map<string, { at: number; data: unknown }>();
const staticInflight = new Map<string, Promise<unknown>>();
const STATIC_CACHE_TTL_MS = 5 * 60_000;

async function cachedGet<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = staticCache.get(key);
  if (hit && Date.now() - hit.at < STATIC_CACHE_TTL_MS) {
    return hit.data as T;
  }
  const pending = staticInflight.get(key);
  if (pending) return pending as Promise<T>;
  const promise = fetcher()
    .then((data) => {
      staticCache.set(key, { at: Date.now(), data });
      writeSnapshot(key, data);
      return data;
    })
    .catch((err) => {
      const offline = readSnapshot<T>(key);
      if (offline !== null) {
        staticCache.set(key, { at: Date.now(), data: offline });
        return offline;
      }
      throw err;
    })
    .finally(() => {
      staticInflight.delete(key);
    });
  staticInflight.set(key, promise);
  return promise;
}

export async function fetchValidation(slug: string, signal?: AbortSignal): Promise<ValidationReport> {
  if (signal) {
    const res = await fetch(catchmentPath(slug, "/validation"), { signal });
    return handleJson<ValidationReport>(res);
  }
  return cachedGet(`validation:${slug}`, async () => {
    const res = await fetch(catchmentPath(slug, "/validation"));
    return handleJson<ValidationReport>(res);
  });
}

export async function fetchMethodology(slug: string, signal?: AbortSignal): Promise<MethodologyReport> {
  if (signal) {
    const res = await fetch(catchmentPath(slug, "/methodology"), { signal });
    return handleJson<MethodologyReport>(res);
  }
  return cachedGet(`methodology:${slug}`, async () => {
    const res = await fetch(catchmentPath(slug, "/methodology"));
    return handleJson<MethodologyReport>(res);
  });
}

export async function fetchDataSources(slug: string, signal?: AbortSignal): Promise<DataSourceCitation[]> {
  if (signal) {
    const res = await fetch(catchmentPath(slug, "/sources"), { signal });
    return handleJson<DataSourceCitation[]>(res);
  }
  return cachedGet(`data-sources:${slug}`, async () => {
    const res = await fetch(catchmentPath(slug, "/sources"));
    return handleJson<DataSourceCitation[]>(res);
  });
}

export async function fetchFlowPaths(slug: string, signal?: AbortSignal): Promise<FlowPathsResponse> {
  const res = await fetch(catchmentPath(slug, "/flows"), { signal });
  return handleJson<FlowPathsResponse>(res);
}

export async function fetchForecast(slug: string, signal?: AbortSignal): Promise<CatchmentForecastResponse> {
  const res = await fetch(catchmentPath(slug, "/forecast"), { signal });
  return handleJson<CatchmentForecastResponse>(res);
}

export async function fetchBasins(signal?: AbortSignal): Promise<BasinRegistryEntry[]> {
  if (signal) {
    const res = await fetch(`${API_BASE}/v1/basins`, { signal });
    return handleJson<BasinRegistryEntry[]>(res);
  }
  return cachedGet("basins", async () => {
    const res = await fetch(`${API_BASE}/v1/basins`);
    return handleJson<BasinRegistryEntry[]>(res);
  });
}

export async function fetchTerrainPatch(
  slug: string,
  zoneId: string,
  signal?: AbortSignal
): Promise<TerrainPatchResponse> {
  const res = await fetch(catchmentPath(slug, `/zones/${encodeURIComponent(zoneId)}/terrain`), {
    signal,
    headers: await getApiAuthHeaders(),
  });
  return handleJson<TerrainPatchResponse>(res);
}

export async function fetchStreetDepthFlood(
  imageId: string,
  accessToken: string,
  signal?: AbortSignal
): Promise<StreetDepthResponse> {
  const res = await fetch(`${API_BASE}/v1/street/depth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify({ image_id: imageId, access_token: accessToken }),
    signal,
  });
  return handleJson<StreetDepthResponse>(res);
}

export async function fetchCatchments(signal?: AbortSignal): Promise<CatchmentMeta[]> {
  const res = await fetch(`${API_BASE}/v1/catchments`, { signal });
  return handleJson<CatchmentMeta[]>(res);
}

export async function fetchBoundary(slug: string, signal?: AbortSignal): Promise<GenericFeatureCollection> {
  const res = await fetch(catchmentPath(slug, "/boundary"), { signal });
  return handleJson<GenericFeatureCollection>(res);
}

export async function fetchLocationInspection(
  slug: string,
  params: LocationInspectParams,
  signal?: AbortSignal
): Promise<LocationInspectionResponse> {
  const query = new URLSearchParams({
    lat: String(params.lat),
    lng: String(params.lng),
  });
  if (params.rainfall_mm_hr !== undefined) query.set("rainfall_mm_hr", String(params.rainfall_mm_hr));
  if (params.projection_years !== undefined) query.set("projection_years", String(params.projection_years));
  if (params.nbs_pct !== undefined) query.set("nbs_pct", String(params.nbs_pct));
  if (params.park_detention !== undefined) query.set("park_detention", params.park_detention ? "true" : "false");
  const res = await fetch(`${catchmentPath(slug, "/inspect")}?${query.toString()}`, {
    signal,
    headers: await getApiAuthHeaders(),
  });
  return handleJson<LocationInspectionResponse>(res);
}

export async function simulateZone2D(
  slug: string,
  zoneId: string,
  req: Simulate2DRequest,
  signal?: AbortSignal
): Promise<Simulate2DResponse> {
  const res = await fetch(catchmentPath(slug, `/zones/${encodeURIComponent(zoneId)}/sim-2d`), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(req),
    signal,
  });
  return handleJson<Simulate2DResponse>(res);
}

export async function fetchZoneBrief(
  slug: string,
  zoneId: string,
  req: ZoneBriefRequest,
  signal?: AbortSignal
): Promise<ZoneBriefResponse> {
  const res = await fetch(catchmentPath(slug, `/zones/${encodeURIComponent(zoneId)}/brief`), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(req),
    signal,
  });
  return handleJson<ZoneBriefResponse>(res);
}

export async function downloadZoneBriefPdf(
  slug: string,
  zoneId: string,
  brief: ZoneBriefResponse,
  signal?: AbortSignal,
): Promise<Blob> {
  const res = await fetch(catchmentPath(slug, `/zones/${encodeURIComponent(zoneId)}/brief/pdf`), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify({
      ...brief,
      gemini_web_research_text: null,
      gemini_search_suggestions_html: null,
      web_research_sources: [],
    }),
    signal,
  });
  if (!res.ok) {
    throw new ApiError(`PDF export failed (HTTP ${res.status})`, res.status);
  }
  return res.blob();
}

export interface SavedScenarioCreatePayload {
  catchment_slug: string;
  name: string;
  rainfall_mm_hr: number;
  projection_years: number;
  nbs_impervious_reduction_pct: number;
  park_detention_enabled: boolean;
  target_zone_id: string | null;
}

export async function listWorkspaceScenarios(
  workspaceId: string,
  catchmentSlug: string,
  signal?: AbortSignal,
): Promise<SavedScenarioItem[]> {
  const res = await fetch(
    `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios?catchment_slug=${encodeURIComponent(catchmentSlug)}`,
    { signal, headers: await getApiAuthHeaders() },
  );
  const rows = await handleJson<unknown>(res);
  if (!Array.isArray(rows)) {
    throw new ApiError("Scenario list response was invalid.", res.status);
  }
  return rows as SavedScenarioItem[];
}

export async function createWorkspaceScenario(
  workspaceId: string,
  payload: SavedScenarioCreatePayload,
): Promise<SavedScenarioItem> {
  const res = await fetch(`${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(payload),
  });
  return handleJson<SavedScenarioItem>(res);
}

export async function deleteWorkspaceScenario(
  workspaceId: string,
  scenarioId: string,
): Promise<void> {
  const res = await fetch(
    `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios/${encodeURIComponent(scenarioId)}`,
    { method: "DELETE", headers: await getApiAuthHeaders() },
  );
  if (!res.ok) {
    throw new ApiError(`Scenario delete failed (${res.status})`, res.status);
  }
}

export async function compareScenarios(
  slug: string,
  baseline: SimulationParams,
  candidate: SimulationParams,
  topK = 12,
  signal?: AbortSignal,
): Promise<ScenarioCompareResponse> {
  const res = await fetch(catchmentPath(slug, "/compare"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify({ baseline, candidate, top_k: topK }),
    signal,
  });
  return handleJson<ScenarioCompareResponse>(res);
}

export async function fetchCatchmentAlerts(
  slug: string,
  signal?: AbortSignal,
): Promise<CatchmentAlertsResponse> {
  const res = await fetch(catchmentPath(slug, "/alerts"), { signal });
  return handleJson<CatchmentAlertsResponse>(res);
}

export async function searchCatchmentFeatures(
  slug: string,
  query: string,
  limit = 20,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const qs = new URLSearchParams({ q: query, limit: String(limit) });
  const res = await fetch(`${catchmentPath(slug, "/search")}?${qs.toString()}`, {
    signal,
    headers: await getApiAuthHeaders(),
  });
  return handleJson<SearchResponse>(res);
}

export async function downloadCatchmentExport(
  slug: string,
  layer: "zones" | "drains" | "parks" | "underpasses" | "incidents",
  format: "geojson" | "csv",
  signal?: AbortSignal,
): Promise<Blob> {
  const qs = new URLSearchParams({ layer, format });
  const res = await fetch(`${catchmentPath(slug, "/export")}?${qs.toString()}`, {
    signal,
    headers: await getApiAuthHeaders(),
  });
  if (!res.ok) {
    const detail = await parseErrorDetail(res);
    throw new ApiError(detail || `Export failed (HTTP ${res.status})`, res.status, detail);
  }
  return res.blob();
}

export async function createFieldIncidentReport(
  slug: string,
  payload: FieldIncidentCreatePayload,
  signal?: AbortSignal,
): Promise<FieldIncidentRecord> {
  const res = await fetch(catchmentPath(slug, "/reports"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(payload),
    signal,
  });
  return handleJson<FieldIncidentRecord>(res);
}

export async function listFieldIncidentReports(
  slug: string,
  reviewStatus: IncidentReviewStatus = "pending",
  signal?: AbortSignal,
): Promise<FieldIncidentRecord[]> {
  const qs = new URLSearchParams({ review_status: reviewStatus });
  const res = await fetch(`${catchmentPath(slug, "/reports")}?${qs.toString()}`, {
    signal,
    headers: await getApiAuthHeaders(),
  });
  return handleJson<FieldIncidentRecord[]>(res);
}

export async function reviewFieldIncidentReport(
  slug: string,
  reportId: string,
  reviewStatus: "approved" | "rejected",
  signal?: AbortSignal,
): Promise<FieldIncidentRecord> {
  const res = await fetch(
    catchmentPath(slug, `/reports/${encodeURIComponent(reportId)}/review`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
      body: JSON.stringify({ review_status: reviewStatus }),
      signal,
    },
  );
  return handleJson<FieldIncidentRecord>(res);
}

export async function fetchAblationReport(
  slug: string,
  signal?: AbortSignal,
): Promise<AblationReportResponse> {
  const res = await fetch(catchmentPath(slug, "/ablation"), {
    signal,
    headers: await getApiAuthHeaders(),
  });
  return handleJson<AblationReportResponse>(res);
}

export async function fetchZoneHistory(
  slug: string,
  zoneId: string,
  radiusM = 1500,
  signal?: AbortSignal,
): Promise<ZoneHistoryResponse> {
  const qs = new URLSearchParams({ radius_m: String(radiusM) });
  const res = await fetch(
    `${catchmentPath(slug, `/zones/${encodeURIComponent(zoneId)}/history`)}?${qs.toString()}`,
    { signal, headers: await getApiAuthHeaders() },
  );
  return handleJson<ZoneHistoryResponse>(res);
}

export async function calibrateWeights(
  slug: string,
  req: CalibrateWeightsRequest,
  signal?: AbortSignal,
): Promise<CalibrateWeightsResponse> {
  const res = await fetch(catchmentPath(slug, "/calibrate"), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(req),
    signal,
  });
  return handleJson<CalibrateWeightsResponse>(res);
}


/**
 * Alias for fetchLocationInspection — matches the fetchInspectLocation name
 * used by some components and the task spec.
 */
export const fetchInspectLocation = fetchLocationInspection;
