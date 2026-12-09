import type {
  CatchmentHexResponse,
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

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? (process.env.NODE_ENV === "production" ? "" : "http://localhost:8000");

async function handleJson<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail || `API request failed (${res.status})`);
  }
  return res.json() as Promise<T>;
}

const zonesCache = new Map<string, { at: number; data: OrganicZonesResponse }>();
const zonesInflight = new Map<string, Promise<OrganicZonesResponse>>();
const ZONES_CACHE_TTL_MS = 60_000;

function zonesCacheKey(slug: string, params: SimulationParams): string {
  return `${slug}:${JSON.stringify(params, Object.keys(params).sort())}`;
}

export async function simulateOrganicZones(
  slug: string,
  params: SimulationParams,
  signal?: AbortSignal
): Promise<OrganicZonesResponse> {
  const key = zonesCacheKey(slug, params);
  const hit = zonesCache.get(key);
  if (hit && Date.now() - hit.at < ZONES_CACHE_TTL_MS) return hit.data;
  const pending = zonesInflight.get(key);
  if (pending) return pending;
  const req = (async () => {
    const res = await fetch(`${API_BASE}/v1/catchments/${slug}/zones/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params),
      signal,
    });
    const data = await handleJson<OrganicZonesResponse>(res);
    zonesCache.set(key, { at: Date.now(), data });
    return data;
  })();
  zonesInflight.set(key, req);
  try {
    return await req;
  } finally {
    zonesInflight.delete(key);
  }
}

if (typeof window !== "undefined") {
  void simulateOrganicZones("barapullah", {
    rainfall_mm_hr: 60,
    projection_years: 0,
    nbs_impervious_reduction_pct: 0,
    park_detention_enabled: false,
  }).catch(() => {});
}

export async function simulateH3Grid(
  slug: string,
  params: SimulationParams,
  signal?: AbortSignal
): Promise<CatchmentHexResponse> {
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/simulate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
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
    headers: { "Content-Type": "application/json" },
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
  const res = await fetch(`${API_BASE}/v1/catchments/${slug}/${layer}`, { signal });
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
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_id: imageId, access_token: accessToken }),
    signal,
  });
  return handleJson<StreetDepthResponse>(res);
}
