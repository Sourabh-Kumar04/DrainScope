"use client";
import dynamic from "next/dynamic";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  CloudRain,
  Eye,
  Info,
  Layers,
  MapPin,
  Search,
  Share2,
  Waves,
} from "lucide-react";
import {
  fetchFlowPaths,
  fetchDataSources,
  fetchMethodology,
  fetchOverlay,
  fetchValidation,
  simulateH3Grid,
  simulateOrganicZones,
} from "@/lib/api";
import type {
  BasemapMode,
  CatchmentSummary,
  DataSourceCitation,
  DisplayMode,
  FlowPathItem,
  GenericFeatureCollection,
  HexFeature,
  MethodologyReport,
  MetricMode,
  MicroDrainProperties,
  ProjectionYear,
  ValidationReport,
  ZoneFeatureCollection,
  ZoneProperties,
} from "@/lib/types";
import CatchmentMap from "./CatchmentMap";
import type { LandmarkTarget } from "./TopBar";
import HydroTelemetryPane from "./HydroTelemetryPane";
import BottomControlDeck, { type CatchmentForecastInfo } from "./BottomControlDeck";
import MethodologyModal from "./MethodologyModal";
import MicroDrainEvidenceCard from "./MicroDrainEvidenceCard";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useOidcSession } from "@/lib/oidc-context";

const StreetViewModal = dynamic(() => import("./StreetViewModal"), { ssr: false });
const FlowSandbox3DModal = dynamic(() => import("./FlowSandbox3DModal"), { ssr: false });
const ZoneBriefModal = dynamic(() => import("./ZoneBriefModal"), { ssr: false });

const SLUG = "barapullah";
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");

function artifactDate(value: string | null | undefined): string {
  if (!value) return "date not recorded";
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "date unavailable" : parsed.toISOString().slice(0, 10);
}

function sourceFilename(path: string | null | undefined): string | null {
  if (!path) return null;
  return path.split(/[\\/]/).at(-1) || null;
}

const BARAPULLAH_LANDMARKS: LandmarkTarget[] = [
  { label: "Moolchand Underpass", subtitle: "Ring Rd · Chronic dip", lng: 77.2342, lat: 28.5642, zoom: 15.6 },
  { label: "Chirag Delhi Crossing", subtitle: "Outer Ring Rd · Nallah", lng: 77.2286, lat: 28.5396, zoom: 15.4 },
  { label: "Lajpat Nagar Central", subtitle: "Dense concrete cover", lng: 77.2432, lat: 28.5677, zoom: 15.2 },
  { label: "Defence Colony", subtitle: "Barapullah trunk drain", lng: 77.2324, lat: 28.5733, zoom: 15.2 },
  { label: "Andrews Ganj", subtitle: "South Ex · Ring Rd", lng: 77.2266, lat: 28.5625, zoom: 15.3 },
];

function parseYear(raw: string | null): ProjectionYear {
  const n = Number(raw);
  if (n === 2 || n === 5 || n === 10) return n;
  return 0;
}

