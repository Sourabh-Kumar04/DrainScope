"use client";

import { useCatchment } from "@/lib/catchment-context";

import { useEffect, useRef, useState } from "react";
import { Bookmark, CalendarClock, ChevronDown, ChevronUp, CloudLightning, CloudRain, Info, RotateCcw, Trash2, Trees } from "lucide-react";
import { motion } from "motion/react";
import type { ProjectionYear } from "@/lib/types";
import { getApiAuthHeaders } from "@/lib/api-auth";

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
}

interface CatchmentForecastData {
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
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");

interface SimulatorDockProps {
  rainfallMmHr: number;
  onRainfallChange: (mm: number) => void;
  projectionYears: ProjectionYear;
  onProjectionChange: (yr: ProjectionYear) => void;
  nbsPct: number;
  onNbsPctChange: (v: number) => void;
  parkDetention: boolean;
  onToggleParkDetention: () => void;
  zoneOnlyFix: boolean;
  selectedZoneId: string | null;
  workspaceId?: string;
  onApplySavedScenario?: (s: SavedScenarioItem) => void;
  onReset: () => void;
  onOpenMethodology: () => void;
  loading: boolean;
  rainfallPresets?: number[];
  rainMin?: number;
  rainMax?: number;
  rainStep?: number;
  maxNbsPct?: number;
}

const SCENARIOS: { yr: ProjectionYear; label: string; note: string }[] = [
  { yr: 0, label: "Baseline", note: "Current conditions" },
  { yr: 2, label: "+2 Yr", note: "Near-term infill & heavier rain" },
  { yr: 5, label: "+5 Yr", note: "Medium-term growth & drain wear" },
  { yr: 10, label: "+10 Yr", note: "High-stress growth & extreme storms" },
];

const RAIN_PRESETS = [
  { label: "Light", mm: 25 },
  { label: "Heavy", mm: 60 },
  { label: "Extreme", mm: 100 },
  { label: "Burst", mm: 140 },
];

const PILL_SPRING = { type: "spring" as const, stiffness: 420, damping: 34 };

export default function SimulatorDock({
  rainfallMmHr,
  onRainfallChange,
  projectionYears,
  onProjectionChange,
  nbsPct,
  onNbsPctChange,
  parkDetention,
  onToggleParkDetention,
  zoneOnlyFix,
  selectedZoneId,
  workspaceId = "default",
  onApplySavedScenario,
  onReset,
  onOpenMethodology,
  loading,
  rainfallPresets,
  rainMin,
  rainMax,
  rainStep,
  maxNbsPct = 40,
}: SimulatorDockProps) {
  const { slug } = useCatchment();
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;
  const [collapsed, setCollapsed] = useState(true);
  const [savedList, setSavedList] = useState<SavedScenarioItem[]>([]);
  const [scenarioName, setScenarioName] = useState("");
  const [savingScenario, setSavingScenario] = useState(false);
  const [forecast, setForecast] = useState<CatchmentForecastData | null>(null);
  const [forecastError, setForecastError] = useState<string | null>(null);
  const [forecastLoading, setForecastLoading] = useState(true);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let inFlight = false;
    if (!slug) return;
    const loadForecast = async () => {
      if (inFlight || controller.signal.aborted) return;
      inFlight = true;
      try {
        const response = await fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/forecast`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Forecast request failed (${response.status})`);
        const data = await response.json() as CatchmentForecastData;
        if (!controller.signal.aborted) {
          setForecast(data);
          setForecastError(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          setForecastError(error instanceof Error ? error.message : "Forecast request failed.");
        }
      } finally {
        inFlight = false;
        if (!controller.signal.aborted) setForecastLoading(false);
      }
    };
    void loadForecast();
    const refreshTimer = window.setInterval(() => { void loadForecast(); }, 15 * 60 * 1000);
    return () => {
      window.clearInterval(refreshTimer);
      controller.abort();
    };
  }, [slug]);

  useEffect(() => {
    const controller = new AbortController();
    setSavedList([]);
    setStorageError(null);
    setSavingScenario(false);
    if (workspaceId && slug) void (async () => {
      try {
        const response = await fetch(
          `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios?catchment_slug=${encodeURIComponent(slug)}`,
          { signal: controller.signal, headers: await getApiAuthHeaders() }
        );
        if (!response.ok) throw new Error(`Scenario list request failed (${response.status})`);
        const rows: SavedScenarioItem[] = await response.json();
        if (Array.isArray(rows) && !controller.signal.aborted) setSavedList(rows);
      } catch (err) {
        if (!controller.signal.aborted) setStorageError(err instanceof Error ? err.message : "Scenario list request failed");
      }
    })();
    return () => controller.abort();
  }, [workspaceId, slug]);

  const handleSaveScenario = async () => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) {
      setStorageError("Sign in to a workspace before saving scenarios.");
      return;
    }
    const trimmed = scenarioName.trim() || `${activeScenario.label} · ${rainfallMmHr}mm · -${nbsPct}% Green`;
    setSavingScenario(true);
    setStorageError(null);
    try {
      const res = await fetch(
        `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
          body: JSON.stringify({
            catchment_slug: slug,
            name: trimmed,
            rainfall_mm_hr: rainfallMmHr,
            projection_years: projectionYears,
            nbs_impervious_reduction_pct: nbsPct,
            park_detention_enabled: parkDetention,
            target_zone_id: zoneOnlyFix ? selectedZoneId : null,
          }),
        }
      );
      if (!res.ok) throw new Error(`Scenario save failed (${res.status})`);
      const created: SavedScenarioItem = await res.json();
      if (activeWorkspaceRef.current === requestWorkspace) {
        setSavedList((prev) => [created, ...prev].slice(0, 50));
        setScenarioName("");
      }
    } catch (err) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        setStorageError(err instanceof Error ? err.message : "Scenario save failed");
      }
    } finally {
      if (activeWorkspaceRef.current === requestWorkspace) setSavingScenario(false);
    }
  };

  const handleDeleteScenario = async (id: string) => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) return;
    const removed = savedList.find((item) => item.id === id);
    setSavedList((prev) => prev.filter((item) => item.id !== id));
    setStorageError(null);
    try {
      const response = await fetch(
        `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios/${encodeURIComponent(id)}`,
        { method: "DELETE", headers: await getApiAuthHeaders() }
      );
      if (!response.ok) throw new Error(`Scenario delete failed (${response.status})`);
    } catch (err) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        if (removed) setSavedList((prev) => [removed, ...prev].slice(0, 50));
        setStorageError(err instanceof Error ? err.message : "Scenario delete failed");
      }
    }
  };
  const isModified = rainfallMmHr !== 60 || projectionYears !== 0 || nbsPct !== 0 || parkDetention;
  const activeScenario = SCENARIOS.find((t) => t.yr === projectionYears) ?? SCENARIOS[0];
  const presetLabel = (mm: number) => RAIN_PRESETS.find((p) => p.mm === mm)?.label ?? `${mm}mm`;
  const presets = rainfallPresets && rainfallPresets.length > 0
    ? rainfallPresets.map((mm) => ({ label: presetLabel(mm), mm }))
    : RAIN_PRESETS;

  return (
    <div className="absolute bottom-4 left-4 z-20 max-h-[52vh] w-[296px] overflow-y-auto rounded-xl border border-white/[0.09] bg-[#0B111B]/86 p-3.5 shadow-2xl backdrop-blur-xl max-md:fixed max-md:inset-x-3 max-md:bottom-3 max-md:w-auto xl:w-[320px]">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#E5E7EB]">
            Storm Simulator
          </h2>
          {collapsed ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-[10px] tabular-nums text-[#38BDF8]">
              <span>{activeScenario.label} · {rainfallMmHr} mm/hr · -{nbsPct}%</span>
              {forecast && (
                <button
                  type="button"
                  onClick={() => onRainfallChange(forecast.recommended_sim_rain_mm_hr)}
                  title={`Apply live Open-Meteo 72h recommendation (${forecast.moisture_regime})`}
                  className="rounded border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-1.5 py-0.5 text-[9px] text-[#7DD3FC] transition hover:border-[#38BDF8] hover:text-white"
                >
                  Live {forecast.recommended_sim_rain_mm_hr}mm
                </button>
              )}
            </div>
          ) : zoneOnlyFix && selectedZoneId ? (
            <p className="mt-0.5 font-mono text-[10px] text-[#A3E635]">
              Local relief on {selectedZoneId}
            </p>
          ) : (
            <p className="mt-0.5 text-[10px] text-[#94A3B8]">
              Test rain & green relief live
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          {loading && <span className="font-mono text-[10px] text-[#22C5E5] animate-pulse">Sync…</span>}
          {isModified && (
            <button
              onClick={onReset}
              title="Reset to Baseline · 60 mm/hr"
              className="rounded p-1 text-[#94A3B8] transition hover:bg-[#111925] hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={() => setCollapsed((v) => !v)}
            title={collapsed ? "Expand Simulator" : "Collapse Simulator"}
            className="rounded p-1 text-[#94A3B8] transition hover:bg-[#111925] hover:text-white"
          >
            {collapsed ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <div className="mt-3 space-y-3.5 border-t border-[#263445] pt-3">
          {/* 1. Stress Scenarios */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[#CBD5E1]">
              <span className="flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5 text-[#22C5E5]" />
                Growth Horizon
              </span>
              <button
                onClick={onOpenMethodology}
                className="text-[10px] text-[#94A3B8] hover:text-[#22C5E5]"
                title="View scenario assumptions"
              >
                <Info className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="relative grid grid-cols-4 gap-1 rounded bg-[#0B1018] p-1">
              {SCENARIOS.map((s) => {
                const active = projectionYears === s.yr;
                return (
                  <button
                    key={s.yr}
                    onClick={() => onProjectionChange(s.yr)}
                    className={`relative rounded py-1 text-[11px] font-medium transition ${active ? "text-[#22C5E5]" : "text-[#94A3B8] hover:text-[#E5E7EB]"}`}
                  >
                    {active && (
                      <motion.span
                        layoutId="simulator-horizon-pill"
                        transition={PILL_SPRING}
                        className="absolute inset-0 rounded bg-[#151D29] ring-1 ring-[#263445]"
                      />
                    )}
                    <span className="relative z-10">{s.label}</span>
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[10px] text-[#94A3B8]">{activeScenario.note}</p>
          </div>

          {/* 2. Rainfall Intensity */}
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#CBD5E1]">
                <CloudRain className="h-3.5 w-3.5 text-[#22C5E5]" />
                Rainfall
              </span>
              <span className="font-mono font-semibold tabular-nums text-white">{rainfallMmHr} mm/hr</span>
            </div>
            <input
              type="range"
              min={rainMin ?? 10}
              max={rainMax ?? 150}
              step={rainStep ?? 5}
              value={rainfallMmHr}
              onChange={(e) => onRainfallChange(Number(e.target.value))}
              className="w-full cursor-pointer"
            />
            <div className={`mt-1.5 grid gap-1 ${forecast ? "grid-cols-5" : "grid-cols-4"}`}>
              {presets.map((p) => {
                const active = rainfallMmHr === p.mm;
                return (
                  <button
                    key={p.mm}
                    onClick={() => onRainfallChange(p.mm)}
                    className={`relative rounded border py-1 text-[10px] font-medium transition ${active ? "border-[#38BDF8]/60 text-[#38BDF8]" : "border-[#263445] bg-[#0B1018] text-[#94A3B8] hover:text-[#E5E7EB]"}`}
                  >
                    {active && (
                      <motion.span
                        layoutId="simulator-rain-pill"
                        transition={PILL_SPRING}
                        className="absolute inset-0 rounded bg-[#38BDF8]/15"
                      />
                    )}
                    <span className="relative z-10">{p.label}</span>
                  </button>
                );
              })}
              {forecast && (
                <button
                  type="button"
                  onClick={() => onRainfallChange(forecast.recommended_sim_rain_mm_hr)}
                  title={`Open-Meteo live 72h outlook (${forecast.recommended_sim_rain_mm_hr} mm/hr)`}
                  className={`rounded border py-1 font-mono text-[10px] font-semibold transition ${
                    rainfallMmHr === forecast.recommended_sim_rain_mm_hr
                      ? "border-emerald-400/60 bg-emerald-500/15 text-emerald-300"
                      : "border-[#38BDF8]/35 bg-[#0B1018] text-[#7DD3FC] hover:border-[#38BDF8]"
                  }`}
                >
                  Live
                </button>
              )}
            </div>
          </div>

          {/* 2b. Live 72-Hr Catchment Rainfall Outlook */}
          {forecast && (
            <div className="rounded-md border border-[#263445] bg-[#0B1018] p-2.5 text-[10px]">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-semibold text-[#E5E7EB]">
                  <CloudLightning className="h-3.5 w-3.5 text-[#22C5E5]" />
                  72-Hr Rain Outlook
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                    forecast.moisture_regime === "Saturated"
                      ? "bg-rose-500/15 text-rose-300"
                      : forecast.moisture_regime === "Moderate"
                      ? "bg-amber-500/15 text-amber-300"
                      : "bg-emerald-500/15 text-emerald-300"
                  }`}
                >
                  {forecast.moisture_regime} · Antecedent 72h: {forecast.antecedent_72h_mm} mm
                </span>
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[#94A3B8]">
                <span className="font-mono tabular-nums">
                  Peak: <strong className="text-white">{forecast.peak_1h_mm_hr} mm/hr</strong> · Next 72h forecast:{" "}
                  {forecast.forecast_72h_total_mm} mm
                </span>
                <button
                  type="button"
                  onClick={() => onRainfallChange(forecast.recommended_sim_rain_mm_hr)}
                  className="shrink-0 rounded border border-[#22C5E5]/50 bg-[#22C5E5]/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#22C5E5] transition hover:bg-[#22C5E5]/25"
                >
                  Apply {forecast.recommended_sim_rain_mm_hr} mm/hr
                </button>
              </div>
            </div>
          )}
          {forecastLoading && <p role="status" className="text-[10px] text-slate-400">Loading rainfall outlook…</p>}
          {forecastError && <p role="alert" className="text-[10px] text-rose-300">Rainfall outlook unavailable: {forecastError}</p>}

          {/* 3. Nature-Based Solutions */}
          <div className="border-t border-[#263445] pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#CBD5E1]">
                <Trees className="h-3.5 w-3.5 text-emerald-400" />
                Permeable Surfaces
              </span>
              <span className="font-mono font-semibold tabular-nums text-emerald-400">-{nbsPct}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={maxNbsPct}
              step={Math.max(1, Math.round(maxNbsPct / 8))}
              value={Math.min(nbsPct, maxNbsPct)}
              onChange={(e) => onNbsPctChange(Number(e.target.value))}
              className="w-full cursor-pointer"
            />

            <button
              onClick={onToggleParkDetention}
              className={`mt-2.5 flex w-full items-center justify-between rounded-md border px-2.5 py-2 text-[11px] font-medium transition ${
                parkDetention
                  ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-300"
                  : "border-[#263445] bg-[#0B1018] text-[#94A3B8] hover:text-[#E5E7EB]"
              }`}
            >
              <span>Park Detention Relief</span>
              <span className="font-mono text-[10px]">{parkDetention ? "ENABLED" : "OFF"}</span>
            </button>
          </div>

          {/* 4. Multi-Tenant Saved Scenarios */}
          <div className="border-t border-[#263445] pt-3">
            <div className="mb-1.5 flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5 font-medium text-[#CBD5E1]">
                <Bookmark className="h-3.5 w-3.5 text-[#22C5E5]" />
                Saved Scenarios
              </span>
              <span className="font-mono text-[10px] text-[#64748B]">{workspaceId}</span>
            </div>
            {storageError && <p role="alert" className="mb-2 text-[10px] text-rose-300">{storageError}</p>}
            <div className="flex gap-1.5">
              <input
                type="text"
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                placeholder="Name scenario..."
                className="min-w-0 flex-1 rounded border border-[#263445] bg-[#0B1018] px-2 py-1 text-[11px] text-[#E5E7EB] placeholder-[#64748B] outline-none focus:border-[#22C5E5]"
              />
              <button
                type="button"
                onClick={() => void handleSaveScenario()}
                disabled={savingScenario}
                className="rounded border border-[#22C5E5]/50 bg-[#22C5E5]/15 px-2.5 py-1 text-[11px] font-semibold text-[#22C5E5] transition hover:bg-[#22C5E5]/25 disabled:opacity-50"
              >
                {savingScenario ? "…" : "Save"}
              </button>
            </div>
            {savedList.length > 0 && (
              <div className="mt-2 max-h-24 space-y-1 overflow-y-auto">
                {savedList.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between gap-1 rounded border border-[#263445] bg-[#0B1018] px-2 py-1 text-[10px]"
                  >
                    <button
                      type="button"
                      onClick={() => onApplySavedScenario?.(s)}
                      className="min-w-0 flex-1 truncate text-left font-medium text-[#E5E7EB] hover:text-[#22C5E5]"
                      title={`${s.rainfall_mm_hr} mm/hr · +${s.projection_years} Yr · -${s.nbs_impervious_reduction_pct}% Green`}
                    >
                      {s.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteScenario(s.id)}
                      aria-label={`Delete ${s.name}`}
                      className="text-[#64748B] hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
