"use client";
import dynamic from "next/dynamic";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Box,
  Check,
  Layers,
  MapPin,
  Search,
  Share2,
} from "lucide-react";
import {
  fetchBoundary,
  fetchFlowPaths,
  fetchForecast,
  fetchMethodology,
  fetchOverlay,
  fetchValidation,
  simulateH3Grid,
  simulateOrganicZones,
} from "@/lib/api";
import type {
  BasemapMode,
  CatchmentSummary,
  DisplayMode,
  FlowPathItem,
  GenericFeatureCollection,
  HexFeature,
  LandmarkTarget,
  MethodologyReport,
  MetricMode,
  MicroDrainProperties,
  ProjectionYear,
  ValidationReport,
  ZoneFeatureCollection,
  ZoneProperties,
} from "@/lib/types";
import CatchmentMap from "./CatchmentMap";
import HydroTelemetryPane from "./HydroTelemetryPane";
import BottomControlDeck, { type CatchmentForecastInfo } from "./BottomControlDeck";
import KpiStrip from "./KpiStrip";
import MethodologyModal from "./MethodologyModal";
import MicroDrainEvidenceCard from "./MicroDrainEvidenceCard";
import { Slider } from "@/components/ui/Slider";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useOidcSession } from "@/lib/oidc-context";
import { useCatchment } from "@/lib/catchment-context";

const StreetViewModal = dynamic(() => import("./StreetViewModal"), { ssr: false });
const FlowSandbox3DModal = dynamic(() => import("./FlowSandbox3DModal"), { ssr: false });
const ZoneBriefModal = dynamic(() => import("./ZoneBriefModal"), { ssr: false });
const LocationInspectorDrawer = dynamic(() => import("./LocationInspectorDrawer"), { ssr: false });

function parseYear(raw: string | null): ProjectionYear {
  const n = Number(raw);
  if (n === 2 || n === 5 || n === 10) return n;
  return 0;
}

type LayerSwatch = { node: React.ReactNode; note: string };

const ZONE_RAMP_SWATCH: LayerSwatch = {
  note: "Zone severity ramp: Teal (#2dd4bf) → Sky (#0ea5e9) → Amber (#f59e0b) → Rose (#f43f5e)",
  node: (
    <span
      aria-hidden="true"
      className="inline-block h-2 w-6 shrink-0 rounded-sm"
      style={{ backgroundImage: "linear-gradient(90deg, #2dd4bf 0%, #0ea5e9 34%, #f59e0b 68%, #f43f5e 100%)" }}
    />
  ),
};

const FLOW_SWATCH: LayerSwatch = {
  note: "Downhill flow paths (cyan, directional)",
  node: (
    <svg aria-hidden="true" viewBox="0 0 22 8" className="h-2 w-5 shrink-0">
      <line x1="1" y1="4" x2="15" y2="4" stroke="#22D3EE" strokeWidth="2" />
      <polygon points="15,1 21,4 15,7" fill="#22D3EE" />
    </svg>
  ),
};

const DRAIN_DEFICIT_SWATCH: LayerSwatch = {
  note: "Drain-deficit corridors (amber, dashed)",
  node: (
    <svg aria-hidden="true" viewBox="0 0 22 8" className="h-2 w-5 shrink-0">
      <line x1="1" y1="4" x2="21" y2="4" stroke="#F59E0B" strokeWidth="2" strokeDasharray="4 3" />
    </svg>
  ),
};

const INCIDENT_PIN_SWATCH: LayerSwatch = {
  note: "Incident records with photo evidence badge",
  node: (
    <span aria-hidden="true" className="relative inline-flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-full bg-[#F59E0B]">
      <span className="absolute -right-0.5 -top-1 h-1.5 w-1.5 rounded-full border border-[#090D12] bg-[#5BB4F8]" />
    </span>
  ),
};

const SAR_SWATCH: LayerSwatch = {
  note: "Observed SAR water gain (indigo, hatched)",
  node: (
    <span
      aria-hidden="true"
      className="inline-block h-2.5 w-5 shrink-0 rounded-sm border border-indigo-400/70"
      style={{ backgroundImage: "repeating-linear-gradient(45deg, rgba(129,140,248,0.95) 0 2px, rgba(16,23,34,0.2) 2px 5px)" }}
    />
  ),
};


const MAP_VERSIONS: Array<{ id: BasemapMode; label: string; swatch: string; dot: string }> = [
  { id: "dark", label: "Dark 3D", swatch: "border-sky-400/50 bg-sky-500/20 text-sky-100", dot: "bg-sky-400" },
  { id: "terrain", label: "Topo", swatch: "border-emerald-400/50 bg-emerald-500/20 text-emerald-100", dot: "bg-emerald-400" },
  { id: "satellite", label: "Satellite", swatch: "border-amber-400/50 bg-amber-500/20 text-amber-100", dot: "bg-amber-400" },
  { id: "voyager", label: "Atlas", swatch: "border-indigo-400/50 bg-indigo-500/20 text-indigo-100", dot: "bg-slate-200" },
];

