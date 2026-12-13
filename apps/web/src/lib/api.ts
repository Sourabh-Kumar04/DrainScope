import type {
  CatchmentHexResponse,
  CatchmentMeta,
  DataSourceCitation,
  FlowPathsResponse,
  GenericFeatureCollection,
  MethodologyReport,
  OrganicZonesResponse,
  PortfolioScreenResponse,
  ScreenRequest,
  SimulationParams,
  StreetDepthResponse,
  TerrainPatchResponse,
  ValidationReport,
} from "./types";
import { getApiAuthHeaders, getApiWorkspaceId } from "./api-auth";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:8000");

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `API request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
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

function zonesCacheKey(slug: string, params: SimulationParams): string {
  return `${slug}:${JSON.stringify(params, Object.keys(params).sort())}`;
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
  signal?: AbortSignal
): Promise<OrganicZonesResponse> {
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  const workspaceId = await getApiWorkspaceId();
  if (signal?.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }
  const key = `${workspaceId}:${zonesCacheKey(slug, params)}`;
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
    const res = await fetch(`${API_BASE}/v1/catchments/${slug}/zones/simulate`, {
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
  signal?: AbortSignal
): Promise<CatchmentHexResponse> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/simulate`, {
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
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/screen`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
    body: JSON.stringify(req),
    signal,
  });
  return handleJson<PortfolioScreenResponse>(res);
}

export async function fetchOverlay(
  slug: string,
  layer: "drains" | "parks" | "underpasses" | "incidents" | "micro-drains",
  signal?: AbortSignal
): Promise<GenericFeatureCollection> {
  const headers = layer === "incidents" ? await getApiAuthHeaders() : undefined;
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/${layer}`, { signal, headers });
  return handleJson<GenericFeatureCollection>(res);
}

export async function fetchValidation(slug: string, signal?: AbortSignal): Promise<ValidationReport> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/validation`, { signal });
  return handleJson<ValidationReport>(res);
}

export async function fetchMethodology(slug: string, signal?: AbortSignal): Promise<MethodologyReport> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/methodology`, { signal });
  return handleJson<MethodologyReport>(res);
}

export async function fetchDataSources(slug: string, signal?: AbortSignal): Promise<DataSourceCitation[]> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/data-sources`, { signal });
  return handleJson<DataSourceCitation[]>(res);
}

export async function fetchFlowPaths(slug: string, signal?: AbortSignal): Promise<FlowPathsResponse> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/flow-paths`, { signal });
  return handleJson<FlowPathsResponse>(res);
}

export async function fetchTerrainPatch(
  slug: string,
  zoneId: string,
  signal?: AbortSignal
): Promise<TerrainPatchResponse> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/zones/${encodeURIComponent(zoneId)}/terrain-patch`, {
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
  const res = await fetch(`${API_BASE}/v1/catchments/street/depth-flood`, {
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
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/boundary`, { signal });
  return handleJson<GenericFeatureCollection>(res);
}