export default function CatchmentWorkspace() {
  const searchParams = useSearchParams();
  const initialRain = Math.min(150, Math.max(10, Number(searchParams.get("rain")) || 60));
  const initialYr = parseYear(searchParams.get("yr"));
  const initialNbs = Math.min(40, Math.max(0, Number(searchParams.get("nbs")) || 0));
  const initialPark = searchParams.get("park") === "1";
  const initialZoneParam = searchParams.get("zone");
  const { workspaceId } = useOidcSession();

  const [metric, setMetric] = useState<MetricMode>("ips_score");
  const [displayMode, setDisplayMode] = useState<DisplayMode>("contours");
  const [basemap, setBasemap] = useState<BasemapMode>("dark");
  const [is3D, setIs3D] = useState<boolean>(true);
  const [showFlow, setShowFlow] = useState<boolean>(false);
  const [stormMinute, setStormMinute] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [contourOpacity, setContourOpacity] = useState<number>(0.9);
  const [rainfallMmHr, setRainfallMmHr] = useState<number>(initialRain);
  const [projectionYears, setProjectionYears] = useState<ProjectionYear>(initialYr);
  const [nbsPct, setNbsPct] = useState<number>(initialNbs);
  const [parkDetention, setParkDetention] = useState<boolean>(initialPark);
  const [zoneOnlyFix, setZoneOnlyFix] = useState<boolean>(false);
  const [showDrains, setShowDrains] = useState<boolean>(true);
  const [showParks, setShowParks] = useState<boolean>(false);
  const [showIncidents, setShowIncidents] = useState<boolean>(false);
  const [showUnderpasses, setShowUnderpasses] = useState<boolean>(false);
  const [showMicroDrains, setShowMicroDrains] = useState<boolean>(false);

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
  const [dataSources, setDataSources] = useState<DataSourceCitation[] | null>(null);
  const [summary, setSummary] = useState<CatchmentSummary | null>(() =>
    initialRain === 60 && initialYr === 0 && initialNbs === 0 && !initialPark
      ? {
          catchment_slug: SLUG, workspace_id: workspaceId, total_hexes: 716,
          critical_count: 66, high_count: 164, moderate_count: 281, low_count: 205,
          mean_wsi: 0.62, mean_ips: 0.54, mean_wsi_delta: 0.0, storm_return_period: "5yr",
          rainfall_mm_hr: 60, projection_years: 0, nbs_impervious_reduction_pct: 0,
          park_detention_enabled: false,
        }
      : null,
  );
  const [forecast, setForecast] = useState<CatchmentForecastInfo | null>(null);
  const [selectedZone, setSelectedZone] = useState<ZoneProperties | null>(null);
  const [pendingZoneId, setPendingZoneId] = useState<string | null>(initialZoneParam);
  const [flyTarget, setFlyTarget] = useState<LandmarkTarget | null>(null);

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

  const selectedZoneId = selectedZone?.zone_id ?? null;
  const requestRain = useDebouncedValue(rainfallMmHr);
  const requestProjectionYears = useDebouncedValue(projectionYears);
  const requestNbsPct = useDebouncedValue(nbsPct);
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
          z.diagnosis_headline.toLowerCase().includes(q) ||
          z.nearest_drain_name.toLowerCase().includes(q) ||
          z.park_name.toLowerCase().includes(q),
      )
      .slice(0, 5);
  }, [topZones, query]);

  const filteredLandmarks = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return BARAPULLAH_LANDMARKS;
    return BARAPULLAH_LANDMARKS.filter(
      (l) => l.label.toLowerCase().includes(q) || l.subtitle.toLowerCase().includes(q),
    );
  }, [query]);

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
        if (sandboxOpen) setSandboxOpen(false);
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
  }, [sandboxOpen, methodologyOpen, streetViewOpen, briefOpen, selectedZoneId]);

  useEffect(() => {
    const controller = new AbortController();
    setLayerErrors([]);
    const reportFailure = (layer: string, err: Error) => {
      if (err.name !== "AbortError") setLayerErrors((prev) => prev.includes(layer) ? prev : [...prev, layer]);
    };
    fetchOverlay(SLUG, "drains", controller.signal).then(setDrains).catch((err: Error) => reportFailure("drains", err));
    fetchOverlay(SLUG, "parks", controller.signal).then(setParks).catch((err: Error) => reportFailure("parks", err));
    fetchOverlay(SLUG, "underpasses", controller.signal).then(setUnderpasses).catch((err: Error) => reportFailure("underpasses", err));
    fetchOverlay(SLUG, "micro-drains", controller.signal).then(setMicroDrains).catch((err: Error) => reportFailure("micro-drains", err));
    fetchFlowPaths(SLUG, controller.signal).then((r) => setFlowPaths(r.paths)).catch((err: Error) => reportFailure("flow paths", err));
    fetchValidation(SLUG, controller.signal).then(setValidation).catch((err: Error) => reportFailure("validation", err));
    fetchMethodology(SLUG, controller.signal).then(setMethodology).catch((err: Error) => reportFailure("methodology", err));
    fetchDataSources(SLUG, controller.signal).then(setDataSources).catch((err: Error) => reportFailure("data sources", err));
    let forecastInFlight = false;
    const loadForecast = async () => {
      if (forecastInFlight || controller.signal.aborted) return;
      forecastInFlight = true;
      try {
        const response = await fetch(`${API_BASE}/v1/catchments/${SLUG}/forecast`, { signal: controller.signal });
        if (!response.ok) throw new Error(`Forecast request failed (${response.status})`);
        const data = await response.json() as CatchmentForecastInfo;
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
  }, []);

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
  }, [workspaceId]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    const params = {
      rainfall_mm_hr: requestRain,
      projection_years: requestProjectionYears,
      nbs_impervious_reduction_pct: requestNbsPct,
      park_detention_enabled: requestParkDetention,
      target_zone_ids: requestTargetZoneId ? [requestTargetZoneId] : null,
    };

    const applyZones = (data: Awaited<ReturnType<typeof simulateOrganicZones>>) => {
      setZones(data.zones_geojson);
      setSummary(data.summary);
      setError(null);
      if (pendingZoneId) {
        const hit = data.zones_geojson.features.find((f) => f.properties.zone_id === pendingZoneId)?.properties;
        if (hit) setSelectedZone(hit);
        setPendingZoneId(null);
      } else {
        setSelectedZone((prev) =>
          prev
            ? data.zones_geojson.features.find((f) => f.properties.zone_id === prev.zone_id)?.properties ?? null
            : null,
        );
      }
    };

    const req =
      displayMode === "h3"
        ? Promise.all([
            simulateH3Grid(SLUG, params, controller.signal),
            simulateOrganicZones(SLUG, params, controller.signal),
          ]).then(([h3, zonesData]) => {
            setHexes(h3.hexes);
            applyZones(zonesData);
          })
        : simulateOrganicZones(SLUG, params, controller.signal).then(applyZones);

    req
      .catch((err: Error) => {
        if (err.name !== "AbortError" && !controller.signal.aborted) setError(err.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });

    return () => controller.abort();
  }, [displayMode, requestRain, requestProjectionYears, requestNbsPct, requestParkDetention, requestTargetZoneId, pendingZoneId, workspaceId]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set("rain", String(rainfallMmHr));
    params.set("yr", String(projectionYears));
    params.set("nbs", String(nbsPct));
    if (parkDetention) params.set("park", "1");
    else params.delete("park");
    const urlZoneId = selectedZoneId ?? pendingZoneId;
    if (urlZoneId) params.set("zone", urlZoneId);
    else params.delete("zone");
    const next = `${window.location.pathname}?${params.toString()}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", next);
    }
  }, [rainfallMmHr, projectionYears, nbsPct, parkDetention, selectedZoneId, pendingZoneId]);

  const handleCopyShareLink = () => {
    const qs = new URLSearchParams();
    qs.set("rain", String(rainfallMmHr));
    qs.set("yr", String(projectionYears));
    qs.set("nbs", String(nbsPct));
    if (parkDetention) qs.set("park", "1");
    if (selectedZoneId) qs.set("zone", selectedZoneId);
    const relativeUrl = `/map?${qs.toString()}`;
    const fullUrl = `${window.location.origin}${relativeUrl}`;
    try { window.history.replaceState(null, "", relativeUrl); } catch {}
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(fullUrl).catch(() => {});
    }
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2400);
  };

  const supportingLayers = [
    {
      key: "drains",
      label: "Trunk Drains (OSM)",
      active: showDrains,
      onClick: () => setShowDrains((v) => !v),
      dot: "bg-[#5BB4F8]",
      count: drains?.features.length,
      failed: layerErrors.includes("drains"),
      available: true,
    },
    {
      key: "micro-drains",
      label: "Street Inlet Candidates",
      active: showMicroDrains,
      onClick: () => setShowMicroDrains((v) => !v),
      dot: "bg-[#34D399]",
      count: microDrains?.features.length,
      failed: layerErrors.includes("micro-drains"),
      available: true,
    },
    {
      key: "parks",
      label: "Mapped Public Parks",
      active: showParks,
      onClick: () => setShowParks((v) => !v),
      dot: "bg-emerald-500",
      count: parks?.features.length,
      failed: layerErrors.includes("parks"),
      available: true,
    },
    {
      key: "incidents",
      label: "Historical Incident Records",
      active: showIncidents,
      onClick: () => setShowIncidents((v) => !v),
      dot: "bg-[#F59E0B]",
      count: incidents?.features.length,
      failed: layerErrors.includes("incidents"),
      available: Boolean(workspaceId),
    },
    {
      key: "underpasses",
      label: "Road Underpass Dips",
      active: showUnderpasses,
      onClick: () => setShowUnderpasses((v) => !v),
      dot: "bg-rose-400",
      count: underpasses?.features.length,
      failed: layerErrors.includes("underpasses"),
      available: true,
    },
  ];

  return (
    <div className="flex h-full w-full flex-col overflow-y-auto bg-[#0B1017] lg:overflow-hidden">
      <div className="relative z-30 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#223042] bg-[#0F1622] px-4 py-1.5">
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
          <span className="inline-flex items-center gap-1.5 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 text-slate-200">
            <MapPin className="h-3 w-3 text-[#34D399]" />
            BARAPULLAH PILOT EXTENT · 78 km² · {methodology?.boundary_source === "configured_polygon" ? "CONFIGURED POLYGON" : methodology ? "EXPLORATORY BBOX" : "BOUNDARY LOADING"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-[#5BB4F8]/35 bg-[#122031] px-2 py-1 text-[#7DD3FC]">
            <CloudRain className="h-3 w-3" />
            RAIN: {rainfallMmHr} MM/HR
          </span>
          <span className="hidden items-center gap-1.5 rounded border border-[#F59E0B]/35 bg-[#231B12] px-2 py-1 text-amber-300 xl:inline-flex">
            STAGE: {stormMinute <= 0 ? "1-HR PEAK" : `T+${Math.round(stormMinute)} MIN`}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded border border-[#E5484D]/40 bg-[#251318] px-2 py-1 text-rose-300">
            <AlertTriangle className="h-3 w-3" />
            {summary ? `${summary.critical_count} CRITICAL ZONES${loading ? " · SYNCING" : ""}` : "SYNCING…"}
          </span>
          {selectedZoneId && (
            <button
              type="button"
              onClick={() => {
                setSelectedZone(null);
                setZoneOnlyFix(false);
                setFlyTarget(null);
              }}
              className="inline-flex items-center gap-1 rounded border border-[#223042] bg-[#162030] px-2 py-1 text-slate-200 transition hover:border-[#5BB4F8] hover:text-white"
            >
              <ArrowLeft className="h-3 w-3" /> Reset Basin
            </button>
          )}
        </div>

        <div className="relative flex items-center gap-1.5">
          <div className="relative hidden w-56 md:block">
            <div className="flex items-center gap-1.5 rounded border border-[#223042] bg-[#0B1017] px-2.5 py-1 text-xs focus-within:border-[#5BB4F8]">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <input
                ref={searchRef}
                type="text"
                aria-label="Jump to zone or landmark"
                value={query}
                onFocus={() => { setJumpOpen(true); setLayersOpen(false); }}
                onChange={(e) => { setQuery(e.target.value); setJumpOpen(true); }}
                placeholder="Jump to zone or landmark…"
                className="w-full bg-transparent text-[11px] text-white placeholder-slate-500 outline-none"
              />
              <kbd className="rounded border border-[#223042] px-1 font-mono text-[9px] text-slate-500">/</kbd>
              <button type="button" onClick={() => setJumpOpen((v) => !v)} aria-label="Toggle jump list" className="text-slate-400 hover:text-white">
                <ChevronDown className="h-3 w-3" />
              </button>
            </div>

            {jumpOpen && (
              <div className="absolute left-0 top-9 z-50 w-72 max-w-[calc(100vw-2rem)] rounded-md border border-[#223042] bg-[#101722] p-2 shadow-2xl">
                <div className="mb-1 flex items-center justify-between px-2 py-0.5 font-mono text-[9px] uppercase text-slate-400">
                  <span>Priority Zones</span>
                  <button type="button" onClick={() => setJumpOpen(false)} className="hover:text-white">Close</button>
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
                    className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-[#172233]"
                  >
                    <div className="min-w-0 pr-2">
                      <span className="font-mono font-semibold text-white">{z.zone_id}</span>
                      <p className="truncate text-[10px] text-slate-400">{z.diagnosis_headline}</p>
                    </div>
                    <span className="font-mono text-[10px] text-[#5BB4F8]">{z.risk_tier}</span>
                  </button>
                ))}
                {filteredLandmarks.length > 0 && (
                  <>
                    <div className="my-1.5 h-px bg-[#223042]" />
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
                        className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs hover:bg-[#172233]"
                      >
                        <MapPin className="h-3 w-3 shrink-0 text-[#5BB4F8]" />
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

          <button
            type="button"
            onClick={() => setIs3D((v) => !v)}
            aria-pressed={is3D}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] font-semibold transition ${
              is3D ? "border-[#5BB4F8]/50 bg-[#17263A] text-[#5BB4F8]" : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
            }`}
          >
            <Box className="h-3 w-3" /> {is3D ? "3D" : "2D"}
          </button>

          <button
            type="button"
            onClick={() => { setLayersOpen((v) => !v); setJumpOpen(false); }}
            aria-expanded={layersOpen}
            aria-controls="catchment-layers-panel"
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[10px] font-medium transition ${
              layersOpen ? "border-[#5BB4F8] bg-[#17263A] text-[#5BB4F8]" : "border-[#223042] bg-[#0B1017] text-slate-200 hover:border-[#364C68]"
            }`}
          >
            <Layers className="h-3 w-3" /> Layers
          </button>

          <button
            type="button"
            onClick={() => {
              if (!selectedZone && topZones.length > 0) setSelectedZone(topZones[0]);
              setStreetViewOpen(true);
            }}
            className="hidden items-center gap-1 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 font-mono text-[10px] text-slate-200 transition hover:border-[#5BB4F8] hover:text-[#5BB4F8] sm:inline-flex"
          >
            <Eye className="h-3 w-3" /> Street
          </button>

          <button
            type="button"
            onClick={() => {
              if (!selectedZone && topZones.length > 0) setSelectedZone(topZones[0]);
              setSandboxOpen(true);
            }}
            className="hidden items-center gap-1 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 font-mono text-[10px] text-slate-200 transition hover:border-[#5BB4F8] hover:text-[#5BB4F8] sm:inline-flex"
          >
            <Waves className="h-3 w-3" /> 3D Flow
          </button>

          <button
            type="button"
            onClick={() => setMethodologyOpen(true)}
            title="Methodology & Validation"
            className="rounded border border-[#223042] bg-[#0B1017] p-1 text-slate-400 hover:text-white"
          >
            <Info className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={handleCopyShareLink}
            className="inline-flex items-center gap-1 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 font-mono text-[10px] text-slate-200 hover:border-[#5BB4F8]"
          >
            {copiedLink ? <Check className="h-3 w-3 text-[#34D399]" /> : <Share2 className="h-3 w-3" />}
            <span className="hidden sm:inline">{copiedLink ? "Copied" : "Share"}</span>
          </button>

          {layersOpen && (
            <div id="catchment-layers-panel" role="region" aria-label="Map layers and coverage" className="absolute right-0 top-9 z-50 max-h-[min(75vh,36rem)] w-72 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border border-[#223042] bg-[#101722] p-3.5 text-xs shadow-2xl">
              <div className="mb-2.5 flex items-center justify-between border-b border-[#223042] pb-2">
                <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                  Map Layers &amp; Surface
                </span>
                <button type="button" onClick={() => setLayersOpen(false)} className="text-[10px] text-slate-400 hover:text-white">
                  Done
                </button>
              </div>
              <div className="mb-3 grid grid-cols-2 gap-2">
                <div>
                  <p className="mb-1 font-mono text-[9px] uppercase text-slate-400">Metric</p>
                  <div role="group" aria-label="Map metric" className="grid grid-cols-2 gap-1 rounded bg-[#0B1017] p-0.5 text-[10px]">
                    <button type="button" aria-pressed={metric === "ips_score"} onClick={() => setMetric("ips_score")} className={`rounded py-1 ${metric === "ips_score" ? "bg-[#17263A] text-[#5BB4F8]" : "text-slate-400"}`}>Priority</button>
                    <button type="button" aria-pressed={metric === "wsi_score"} onClick={() => setMetric("wsi_score")} className={`rounded py-1 ${metric === "wsi_score" ? "bg-[#17263A] text-[#5BB4F8]" : "text-slate-400"}`}>Risk</button>
                  </div>
                </div>
                <div>
                  <p className="mb-1 font-mono text-[9px] uppercase text-slate-400">Basemap</p>
                  <div role="group" aria-label="Basemap" className="grid grid-cols-2 gap-1 rounded bg-[#0B1017] p-0.5 text-[10px]">
                    <button type="button" aria-pressed={basemap === "dark"} onClick={() => setBasemap("dark")} className={`rounded py-1 ${basemap === "dark" ? "bg-[#17263A] text-white" : "text-slate-400"}`}>Vector</button>
                    <button type="button" aria-pressed={basemap === "satellite"} onClick={() => setBasemap("satellite")} className={`rounded py-1 ${basemap === "satellite" ? "bg-[#17263A] text-white" : "text-slate-400"}`}>Satellite</button>
                  </div>
                </div>
              </div>
              <div className="mb-3">
                <div className="mb-1 flex justify-between text-[10px]">
                  <span className="text-slate-400">Surface Geometry</span>
                  <div role="group" aria-label="Surface geometry" className="flex gap-1 font-mono">
                    <button type="button" aria-pressed={displayMode === "contours"} onClick={() => setDisplayMode("contours")} className={`rounded px-1.5 py-0.5 ${displayMode === "contours" ? "bg-[#17263A] text-[#5BB4F8]" : "text-slate-400"}`}>Zones</button>
                    <button type="button" aria-pressed={displayMode === "h3"} onClick={() => { setDisplayMode("h3"); setSelectedZone(null); }} className={`rounded px-1.5 py-0.5 ${displayMode === "h3" ? "bg-[#17263A] text-[#5BB4F8]" : "text-slate-400"}`}>H3 Grid</button>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">Inundation Opacity</span>
                  <span className="font-mono text-white">{Math.round(contourOpacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0.25}
                  max={1.0}
                  step={0.05}
                  value={contourOpacity}
                  onChange={(e) => setContourOpacity(Number(e.target.value))}
                  className="mt-1 w-full cursor-pointer"
                />
              </div>
              <div className="space-y-1 border-t border-[#223042] pt-2">
                {supportingLayers.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={item.onClick}
                    aria-pressed={item.active}
                    disabled={!item.available || item.count === undefined}
                    title={item.failed ? "Layer data failed to load" : !item.available ? "Sign in to load workspace incident reports" : undefined}
                    className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] hover:bg-[#172233] disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-slate-200">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${item.active ? item.dot : "bg-slate-600"}`} />
                        {item.label}
                      </span>
                      <span className={`ml-4 font-mono text-[9px] ${item.failed ? "text-rose-300" : "text-slate-500"}`}>
                        {item.count !== undefined ? `${item.count} features` : item.failed ? "load failed" : item.available ? "loading…" : "sign in required"}
                      </span>
                    </span>
                    <span className={`font-mono text-[10px] ${item.active ? "text-[#5BB4F8]" : "text-slate-500"}`}>
                      {item.available && item.count !== undefined ? item.active ? "ON" : "OFF" : "—"}
                    </span>
                  </button>
                ))}
              </div>
              <section aria-label="Coverage and evidence" className="mt-3 border-t border-[#223042] pt-3">
                <h3 className="font-mono text-[9px] font-semibold uppercase tracking-wider text-slate-300">
                  Coverage &amp; Evidence
                </h3>
                <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                  {summary?.total_hexes ?? 716} modeled cells · {methodology ? `${methodology.dem_resolution_m} m terrain grid` : "terrain resolution loading"}
                </p>
                {validation && (
                  <p className="mt-1 rounded bg-amber-500/5 px-2 py-1.5 text-[10px] leading-relaxed text-amber-200/90">
                    {validation.incident_points_in_aoi} incident points · {validation.evaluation_scope === "spatial_holdout" ? "spatial holdout" : "exploratory in-sample"}
                    {validation.evaluation_boundary ? ` · ${validation.evaluation_boundary}` : ""}
                  </p>
                )}
                {dataSources ? (
                  <ul className="mt-2 space-y-2">
                    {dataSources.filter((source) => source.supports !== "Risk tier, scenario thresholds, and deterministic screening assumptions").map((source) => (
                      <li key={source.supports} className="rounded border border-[#223042] bg-[#0B1017] px-2 py-1.5">
                        <p className="text-[10px] font-medium text-slate-200">
                          {source.url?.startsWith("https://") || source.url?.startsWith("http://") ? (
                            <a href={source.url} target="_blank" rel="noreferrer" className="hover:text-[#7DD3FC]">{source.source_name}</a>
                          ) : source.source_name}
                        </p>
                        <p className="mt-0.5 text-[9px] leading-relaxed text-slate-400">{source.supports}</p>
                        <p className="mt-0.5 text-[9px] leading-relaxed text-slate-500">
                          {source.product_year ? `Product ${source.product_year} · ` : ""}
                          Retrieved {artifactDate(source.retrieved_at_utc)}
                          {source.source_timestamp_utc ? ` · source snapshot ${artifactDate(source.source_timestamp_utc)}` : ""}
                          {sourceFilename(source.source_file) ? ` · ${sourceFilename(source.source_file)}` : ""}
                          {source.source_sha256 ? ` · SHA-256 ${source.source_sha256.slice(0, 12)}…` : ""}
                        </p>
                        {source.note && <p className="mt-1 text-[9px] leading-relaxed text-slate-500">{source.note}</p>}
                      </li>
                    ))}
                  </ul>
                ) : layerErrors.includes("data sources") ? (
                  <p role="status" className="mt-2 text-[10px] text-amber-200">Source provenance could not be loaded.</p>
                ) : (
                  <p role="status" className="mt-2 text-[10px] text-slate-500">Loading source provenance…</p>
                )}
                <p className="mt-2 text-[9px] leading-relaxed text-slate-500">
                  Inlet detections are candidate locations and need field review. Source dates are shown only when recorded in the build manifest.
                </p>
              </section>
            </div>
          )}
        </div>
      </div>

      <div className="grid shrink-0 grid-cols-1 gap-2.5 p-2.5 lg:min-h-0 lg:flex-1 lg:overflow-hidden lg:grid-cols-12">
        <div className="relative h-[420px] overflow-hidden rounded-lg border border-[#223042] bg-[#090E15] lg:col-span-7 lg:h-auto lg:min-h-[360px]">
          <CatchmentMap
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
            showMicroDrains={showMicroDrains}
            selectedZone={selectedZone}
            rightPanelOpen={false}
            flyTarget={flyTarget}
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

          <div className="pointer-events-none absolute left-3 top-3 z-20 flex flex-wrap items-center gap-2">
            <div className="rounded border border-[#223042] bg-[#0B1017]/88 px-2.5 py-1.5 font-mono text-[10px] backdrop-blur-md">
              {selectedZone ? (
                <span className="text-white">
                  ACTIVE: <strong className="text-[#5BB4F8]">{selectedZone.zone_id}</strong> · {selectedZone.centroid_lat.toFixed(4)}°N, {selectedZone.centroid_lng.toFixed(4)}°E
                </span>
              ) : (
                <span className="text-slate-300">
                  BARAPULLAH SCREENING EXTENT · <strong className="text-white">{summary?.total_hexes ?? 716} CELLS</strong> · MEAN WSI {summary ? `${Math.round(summary.mean_wsi * 100)}%` : "62%"}
                </span>
              )}
            </div>
          </div>

          <div className="pointer-events-none absolute bottom-10 left-3 z-20 rounded border border-[#223042] bg-[#0B1017]/88 px-2.5 py-2 font-mono text-[9px] text-slate-300 backdrop-blur-md">
            <p className="mb-1 text-[8px] font-semibold uppercase tracking-wider text-slate-300">Estimated Ponding · Scenario Output</p>
            <p className="mb-1 text-[8px] text-slate-500">30 m screening estimate, not observed water depth</p>
            <div className="flex items-center gap-2.5">
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#0ea5e9]" />6–18cm</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#2563eb]" />18–30cm</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#f59e0b]" />30–42cm</span>
              <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#f43f5e]" />&gt;42cm</span>
            </div>
          </div>

          {selectedMicroDrain && (
            <MicroDrainEvidenceCard drain={selectedMicroDrain} onClose={() => setSelectedMicroDrain(null)} />
          )}
        </div>

        <div className="overflow-visible lg:col-span-5 lg:min-h-0 lg:overflow-hidden">
          <HydroTelemetryPane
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
              setRainfallMmHr(60);
              setProjectionYears(0);
              setNbsPct(0);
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
        onRainfallChange={setRainfallMmHr}
        forecast={forecast}
      />

      {streetViewOpen && activeZone && (
        <StreetViewModal zone={activeZone} initialRainfallMmHr={rainfallMmHr} onClose={() => setStreetViewOpen(false)} />
      )}
      {sandboxOpen && activeZone && (
        <FlowSandbox3DModal zone={activeZone} initialRainfallMmHr={rainfallMmHr} onClose={() => setSandboxOpen(false)} />
      )}
      {briefOpen && activeZone && (
        <ZoneBriefModal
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

      {copiedLink && (
        <div role="status" className="fixed bottom-16 left-1/2 z-50 -translate-x-1/2 rounded border border-[#5BB4F8] bg-[#101722] px-4 py-2 font-mono text-xs text-white shadow-2xl">
          Scenario URL copied to clipboard
        </div>
      )}
      {error && (
        <div className="fixed left-1/2 top-24 z-50 max-w-lg -translate-x-1/2 rounded border border-rose-500/40 bg-[#251318] px-4 py-2 text-xs text-rose-200 shadow-lg">
          {error}
        </div>
      )}
      {layerErrors.length > 0 && (
        <div role="status" className="fixed bottom-4 right-4 z-40 max-w-md rounded border border-amber-500/40 bg-[#211b12] px-4 py-2 text-xs text-amber-200 shadow-lg">
          Some supporting data did not load: {layerErrors.join(", ")}.
        </div>
      )}
    </div>
  );
}