export default function CatchmentWorkspace() {
  const searchParams = useSearchParams();
  const { slug: SLUG, activeCatchment } = useCatchment();
  const initialRain = Math.min(150, Math.max(10, Number(searchParams.get("rain")) || 60));
  const initialYr = parseYear(searchParams.get("yr"));
  const initialNbs = Math.min(40, Math.max(0, Number(searchParams.get("nbs")) || 0));
  const initialClog = Math.min(100, Math.max(0, Number(searchParams.get("clog")) || 0));
  const initialPark = searchParams.get("park") === "1";
  const styleParam = searchParams.get("style");
  const initialBasemap: BasemapMode =
    styleParam === "terrain" || styleParam === "satellite" || styleParam === "voyager" ? styleParam : "dark";
  const initialZoneParam = searchParams.get("zone");
  const initialLatParam = Number(searchParams.get("lat"));
  const initialLngParam = Number(searchParams.get("lng"));
  const initialZoomParam = Number(searchParams.get("zoom"));
  const initialLabelParam = searchParams.get("label");
  const initialFlyTarget: LandmarkTarget | null =
    Number.isFinite(initialLatParam) &&
    Number.isFinite(initialLngParam) &&
    initialLatParam !== 0 &&
    initialLngParam !== 0
      ? {
          label: initialLabelParam || "Target Location",
          subtitle: "Linked coordinate",
          lat: initialLatParam,
          lng: initialLngParam,
          zoom: Number.isFinite(initialZoomParam) && initialZoomParam >= 8 ? initialZoomParam : 14.2,
        }
      : null;
  const { workspaceId } = useOidcSession();

  const [metric, setMetric] = useState<MetricMode>("ips_score");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("contours");
  const [basemap, setBasemap] = useState<BasemapMode>(initialBasemap);
  const [is3D, setIs3D] = useState<boolean>(true);
  const [showFlow, setShowFlow] = useState<boolean>(false);
  const [stormMinute, setStormMinute] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [contourOpacity, setContourOpacity] = useState<number>(0.9);
  const [rainfallMmHr, setRainfallMmHr] = useState<number>(initialRain);
  const [projectionYears, setProjectionYears] = useState<ProjectionYear>(initialYr);
  const [nbsPct, setNbsPct] = useState<number>(initialNbs);
  const [drainClogPct, setDrainClogPct] = useState<number>(initialClog);
  const [parkDetention, setParkDetention] = useState<boolean>(initialPark);
  const [zoneOnlyFix, setZoneOnlyFix] = useState<boolean>(false);
  const [showDrains, setShowDrains] = useState<boolean>(true);
  const [showParks, setShowParks] = useState<boolean>(false);
  const [showIncidents, setShowIncidents] = useState<boolean>(false);
  const [showUnderpasses, setShowUnderpasses] = useState<boolean>(false);
  const [showMicroDrains, setShowMicroDrains] = useState<boolean>(false);
  const [inspectTarget, setInspectTarget] = useState<{ lat: number; lng: number } | null>(null);
  const [viewportBbox, setViewportBbox] = useState<[number, number, number, number] | null>(null);
  const [sarMaskAvailable, setSarMaskAvailable] = useState<boolean>(false);
  const [showSarMask, setShowSarMask] = useState<boolean>(false);
  const [sarMask, setSarMask] = useState<GenericFeatureCollection | null>(null);

  const [boundary, setBoundary] = useState<GenericFeatureCollection | null>(null);
  const [zones, setZones] = useState<ZoneFeatureCollection | null>(null);
  const [hexes, setHexes] = useState<HexFeature[]>([]);
  const [drains, setDrains] = useState<GenericFeatureCollection | null>(null);
  const [parks, setParks] = useState<GenericFeatureCollection | null>(null);
  const [underpasses, setUnderpasses] = useState<GenericFeatureCollection | null>(null);
  const [incidents, setIncidents] = useState<GenericFeatureCollection | null>(null);
  const [microDrains, setMicroDrains] = useState<GenericFeatureCollection | null>(null);
  const [selectedMicroDrain, setSelectedMicroDrain] = useState<MicroDrainProperties | null>(null);
  const [flowPaths, setFlowPaths] = useState<FlowPathItem[]>([]);
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [methodology, setMethodology] = useState<MethodologyReport | null>(null);
  const [summary, setSummary] = useState<CatchmentSummary | null>(null);
  const [forecast, setForecast] = useState<CatchmentForecastInfo | null>(null);
  const [selectedZone, setSelectedZone] = useState<ZoneProperties | null>(null);
  const [pendingZoneId, setPendingZoneId] = useState<string | null>(initialZoneParam);
  const [flyTarget, setFlyTarget] = useState<LandmarkTarget | null>(initialFlyTarget);

  const [streetViewOpen, setStreetViewOpen] = useState<boolean>(false);
  const [sandboxOpen, setSandboxOpen] = useState<boolean>(false);
  const [briefOpen, setBriefOpen] = useState<boolean>(false);
  const [methodologyOpen, setMethodologyOpen] = useState<boolean>(false);
  const [copiedLink, setCopiedLink] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [layerErrors, setLayerErrors] = useState<string[]>([]);

  const [layersOpen, setLayersOpen] = useState(false);
  const [jumpOpen, setJumpOpen] = useState(false);
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement | null>(null);
  const zonesRef = useRef<ZoneFeatureCollection | null>(null);
  const selectedZoneIdRef = useRef<string | null>(null);
  const lastUrlNavKeyRef = useRef<string>(
    initialZoneParam
      ? `zone:${initialZoneParam}`
      : initialFlyTarget
        ? `fly:${initialFlyTarget.lat},${initialFlyTarget.lng},${initialFlyTarget.label}`
        : "",
  );
  zonesRef.current = zones;

  const selectedZoneId = selectedZone?.zone_id ?? null;
  selectedZoneIdRef.current = selectedZoneId;

  const applyMapNavParams = useCallback((params: URLSearchParams) => {
    const zoneParam = params.get("zone");
    if (zoneParam) {
      setDisplayMode("contours");
      setFlyTarget(null);
      setSelectedMicroDrain(null);
      setZoneOnlyFix(false);
      const hit = zonesRef.current?.features.find((f) => f.properties.zone_id === zoneParam)?.properties;
      if (hit) {
        setSelectedZone(hit);
        setPendingZoneId(null);
      } else {
        setPendingZoneId(zoneParam);
      }
      return `zone:${zoneParam}`;
    }
    const lat = Number(params.get("lat"));
    const lng = Number(params.get("lng"));
    const zoom = Number(params.get("zoom"));
    const label = params.get("label");
    if (Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0) {
      const target: LandmarkTarget = {
        label: label || "Target Location",
        subtitle: "Linked coordinate",
        lat,
        lng,
        zoom: Number.isFinite(zoom) && zoom >= 8 ? zoom : 14.2,
      };
      setSelectedZone(null);
      setZoneOnlyFix(false);
      setSelectedMicroDrain(null);
      setPendingZoneId(null);
      setFlyTarget((prev) =>
        prev && prev.lat === target.lat && prev.lng === target.lng && prev.label === target.label ? prev : target,
      );
      return `fly:${lat},${lng},${target.label}`;
    }
    return "";
  }, []);

  useEffect(() => {
    const zoneParam = searchParams.get("zone");
    const latParam = searchParams.get("lat");
    const lngParam = searchParams.get("lng");
    const labelParam = searchParams.get("label");
    const navKey = zoneParam
      ? `zone:${zoneParam}`
      : latParam && lngParam
        ? `fly:${Number(latParam)},${Number(lngParam)},${labelParam || "Target Location"}`
        : "";
    if (!navKey || navKey === lastUrlNavKeyRef.current) return;
    if (zoneParam && zoneParam === selectedZoneIdRef.current) {
      lastUrlNavKeyRef.current = navKey;
      return;
    }
    lastUrlNavKeyRef.current = applyMapNavParams(new URLSearchParams(searchParams.toString()));
  }, [searchParams, applyMapNavParams]);

  useEffect(() => {
    const onMapNav = (ev: Event) => {
      const href = (ev as CustomEvent<string>).detail;
      if (typeof href !== "string") return;
      try {
        const parsed = new URL(href, window.location.origin);
        const key = applyMapNavParams(parsed.searchParams);
        if (key) lastUrlNavKeyRef.current = key;
      } catch {
        // Ignore malformed navigation events.
      }
    };
    window.addEventListener("drainscope:map-nav", onMapNav);
    return () => window.removeEventListener("drainscope:map-nav", onMapNav);
  }, [applyMapNavParams]);
  const requestRain = useDebouncedValue(rainfallMmHr);
  const requestProjectionYears = useDebouncedValue(projectionYears);
  const requestNbsPct = useDebouncedValue(nbsPct);
  const requestDrainClogPct = useDebouncedValue(drainClogPct);
  const requestParkDetention = useDebouncedValue(parkDetention);
  const requestTargetZoneId = useDebouncedValue(zoneOnlyFix ? selectedZoneId : null);

  const topZones = useMemo(() => {
    if (!zones) return [];
    return [...zones.features]
      .map((f) => f.properties)
      .sort((a, b) => b[metric] - a[metric]);
  }, [zones, metric]);

  const activeZone = selectedZone ?? topZones[0] ?? null;

  const filteredZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return topZones.slice(0, 5);
    return topZones
      .filter(
        (z) =>
          z.zone_id.toLowerCase().includes(q) ||
          (z.hotspot_id ?? "").toLowerCase().includes(q) ||
          z.diagnosis_headline.toLowerCase().includes(q) ||
          z.nearest_drain_name.toLowerCase().includes(q) ||
          z.park_name.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [topZones, query]);

  const filteredLandmarks = useMemo(() => {
    const list = activeCatchment?.landmarks ?? [];
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (l) => l.label.toLowerCase().includes(q) || l.subtitle.toLowerCase().includes(q),
    );
  }, [activeCatchment, query]);

  useEffect(() => {
    if (!SLUG) return;
    const controller = new AbortController();
    fetchOverlay(SLUG, "sar-flood-mask", controller.signal)
      .then((fc: GenericFeatureCollection | null) => {
        if (controller.signal.aborted) return;
        const has = Boolean(fc && fc.features && fc.features.length > 0);
        setSarMask(has ? fc : null);
        setSarMaskAvailable(has);
        if (!has) setShowSarMask(false);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [SLUG]);

  const handleSarAvailability = useCallback((available: boolean) => {
    setSarMaskAvailable((prev) => (prev === available ? prev : available));
    if (!available) setShowSarMask(false);
  }, []);

  useEffect(() => {
    if (!isPlaying) return;
    const id = window.setInterval(() => {
      setStormMinute((prev) => Math.min(60, prev + 1));
    }, 160);
    return () => window.clearInterval(id);
  }, [isPlaying]);

  useEffect(() => {
    if (stormMinute >= 60 && isPlaying) setIsPlaying(false);
  }, [stormMinute, isPlaying]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || "").toUpperCase();
      const inField = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (e.key === "Escape") {
        setJumpOpen(false);
        setLayersOpen(false);
        if (inspectTarget) setInspectTarget(null);
        else if (sandboxOpen) setSandboxOpen(false);
        else if (methodologyOpen) setMethodologyOpen(false);
        else if (streetViewOpen) setStreetViewOpen(false);
        else if (briefOpen) setBriefOpen(false);
        else if (selectedZoneId) {
          setSelectedZone(null);
          setZoneOnlyFix(false);
          setFlyTarget(null);
        }
        return;
      }
      if (!inField && e.key === "/") {
        e.preventDefault();
        setLayersOpen(false);
        setJumpOpen(true);
        searchRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [sandboxOpen, methodologyOpen, streetViewOpen, briefOpen, selectedZoneId, inspectTarget]);

  useEffect(() => {
    if (!SLUG) return;
    const controller = new AbortController();
    setLayerErrors([]);
    const reportFailure = (layer: string, err: Error) => {
      if (err.name !== "AbortError") setLayerErrors((prev) => prev.includes(layer) ? prev : [...prev, layer]);
    };
    setBoundary(null); setDrains(null); setParks(null); setUnderpasses(null); setMicroDrains(null); setFlowPaths([]); setSelectedZone(null);
    fetchBoundary(SLUG, controller.signal).then(setBoundary).catch(() => {});
    fetchOverlay(SLUG, "drains", controller.signal).then(setDrains).catch((err: Error) => reportFailure("drains", err));
    fetchOverlay(SLUG, "parks", controller.signal).then(setParks).catch((err: Error) => reportFailure("parks", err));
    fetchOverlay(SLUG, "underpasses", controller.signal).then(setUnderpasses).catch((err: Error) => reportFailure("underpasses", err));
    fetchOverlay(SLUG, "micro", controller.signal).then(setMicroDrains).catch((err: Error) => reportFailure("micro-drains", err));
    fetchFlowPaths(SLUG, controller.signal).then((r) => setFlowPaths(r.paths)).catch((err: Error) => reportFailure("flow paths", err));
    fetchValidation(SLUG, controller.signal).then(setValidation).catch((err: Error) => reportFailure("validation", err));
    fetchMethodology(SLUG, controller.signal).then(setMethodology).catch((err: Error) => reportFailure("methodology", err));
    let forecastInFlight = false;
    const loadForecast = async () => {
      if (forecastInFlight || controller.signal.aborted) return;
      forecastInFlight = true;
      try {
        const data = await fetchForecast(SLUG, controller.signal) as CatchmentForecastInfo;
        if (!controller.signal.aborted) {
          setForecast(data);
          setLayerErrors((prev) => prev.filter((layer) => layer !== "forecast"));
        }
      } catch (err) {
        if (!controller.signal.aborted) reportFailure("forecast", err instanceof Error ? err : new Error("Forecast request failed."));
      } finally {
        forecastInFlight = false;
      }
    };
    void loadForecast();
    const forecastRefreshTimer = window.setInterval(() => { void loadForecast(); }, 15 * 60 * 1000);
    return () => {
      window.clearInterval(forecastRefreshTimer);
      controller.abort();
    };
  }, [SLUG]);

  useEffect(() => {
    const controller = new AbortController();
    setIncidents(null);
    setLayerErrors((prev) => prev.filter((layer) => layer !== "incidents"));
    if (!workspaceId) {
      setLayerErrors((prev) => prev.includes("incidents") ? prev : [...prev, "incidents"]);
      return () => controller.abort();
    }
    fetchOverlay(SLUG, "incidents", controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setIncidents(data);
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted && err.name !== "AbortError") {
          setLayerErrors((prev) => prev.includes("incidents") ? prev : [...prev, "incidents"]);
        }
      });
    return () => controller.abort();
  }, [SLUG, workspaceId]);

  useEffect(() => {
    if (!SLUG) return;
    const controller = new AbortController();
    setLoading(true);
    const params = {
      rainfall_mm_hr: requestRain,
      projection_years: requestProjectionYears,
      nbs_impervious_reduction_pct: requestNbsPct,
      drain_clog_pct: requestDrainClogPct,
      park_detention_enabled: requestParkDetention,
      target_zone_ids: requestTargetZoneId ? [requestTargetZoneId] : null,
      include_below_cutoff_zones: true,
    };

    const applyZones = async (data: Awaited<ReturnType<typeof simulateOrganicZones>>) => {
      setZones(data.zones_geojson);
      setSummary(data.summary);
      setError(null);
      if (pendingZoneId) {
        let hit = data.zones_geojson.features.find((f) => f.properties.zone_id === pendingZoneId)?.properties;
        if (!hit && isCityScale && !controller.signal.aborted) {
          try {
            const fullData = await simulateOrganicZones(SLUG, params, controller.signal);
            if (!controller.signal.aborted) {
              hit = fullData.zones_geojson.features.find((f) => f.properties.zone_id === pendingZoneId)?.properties;
            }
          } catch (fallbackErr) {
            if (!controller.signal.aborted && !(fallbackErr instanceof Error && fallbackErr.name === "AbortError")) {
              console.warn("Could not resolve pending zone outside viewport:", fallbackErr);
            }
          }
        }
        if (hit && !controller.signal.aborted) setSelectedZone(hit);
        if (!controller.signal.aborted) setPendingZoneId(null);
      } else {
        setSelectedZone((prev) =>
          prev
            ? data.zones_geojson.features.find((f) => f.properties.zone_id === prev.zone_id)?.properties ?? prev
            : null,
        );
      }
    };

    const isCityScale = (activeCatchment?.area_km2 ?? 0) > 500;
    const zoneViewport = isCityScale
      ? {
          bbox: viewportBbox ?? undefined,
          limit: activeCatchment?.viewport?.max_zones_per_viewport ?? 500,
        }
      : undefined;
    const hexViewport = isCityScale
      ? {
          bbox: viewportBbox ?? undefined,
          limit: activeCatchment?.viewport?.max_hexes_per_viewport ?? 2500,
        }
      : undefined;

    const req =
      displayMode === "h3"
        ? Promise.all([
            simulateH3Grid(SLUG, params, controller.signal, hexViewport),
            simulateOrganicZones(SLUG, params, controller.signal, zoneViewport),
          ]).then(([h3, zonesData]) => {
            setHexes(h3.hexes);
            applyZones(zonesData);
          })
        : simulateOrganicZones(SLUG, params, controller.signal, zoneViewport).then(applyZones);

    req
      .catch((err: Error) => {
        if (err.name !== "AbortError" && !controller.signal.aborted) setError(err.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });

    return () => controller.abort();
  }, [SLUG, displayMode, requestRain, requestProjectionYears, requestNbsPct, requestDrainClogPct, requestParkDetention, requestTargetZoneId, pendingZoneId, workspaceId, viewportBbox, activeCatchment?.area_km2, activeCatchment?.viewport?.max_zones_per_viewport, activeCatchment?.viewport?.max_hexes_per_viewport]);

  useEffect(() => {
    setViewportBbox(null);
  }, [SLUG]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set("rain", String(rainfallMmHr));
    params.set("yr", String(projectionYears));
    params.set("nbs", String(nbsPct));
    if (drainClogPct > 0) params.set("clog", String(drainClogPct));
    else params.delete("clog");
    if (parkDetention) params.set("park", "1");
    else params.delete("park");
    const urlZoneId = selectedZoneId ?? pendingZoneId;
    if (urlZoneId) params.set("zone", urlZoneId);
    else params.delete("zone");
    if (basemap !== "dark") params.set("style", basemap);
    else params.delete("style");
    if (!urlZoneId && flyTarget) {
      params.set("lat", String(flyTarget.lat));
      params.set("lng", String(flyTarget.lng));
      params.set("zoom", String(flyTarget.zoom));
      params.set("label", flyTarget.label);
      lastUrlNavKeyRef.current = `fly:${flyTarget.lat},${flyTarget.lng},${flyTarget.label}`;
    } else {
      params.delete("lat");
      params.delete("lng");
      params.delete("zoom");
      params.delete("label");
      lastUrlNavKeyRef.current = urlZoneId ? `zone:${urlZoneId}` : "";
    }
    const next = `${window.location.pathname}?${params.toString()}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", next);
    }
  }, [rainfallMmHr, projectionYears, nbsPct, drainClogPct, parkDetention, selectedZoneId, pendingZoneId, flyTarget, basemap]);

  const handleCopyShareLink = () => {
    const qs = new URLSearchParams();
    qs.set("rain", String(rainfallMmHr));
    qs.set("yr", String(projectionYears));
    qs.set("nbs", String(nbsPct));
    if (drainClogPct > 0) qs.set("clog", String(drainClogPct));
    if (parkDetention) qs.set("park", "1");
    if (selectedZoneId) qs.set("zone", selectedZoneId);
    else if (flyTarget) {
      qs.set("lat", String(flyTarget.lat));
      qs.set("lng", String(flyTarget.lng));
      qs.set("zoom", String(flyTarget.zoom));
      qs.set("label", flyTarget.label);
    }
    if (basemap !== "dark") qs.set("style", basemap);
    const relativeUrl = `/map?${qs.toString()}`;
    const fullUrl = `${window.location.origin}${relativeUrl}`;
    try {
      window.history.replaceState(null, "", relativeUrl);
    } catch {
      // Ignore history restrictions in sandboxed/embedded frames.
    }
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(fullUrl).catch(() => {});
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2400);
  };

  const supportingLayers = [
    {
      key: "flow-paths",
      label: "Downhill Flow Paths",
      active: showFlow,
      onClick: () => setShowFlow((v) => !v),
      swatch: FLOW_SWATCH.node,
      count: flowPaths.length,
      failed: layerErrors.includes("flow paths"),
      available: true,
    },
    {
      key: "drains",
      label: "Trunk Drains (OSM)",
      active: showDrains,
      onClick: () => setShowDrains((v) => !v),
      swatch: (
        <span aria-hidden="true" className="inline-block h-1.5 w-5 shrink-0 rounded-sm bg-[#38BDF8] shadow-[0_0_6px_rgba(56,189,248,0.65)]" />
      ),
      count: drains?.features.length,
      failed: layerErrors.includes("drains"),
      available: true,
    },
    {
      key: "micro-drains",
      label: "Street Inlet Candidates",
      active: showMicroDrains,
      onClick: () => setShowMicroDrains((v) => !v),
      swatch: (
        <span aria-hidden="true" className="inline-flex w-5 shrink-0 items-center gap-0.5">
          <span className="h-1.5 w-1.5 rounded-full bg-[#34D399]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#F59E0B]" />
          <span className="h-1.5 w-1.5 rounded-full bg-[#F43F5E]" />
        </span>
      ),
      count: microDrains?.features.length,
      failed: layerErrors.includes("micro-drains"),
      available: true,
    },
    {
      key: "parks",
      label: "Mapped Public Parks",
      active: showParks,
      onClick: () => setShowParks((v) => !v),
      swatch: (
        <span aria-hidden="true" className="inline-block h-2.5 w-4 shrink-0 rounded-sm border border-[#34D399]/70 bg-emerald-500/25" />
      ),
      count: parks?.features.length,
      failed: layerErrors.includes("parks"),
      available: true,
    },
    {
      key: "incidents",
      label: "Historical Incident Records",
      active: showIncidents,
      onClick: () => setShowIncidents((v) => !v),
      swatch: INCIDENT_PIN_SWATCH.node,
      count: incidents?.features.length,
      failed: layerErrors.includes("incidents"),
      available: Boolean(workspaceId),
    },
    {
      key: "underpasses",
      label: "Road Underpass Dips",
      active: showUnderpasses,
      onClick: () => setShowUnderpasses((v) => !v),
      swatch: (
        <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full border-2 border-[#FB7185] bg-[#FB7185]/25" />
      ),
      count: underpasses?.features.length,
      failed: layerErrors.includes("underpasses"),
      available: true,
    },
    {
      key: "sar-mask",
      label: "Observed SAR Water Gain (Jul 2023)",
      active: showSarMask && sarMaskAvailable,
      onClick: () => setShowSarMask((v) => !v),
      swatch: SAR_SWATCH.node,
      count: sarMaskAvailable ? 1 : undefined,
      failed: false,
      available: sarMaskAvailable,
    },
  ];

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-[#04070D] lg:overflow-hidden">
      <div className="grid shrink-0 grid-cols-1 gap-3 p-3 lg:min-h-0 lg:flex-1 lg:overflow-hidden lg:grid-cols-12">
        <div className="relative h-[460px] overflow-hidden rounded-2xl border border-white/[0.09] bg-[#06090F] shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_50px_rgba(0,0,0,0.65)] lg:col-span-8 lg:h-auto lg:min-h-[380px]">
          <CatchmentMap
            boundary={boundary}
            defaultCenter={activeCatchment?.center_wgs84}
            defaultZoom={Math.max(13.4, activeCatchment?.default_zoom ?? 13.4)}
            defaultBbox={activeCatchment?.bbox_wgs84}
            zones={zones}
            hexes={hexes}
            drains={drains}
            parks={parks}
            underpasses={underpasses}
            incidents={incidents}
            microDrains={microDrains}
            flowPaths={flowPaths}
            metric={metric}
            displayMode={displayMode}
            h3DataLoading={loading}
            h3DataError={error}
            basemap={basemap}
            is3D={is3D}
            showFlow={showFlow}
            stormMinute={stormMinute}
            rainfallMmHr={rainfallMmHr}
            contourOpacity={contourOpacity}
            showDrains={showDrains}
            showParks={showParks}
            showIncidents={showIncidents}
            showUnderpasses={showUnderpasses}
            sarMask={sarMask}
            showSarMask={showSarMask}
            showMicroDrains={showMicroDrains}
            selectedZone={selectedZone}
            rightPanelOpen={false}
            flyTarget={flyTarget}
            inspectPoint={inspectTarget ? { lng: inspectTarget.lng, lat: inspectTarget.lat } : null}
            onViewportChange={(bbox) => { if ((activeCatchment?.area_km2 ?? 0) > 500) setViewportBbox(bbox); }}
            onInspectLocation={(lng, lat) => setInspectTarget({ lat, lng })}
            onSelectZone={(z) => {
              setFlyTarget(null);
              setSelectedMicroDrain(null);
              setSelectedZone(z);
            }}
            onSelectMicroDrain={(d) => {
              setSelectedZone(null);
              setSelectedMicroDrain(d);
            }}
          />

          {/* Top-Left Floating Map Telemetry HUD */}
          <div className="pointer-events-none absolute left-3 top-14 z-20 flex flex-col items-start gap-2 sm:left-3.5 sm:top-3.5">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2">
              <div className="rounded-xl border border-white/[0.09] bg-[#060B13]/88 px-3 py-1.5 font-mono text-[10px] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_12px_32px_rgba(0,0,0,0.6)] backdrop-blur-2xl">
                {selectedZone ? (
                  <span className="text-white">
                    <strong className="text-sky-400">{selectedZone.zone_id}</strong> · {selectedZone.centroid_lat.toFixed(4)}°N, {selectedZone.centroid_lng.toFixed(4)}°E
                  </span>
                ) : flyTarget ? (
                  <span className="text-white">
                    <strong className="text-amber-400">{flyTarget.label}</strong> · {flyTarget.lat.toFixed(4)}°N, {flyTarget.lng.toFixed(4)}°E
                  </span>
                ) : (
                  <span className="text-slate-300">
                    <strong className="text-white">
                      {summary
                        ? `${summary.total_hexes.toLocaleString()} ZONES`
                        : `${(activeCatchment?.hex_count ?? 41154).toLocaleString()} H3 CELLS`}
                    </strong>{" "}
                    · {loading ? "SYNCING" : `WSI ${summary ? `${Math.round(summary.mean_wsi * 100)}%` : "—"}`}
                  </span>
                )}
              </div>

              {(selectedZoneId || flyTarget) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedZone(null);
                    setZoneOnlyFix(false);
                    setFlyTarget(null);
                    setPendingZoneId(null);
                  }}
                  className="inline-flex items-center gap-1 rounded-xl border border-white/[0.1] bg-[#06090F]/85 px-2.5 py-1.5 font-mono text-[10px] text-slate-200 backdrop-blur-xl transition hover:border-sky-400/50 hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" /> Reset Basin
                </button>
              )}
            </div>

            <div className="hidden sm:block">
              <KpiStrip
                summary={summary}
                loading={loading}
                rainfallMmHr={rainfallMmHr}
                catchmentSlug={SLUG}
              />
            </div>
          </div>

          {/* Top-Right Floating Map Toolbar (Streamlined) + 1-Click Map Versions */}
          <div className="pointer-events-none absolute right-3.5 top-3.5 z-30 flex flex-col items-end gap-2">
            <div className="pointer-events-auto relative z-40 flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#060B13]/90 p-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_16px_40px_rgba(0,0,0,0.65)] backdrop-blur-2xl">
              <div className="relative hidden w-44 2xl:block">
                <div className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-xs focus-within:border-sky-400/70">
                  <Search className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  <input
                    ref={searchRef}
                    type="text"
                    aria-label="Jump to zone or landmark"
                    value={query}
                    onFocus={() => { setJumpOpen(true); setLayersOpen(false); }}
                    onChange={(e) => { setQuery(e.target.value); setJumpOpen(true); }}
                    placeholder="Jump corridor…"
                    className="w-full bg-transparent text-[11px] text-white placeholder-slate-400 outline-none"
                  />
                </div>

                {jumpOpen && (
                  <div className="fixed right-4 top-28 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-2xl border border-white/[0.12] bg-[#070B12]/96 p-3 shadow-2xl backdrop-blur-2xl lg:right-[34%]">
                    <div className="mb-1 flex items-center justify-between px-2 py-0.5 font-mono text-[9px] uppercase text-slate-400">
                      <span>Priority Zones</span>
                      <button type="button" onClick={() => setJumpOpen(false)} className="text-sky-300 hover:text-white">Close</button>
                    </div>
                    {filteredZones.map((z) => (
                      <button
                        key={z.zone_id}
                        type="button"
                        onClick={() => {
                          setDisplayMode("contours");
                          setFlyTarget(null);
                          setSelectedZone(z);
                          setJumpOpen(false);
                          setQuery("");
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs hover:bg-white/[0.06]"
                      >
                        <div className="min-w-0 pr-2">
                          <span className="font-mono font-semibold text-white">{z.zone_id}</span>
                          <p className="truncate text-[10px] text-slate-400">{z.diagnosis_headline}</p>
                        </div>
                        <span className="font-mono text-[10px] text-sky-400">{z.risk_tier}</span>
                      </button>
                    ))}
                    {filteredLandmarks.length > 0 && (
                      <>
                        <div className="my-1.5 h-px bg-white/[0.08]" />
                        <p className="mb-1 px-2 font-mono text-[9px] uppercase text-slate-400">Corridor Landmarks</p>
                        {filteredLandmarks.map((lm) => (
                          <button
                            key={lm.label}
                            type="button"
                            onClick={() => {
                              setSelectedZone(null);
                              setZoneOnlyFix(false);
                              setFlyTarget(lm);
                              setJumpOpen(false);
                              setQuery("");
                            }}
                            className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-white/[0.06]"
                          >
                            <MapPin className="h-3 w-3 shrink-0 text-sky-400" />
                            <div className="min-w-0">
                              <p className="truncate font-medium text-white">{lm.label}</p>
                              <p className="truncate text-[10px] text-slate-400">{lm.subtitle}</p>
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}
              </div>

              <div role="group" aria-label="3D surface mode" className="inline-flex items-center gap-0.5 rounded-lg border border-white/[0.1] bg-white/[0.04] p-0.5 font-mono text-[10px]">
                <button
                  type="button"
                  onClick={() => { setIs3D(true); setDisplayMode("contours"); }}
                  aria-pressed={is3D && displayMode === "contours"}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-semibold transition ${
                    is3D && displayMode === "contours"
                      ? "border border-sky-400/50 bg-sky-500/25 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.22)]"
                      : "border border-transparent text-slate-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <Box className="h-3 w-3 text-sky-300" /> 3D Zones
                </button>
                <button
                  type="button"
                  onClick={() => { setIs3D(true); setDisplayMode("h3"); setSelectedZone(null); }}
                  aria-pressed={is3D && displayMode === "h3"}
                  className={`rounded-md px-2 py-1 font-semibold transition ${
                    is3D && displayMode === "h3"
                      ? "border border-cyan-400/50 bg-cyan-500/25 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.22)]"
                      : "border border-transparent text-slate-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  3D H3
                </button>
                <button
                  type="button"
                  onClick={() => setIs3D(false)}
                  aria-pressed={!is3D}
                  className={`rounded-md px-2 py-1 font-semibold transition ${
                    !is3D
                      ? "border border-amber-400/45 bg-amber-500/20 text-amber-100"
                      : "border border-transparent text-slate-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  2D
                </button>
              </div>

              <button
                type="button"
                onClick={() => { setLayersOpen((v) => !v); setJumpOpen(false); }}
                aria-expanded={layersOpen}
                aria-controls="catchment-layers-panel"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                  layersOpen
                    ? "border-indigo-400/60 bg-indigo-500/25 text-indigo-100 shadow-[0_0_12px_rgba(129,140,248,0.22)]"
                    : "border-indigo-400/30 bg-indigo-500/12 text-indigo-200 hover:border-indigo-400/55 hover:bg-indigo-500/20"
                }`}
              >
                <Layers className="h-3 w-3" /> Layers
              </button>

              <button
                type="button"
                onClick={handleCopyShareLink}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono text-[10px] font-semibold transition ${
                  copiedLink
                    ? "border-emerald-400/60 bg-emerald-500/25 text-emerald-100"
                    : "border-white/[0.12] bg-white/[0.06] text-slate-100 hover:border-sky-400/50 hover:bg-sky-500/15"
                }`}
              >
                {copiedLink ? <Check className="h-3 w-3 text-emerald-300" /> : <Share2 className="h-3 w-3 text-sky-300" />}
                <span className="hidden sm:inline">{copiedLink ? "Copied" : "Share"}</span>
              </button>

              {layersOpen && (
                <div id="catchment-layers-panel" role="region" aria-label="Map layers and coverage" className="absolute right-0 top-11 z-50 max-h-[min(75vh,36rem)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-2xl border border-white/[0.12] bg-[#070B12]/96 p-4 text-xs shadow-2xl backdrop-blur-2xl">
                  <div className="mb-3 flex items-center justify-between border-b border-white/[0.08] pb-2">
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-200">
                      Map Style &amp; Layers
                    </span>
                    <button type="button" onClick={() => setLayersOpen(false)} className="rounded px-2 py-0.5 font-mono text-[10px] text-sky-300 hover:bg-sky-500/15 hover:text-white">
                      Done
                    </button>
                  </div>
                  <div className="mb-3 space-y-2.5">
                    <div>
                      <p className="mb-1 font-mono text-[9px] uppercase text-slate-400">Map Version</p>
                      <div className="grid grid-cols-2 gap-1.5">
                        {MAP_VERSIONS.map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setBasemap(m.id)}
                            aria-pressed={basemap === m.id}
                            className={`flex items-center gap-1.5 rounded-lg border px-2 py-1.5 font-mono text-[10px] font-medium transition ${
                              basemap === m.id
                                ? m.swatch
                                : "border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-white/20 hover:text-white"
                            }`}
                          >
                            <span className={`h-2 w-2 rounded-full ${m.dot}`} />
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <p className="mb-1 font-mono text-[9px] uppercase text-slate-400">Metric</p>
                        <SegmentedControl
                          value={metric}
                          onChange={setMetric}
                          size="xs"
                          layoutId="layers-metric-pill"
                          ariaLabel="Map metric"
                          className="grid w-full grid-cols-2"
                          options={[
                            { value: "ips_score", label: "Priority" },
                            { value: "wsi_score", label: "Risk" },
                          ]}
                        />
                      </div>
                      <div>
                        <p className="mb-1 font-mono text-[9px] uppercase text-slate-400">Geometry</p>
                        <SegmentedControl
                          value={displayMode}
                          onChange={(d) => {
                            setDisplayMode(d);
                            if (d === "h3") setSelectedZone(null);
                          }}
                          size="xs"
                          layoutId="layers-surface-pill"
                          ariaLabel="Surface geometry"
                          className="grid w-full grid-cols-2"
                          options={[
                            { value: "contours", label: "Zones" },
                            { value: "h3", label: "H3 Grid" },
                          ]}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="mb-3">
                    <div className="flex items-center justify-between text-[10px]">
                      <span className="text-slate-400">Inundation Opacity</span>
                      <span className="font-mono text-sky-300">{Math.round(contourOpacity * 100)}%</span>
                    </div>
                    <Slider
                      value={contourOpacity}
                      onValueChange={setContourOpacity}
                      min={0.25}
                      max={1.0}
                      step={0.05}
                      ariaLabel="Inundation layer opacity"
                      className="mt-1.5"
                    />
                  </div>
                  <div className="space-y-1 border-t border-white/[0.08] pt-2.5">
                    <div className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1">
                      <span className="flex min-w-0 items-center gap-2 text-[10px] text-slate-300">
                        {ZONE_RAMP_SWATCH.node}
                        <span className="truncate">Severity (Low → Critical)</span>
                      </span>
                      <span className="shrink-0 font-mono text-[9px] text-slate-400">ramp</span>
                    </div>
                    <div className="mb-1 flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-2 py-1">
                      <span className="flex min-w-0 items-center gap-2 text-[10px] text-slate-300">
                      {DRAIN_DEFICIT_SWATCH.node}
                      <span className="truncate">Drain-deficit (&gt;150 m gap)</span>
                    </span>
                    <span className="shrink-0 font-mono text-[9px] text-slate-400">driver</span>
                  </div>
                  {supportingLayers.map((item) => {
                    const statusText =
                      item.count !== undefined
                        ? `${item.count.toLocaleString()} feature${item.count === 1 ? "" : "s"}`
                        : item.failed
                        ? "load failed"
                        : item.available
                        ? "loading…"
                        : item.key === "sar-mask"
                        ? "mask unavailable"
                        : "sign in required";
                    const titleHint = item.failed
                      ? "Layer data failed to load"
                      : !item.available && item.key === "sar-mask"
                      ? "Observed SAR water-extent mask is not published for this catchment"
                      : !item.available
                      ? "Sign in to load workspace incident reports"
                      : undefined;
                    return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={item.onClick}
                      aria-pressed={item.active}
                      disabled={!item.available || item.count === undefined}
                      title={titleHint}
                      className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-[11px] hover:bg-white/[0.05] disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2 text-slate-200">
                          <span className={`flex w-5 shrink-0 items-center justify-center transition ${item.active ? "opacity-100" : "opacity-45"}`}>
                            {item.swatch}
                          </span>
                          {item.label}
                        </span>
                        <span className={`ml-7 font-mono text-[9px] ${item.failed ? "text-rose-300" : "text-slate-400"}`}>
                          {statusText}
                        </span>
                      </span>
                      <span className={`font-mono text-[10px] ${item.active ? "text-sky-400" : "text-slate-400"}`}>
                        {item.available && item.count !== undefined ? item.active ? "ON" : "OFF" : "—"}
                      </span>
                    </button>
                    );
                    })}
                  </div>
                  <div className="mt-3 border-t border-white/[0.08] pt-2.5">
                    <button
                      type="button"
                      onClick={() => { setLayersOpen(false); setMethodologyOpen(true); }}
                      aria-label="Methodology and validation"
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-400/35 bg-sky-500/12 px-3 py-1.5 font-mono text-[10px] font-semibold text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/20"
                    >
                      <BookOpen className="h-3 w-3" /> Methodology &amp; Validation
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 1-Click Map Version Selector */}
            <div role="group" aria-label="Map visual version" className="pointer-events-auto relative z-20 hidden items-center gap-1 rounded-xl border border-white/[0.1] bg-[#06090F]/90 p-1 font-mono text-[10px] shadow-xl backdrop-blur-xl sm:inline-flex">
              <span className="px-1.5 text-[9px] uppercase tracking-wider text-slate-400">Map</span>
              {MAP_VERSIONS.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setBasemap(m.id)}
                  aria-pressed={basemap === m.id}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
                    basemap === m.id
                      ? m.swatch
                      : "border-transparent text-slate-300 hover:bg-white/[0.05] hover:text-white"
                  }`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${m.dot}`} />
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="pointer-events-none absolute bottom-10 left-3.5 z-20 hidden rounded-xl border border-white/[0.08] bg-[#06090F]/85 px-3 py-2 font-mono text-[9px] text-slate-300 backdrop-blur-xl sm:block">
            <div className="flex items-center gap-2.5">
              <span className="text-slate-400">DEPTH</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#2dd4bf]" />6–16</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#0ea5e9]" />16–28</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#f59e0b]" />28–40</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#f43f5e]" />&gt;40cm</span>
            </div>
          </div>

          {selectedMicroDrain && (
            <MicroDrainEvidenceCard drain={selectedMicroDrain} onClose={() => setSelectedMicroDrain(null)} />
          )}
        </div>

        <div className="overflow-visible lg:col-span-4 lg:min-h-0 lg:overflow-hidden">
          <HydroTelemetryPane
            catchmentSlug={SLUG}
            defaultRainfall={activeCatchment?.default_rainfall_mm_hr ?? 60}
            activeZone={activeZone}
            isExplicitSelection={Boolean(selectedZone)}
            topZones={topZones}
            summary={summary}
            loading={loading}
            rainfallMmHr={rainfallMmHr}
            stormMinute={stormMinute}
            projectionYears={projectionYears}
            onProjectionChange={setProjectionYears}
            nbsPct={nbsPct}
            onNbsPctChange={setNbsPct}
            drainClogPct={drainClogPct}
            onDrainClogPctChange={setDrainClogPct}
            parkDetention={parkDetention}
            onToggleParkDetention={() => setParkDetention((v) => !v)}
            zoneOnlyFix={zoneOnlyFix}
            onToggleZoneOnlyFix={() => setZoneOnlyFix((v) => !v)}
            antecedentMm={forecast?.antecedent_72h_mm ?? null}
            workspaceId={workspaceId}
            onApplySavedScenario={(s) => {
              setRainfallMmHr(s.rainfall_mm_hr);
              setProjectionYears(s.projection_years);
              setNbsPct(s.nbs_impervious_reduction_pct);
              setParkDetention(s.park_detention_enabled);
            }}
            onResetScenario={() => {
              setRainfallMmHr(activeCatchment?.default_rainfall_mm_hr ?? 60);
              setProjectionYears(0);
              setNbsPct(0);
              setDrainClogPct(0);
              setParkDetention(false);
              setZoneOnlyFix(false);
              setStormMinute(0);
            }}
            onSelectZone={(z) => {
              setDisplayMode("contours");
              setFlyTarget(null);
              setSelectedMicroDrain(null);
              setSelectedZone(z);
            }}
            onOpenStreetView={() => {
              if (!selectedZone && activeZone) setSelectedZone(activeZone);
              setStreetViewOpen(true);
            }}
            onOpen3DSandbox={() => {
              if (!selectedZone && activeZone) setSelectedZone(activeZone);
              setSandboxOpen(true);
            }}
            onOpenZoneBrief={() => {
              if (!selectedZone && activeZone) setSelectedZone(activeZone);
              setBriefOpen(true);
            }}
          />
        </div>
      </div>

      <BottomControlDeck
        stormMinute={stormMinute}
        onMinuteChange={(m) => { setIsPlaying(false); setStormMinute(m); }}
        isPlaying={isPlaying}
        onTogglePlay={() => {
          if (isPlaying) setIsPlaying(false);
          else {
            if (stormMinute >= 60) setStormMinute(0);
            setIsPlaying(true);
          }
        }}
        showFlow={showFlow}
        onToggleFlow={() => setShowFlow((v) => !v)}
        rainfallMmHr={rainfallMmHr}
        rainfallPresets={activeCatchment?.rainfall_presets_mm_hr}
        rainMin={activeCatchment?.hydrology?.rainfall_min_mm_hr}
        rainMax={activeCatchment?.hydrology?.rainfall_max_mm_hr}
        rainStep={activeCatchment?.hydrology?.rainfall_step_mm_hr}
        onRainfallChange={setRainfallMmHr}
        forecast={forecast}
      />

      {streetViewOpen && activeZone && (
        <StreetViewModal zone={activeZone} initialRainfallMmHr={rainfallMmHr} onClose={() => setStreetViewOpen(false)} />
      )}
      {sandboxOpen && activeZone && (
        <FlowSandbox3DModal catchmentSlug={SLUG} zone={activeZone} initialRainfallMmHr={rainfallMmHr} onClose={() => setSandboxOpen(false)} />
      )}
      {briefOpen && activeZone && (
        <ZoneBriefModal
          catchmentSlug={SLUG}
          zone={activeZone}
          rainfallMmHr={rainfallMmHr}
          projectionYears={projectionYears}
          nbsPct={nbsPct}
          parkDetention={parkDetention}
          onClose={() => setBriefOpen(false)}
        />
      )}
      {methodologyOpen && (
        <MethodologyModal methodology={methodology} validation={validation} onClose={() => setMethodologyOpen(false)} />
      )}

      {inspectTarget && (
        <LocationInspectorDrawer
          catchmentSlug={SLUG}
          target={inspectTarget}
          rainfallMmHr={rainfallMmHr}
          projectionYears={projectionYears}
          nbsPct={nbsPct}
          parkDetention={parkDetention}
          onClose={() => setInspectTarget(null)}
          onSarAvailability={handleSarAvailability}
          onOpen3DFluidSim={(zoneId) => {
            const hit = zones?.features.find((f) => f.properties.zone_id === zoneId)?.properties;
            if (hit) setSelectedZone(hit);
            setInspectTarget(null);
            setSandboxOpen(true);
          }}
          onOpenStreet3D={(zoneId) => {
            const hit = zones?.features.find((f) => f.properties.zone_id === zoneId)?.properties;
            if (hit) setSelectedZone(hit);
            setInspectTarget(null);
            setStreetViewOpen(true);
          }}
          onOpenBrief={(zoneId) => {
            const hit = zones?.features.find((f) => f.properties.zone_id === zoneId)?.properties;
            if (hit) setSelectedZone(hit);
            setInspectTarget(null);
            setBriefOpen(true);
          }}
        />
      )}

      {copiedLink && (
        <div role="status" className="fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-sky-400/50 bg-[#070B12]/95 px-4 py-2 font-mono text-xs text-white shadow-2xl backdrop-blur-xl">
          Scenario URL copied to clipboard
        </div>
      )}
      {error && (
        <div role="alert" className="fixed left-6 top-[116px] z-40 max-w-sm rounded-xl border border-rose-500/40 bg-[#251318]/95 px-4 py-2 text-xs text-rose-200 shadow-2xl backdrop-blur-xl">
          {error}
        </div>
      )}
      {layerErrors.length > 0 && (
        <div role="status" className="fixed bottom-16 right-4 z-40 max-w-md rounded-xl border border-amber-500/40 bg-[#211b12]/95 px-4 py-2 text-xs text-amber-200 shadow-2xl backdrop-blur-xl">
          Some supporting data did not load: {layerErrors.join(", ")}.
        </div>
      )}
    </div>
  );
}
