"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Box, Eye, FileText, RotateCcw, Trash2, Trees } from "lucide-react";
import type { CatchmentSummary, ProjectionYear, SavedScenarioItem, ZoneProperties } from "@/lib/types";
import {
  createWorkspaceScenario,
  deleteWorkspaceScenario,
  listWorkspaceScenarios,
} from "@/lib/api";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Slider } from "@/components/ui/Slider";

interface HydroTelemetryPaneProps {
  catchmentSlug: string;
  defaultRainfall?: number;
  activeZone: ZoneProperties | null;
  isExplicitSelection: boolean;
  topZones: ZoneProperties[];
  summary: CatchmentSummary | null;
  loading?: boolean;
  rainfallMmHr: number;
  stormMinute: number;
  projectionYears: ProjectionYear;
  onProjectionChange: (yr: ProjectionYear) => void;
  nbsPct: number;
  onNbsPctChange: (pct: number) => void;
  drainClogPct: number;
  onDrainClogPctChange: (pct: number) => void;
  parkDetention: boolean;
  onToggleParkDetention: () => void;
  zoneOnlyFix: boolean;
  onToggleZoneOnlyFix: () => void;
  antecedentMm: number | null;
  workspaceId: string;
  onApplySavedScenario: (s: SavedScenarioItem) => void;
  onResetScenario: () => void;
  onSelectZone: (z: ZoneProperties) => void;
  onOpenStreetView: () => void;
  onOpen3DSandbox: () => void;
  onOpenZoneBrief: () => void;
}

const TIER_CLASS: Record<ZoneProperties["risk_tier"], string> = {
  Critical: "text-[#F87171]",
  High: "text-[#F59E0B]",
  Moderate: "text-[#5BB4F8]",
  Low: "text-[#34D399]",
};

export default function HydroTelemetryPane({
  catchmentSlug,
  defaultRainfall = 60,
  activeZone,
  isExplicitSelection,
  topZones,
  summary,
  loading = false,
  rainfallMmHr,
  stormMinute,
  projectionYears,
  onProjectionChange,
  nbsPct,
  onNbsPctChange,
  drainClogPct,
  onDrainClogPctChange,
  parkDetention,
  onToggleParkDetention,
  zoneOnlyFix,
  onToggleZoneOnlyFix,
  antecedentMm,
  workspaceId,
  onApplySavedScenario,
  onResetScenario,
  onSelectZone,
  onOpenStreetView,
  onOpen3DSandbox,
  onOpenZoneBrief,
}: HydroTelemetryPaneProps) {
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;
  const [savedOpen, setSavedOpen] = useState(false);
  const [savedList, setSavedList] = useState<SavedScenarioItem[]>([]);
  const [scenarioName, setScenarioName] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setSavedList([]);
    setStorageError(null);
    setSaving(false);
    setDeletingId(null);
    if (workspaceId) void (async () => {
      try {
        const rows = await listWorkspaceScenarios(workspaceId, catchmentSlug, controller.signal);
        if (!controller.signal.aborted) setSavedList(rows);
      } catch (error) {
        if (!controller.signal.aborted) {
          setStorageError(error instanceof Error ? error.message : "Scenario list request failed.");
        }
      }
    })();
    return () => controller.abort();
  }, [workspaceId, catchmentSlug]);

  const handleSave = async () => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) {
      setStorageError("Sign in to a workspace before saving scenarios.");
      return;
    }
    const name = scenarioName.trim() || `+${projectionYears}Y · ${rainfallMmHr}mm · -${nbsPct}% NbS`;
    setSaving(true);
    setStorageError(null);
    try {
      const created = await createWorkspaceScenario(workspaceId, {
        catchment_slug: catchmentSlug,
        name,
        rainfall_mm_hr: rainfallMmHr,
        projection_years: projectionYears,
        nbs_impervious_reduction_pct: nbsPct,
        park_detention_enabled: parkDetention,
        target_zone_id: zoneOnlyFix && activeZone ? activeZone.zone_id : null,
      });
      if (activeWorkspaceRef.current === requestWorkspace) {
        setSavedList((prev) => [created, ...prev].slice(0, 50));
        setScenarioName("");
      }
    } catch (error) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        setStorageError(error instanceof Error ? error.message : "Scenario save failed.");
      }
    } finally {
      if (activeWorkspaceRef.current === requestWorkspace) setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) return;
    setDeletingId(id);
    setStorageError(null);
    try {
      await deleteWorkspaceScenario(workspaceId, id);
      if (activeWorkspaceRef.current === requestWorkspace) {
        setSavedList((prev) => prev.filter((item) => item.id !== id));
      }
    } catch (error) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        setStorageError(error instanceof Error ? error.message : "Scenario delete failed.");
      }
    } finally {
      if (activeWorkspaceRef.current === requestWorkspace) setDeletingId(null);
    }
  };

  const displayProgress = stormMinute <= 0 ? 1.0 : Math.max(0.08, Math.min(1.0, stormMinute / 60));
  const [hoverMin, setHoverMin] = useState<number | null>(null);
  const cursorMin = hoverMin ?? (stormMinute <= 0 ? 38 : Math.round(stormMinute));

  const hydro = useMemo(() => {
    const nbsDamp = Math.max(0.55, 1 - (nbsPct / 100) * 0.65 - (parkDetention ? 0.12 : 0));
    const peakRate = activeZone?.rational_method_valid && activeZone.peak_flow_lps !== null
      ? activeZone.peak_flow_lps
      : Math.round((activeZone?.runoff_volume_kl ?? 380) * 0.28);
    const totalVolKl = activeZone?.runoff_volume_kl ?? 380;

    const barCount = 16;
    const rawWeights = Array.from({ length: barCount }, (_, i) => {
      const t = (i + 0.5) / barCount;
      const dist = (t - 0.56) / 0.22;
      return Math.exp(-0.5 * dist * dist) + 0.12;
    });
    const maxW = Math.max(...rawWeights);
    const bars = rawWeights.map((w, i) => ({
      x: Number((34 + i * 24.5).toFixed(2)),
      h: Number(Math.max(4, (w / maxW) * 44 * Math.min(1.15, rainfallMmHr / 80 + 0.25)).toFixed(2)),
    }));

    const pts: Array<{ min: number; x: number; y: number; q: number }> = [];
    for (let m = 0; m <= 60; m += 2) {
      const norm = m / 60;
      const rise = Math.exp(-Math.pow((norm - 0.63) / 0.21, 2));
      const tail = norm > 0.63 ? Math.exp(-(norm - 0.63) * 2.2) * 0.32 : 0;
      const qFrac = Math.min(1, (rise + tail) * nbsDamp);
      const x = Number((34 + norm * 392).toFixed(2));
      const y = Number((132 - qFrac * 56).toFixed(2));
      pts.push({ min: m, x, y, q: Math.round(peakRate * qFrac) });
    }
    const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L426,132 L34,132 Z`;
    const cursorX = Number((34 + (cursorMin / 60) * 392).toFixed(2));
    const cursorPt = pts.reduce((best, p) => (Math.abs(p.min - cursorMin) < Math.abs(best.min - cursorMin) ? p : best), pts[0]);

    return { bars, linePath, areaPath, cursorX, cursorPt, peakRate, totalVolKl };
  }, [activeZone, rainfallMmHr, nbsPct, parkDetention, cursorMin]);

  const cleanSinkM =
    activeZone && Number.isFinite(activeZone.sink_max_m) && activeZone.sink_max_m > -50 && activeZone.sink_max_m < 500
      ? Number(activeZone.sink_max_m)
      : 0;
  const peakFlowValid = Boolean(
    activeZone?.rational_method_valid && activeZone.peak_flow_lps !== null,
  );
  const livePondCm = Math.round((activeZone?.est_ponding_cm ?? 0) * displayProgress);
  const waterFrac = Math.min(1, Math.max(0.08, livePondCm / 55));

  return (
    <aside className="flex h-auto flex-col gap-3 overflow-visible pr-0.5 lg:h-full lg:overflow-y-auto">
      <section className="shrink-0 rounded-2xl border border-white/[0.09] bg-[#070B12]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] pb-2">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300">
            Runoff &amp; Hyetograph
          </h2>
          <span className="font-mono text-[10px] text-sky-400">
            {activeZone ? `${activeZone.zone_id} · ${rainfallMmHr} mm/hr` : `${rainfallMmHr} mm/hr`}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-3 divide-x divide-[#1D2A3B] font-mono text-[11px]">
          <div className="pr-2">
            <p className="font-sans text-[10px] text-[#7D92AA]">Peak Flow</p>
            <p className="font-semibold tabular-nums text-white">
              {peakFlowValid ? `${hydro.peakRate} L/s` : activeZone ? "Scope >50 ha" : "—"}
            </p>
          </div>
          <div className="px-2.5">
            <p className="font-sans text-[10px] text-[#7D92AA]">1-Hr Runoff</p>
            <p className="font-semibold tabular-nums text-[#5BB4F8]">
              {activeZone ? `${hydro.totalVolKl.toLocaleString()} KL` : "—"}
            </p>
          </div>
          <div className="pl-2.5">
            <p className="font-sans text-[10px] text-[#7D92AA]">72h Moisture</p>
            <p className="font-semibold tabular-nums text-slate-200">
              {antecedentMm !== null ? `${antecedentMm} mm` : "—"}
            </p>
          </div>
        </div>

        <svg
          viewBox="0 0 440 150"
          className="mt-2 h-[132px] w-full cursor-crosshair"
          role="img"
          aria-label="Storm hyetograph and runoff hydrograph"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const x = ((e.clientX - rect.left) / rect.width) * 440;
            setHoverMin(Math.max(0, Math.min(60, Math.round(((x - 34) / 392) * 60))));
          }}
          onMouseLeave={() => setHoverMin(null)}
        >
          <defs>
            <linearGradient id="hydro-area" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#5BB4F8" stopOpacity="0.34" />
              <stop offset="100%" stopColor="#5BB4F8" stopOpacity="0.02" />
            </linearGradient>
          </defs>
          {[12, 34, 56, 84, 108, 132].map((y) => (
            <line key={y} x1="34" y1={y} x2="426" y2={y} stroke="#1B2736" strokeWidth="1" />
          ))}
          <line x1="34" y1="62" x2="426" y2="62" stroke="#28394E" strokeWidth="1" />
          <text x="4" y="20" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">RAIN</text>
          <text x="4" y="96" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">FLOW</text>
          <text x="34" y="146" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">00m</text>
          <text x="128" y="146" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">15m</text>
          <text x="225" y="146" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">30m</text>
          <text x="322" y="146" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">45m</text>
          <text x="408" y="146" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">60m</text>
          {hydro.bars.map((b, idx) => (
            <rect
              key={idx}
              x={b.x}
              y={10}
              width="14"
              height={Math.min(48, b.h)}
              rx="1.5"
              fill={b.x <= hydro.cursorX ? "#5BB4F8" : "#25405B"}
              fillOpacity={b.x <= hydro.cursorX ? 0.78 : 0.45}
            />
          ))}
          <path d={hydro.areaPath} fill="url(#hydro-area)" />
          <path d={hydro.linePath} fill="none" stroke="#5BB4F8" strokeWidth="2" />
          <line x1={hydro.cursorX} y1="10" x2={hydro.cursorX} y2="132" stroke="#93C5FD" strokeWidth="1" strokeDasharray="3 3" />
          <circle cx={hydro.cursorPt.x} cy={hydro.cursorPt.y} r="3.5" fill="#E6EDF5" stroke="#5BB4F8" strokeWidth="2" />
          <rect x="318" y="66" width="108" height="16" rx="4" fill="#060A12" fillOpacity="0.9" stroke="rgba(255,255,255,0.16)" strokeWidth="0.8" />
          <text
            x="372"
            y="77"
            textAnchor="middle"
            fill="#E6EDF5"
            fontSize="8.5"
            fontFamily="var(--font-mono)"
          >
            {peakFlowValid ? `T+${cursorMin}m · ${hydro.cursorPt.q} L/s` : `T+${cursorMin}m · —`}
          </text>
        </svg>
      </section>

      <section className="shrink-0 rounded-2xl border border-white/[0.09] bg-[#070B12]/90 p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-2">
          <div className="flex items-center gap-2">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300">
              Zone Profile
            </h2>
            {activeZone && (
              <span className={`font-mono text-[10px] font-semibold ${TIER_CLASS[activeZone.risk_tier]}`}>
                {activeZone.zone_id} · {activeZone.risk_tier.toUpperCase()}
              </span>
            )}
          </div>

          {activeZone && (
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={onOpenStreetView}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 font-semibold text-emerald-200 transition hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-white"
              >
                <Eye className="h-3 w-3" /> Street
              </button>
              <button
                type="button"
                onClick={onOpen3DSandbox}
                className="inline-flex items-center gap-1 rounded-lg border border-sky-400/55 bg-sky-500/22 px-2 py-1 font-semibold text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.22)] transition hover:border-sky-300 hover:bg-sky-500/32 hover:text-white"
              >
                <Box className="h-3 w-3" /> 3D Flow
              </button>
              <button
                type="button"
                onClick={onOpenZoneBrief}
                className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/45 bg-indigo-500/18 px-2 py-1 font-semibold text-indigo-200 transition hover:border-indigo-300 hover:bg-indigo-500/28 hover:text-white"
              >
                <FileText className="h-3 w-3" /> Brief
              </button>
            </div>
          )}
        </div>

        {activeZone ? (
          <>
            <svg viewBox="0 0 440 124" className="mt-2 h-[96px] w-full" role="img" aria-label="3D isometric terrain and water ponding cutaway">
              <defs>
                <linearGradient id="iso-top" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#1E293B" stopOpacity="0.92" />
                  <stop offset="100%" stopColor="#0F172A" stopOpacity="0.98" />
                </linearGradient>
                <linearGradient id="iso-left" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#0F172A" />
                  <stop offset="100%" stopColor="#050811" />
                </linearGradient>
                <linearGradient id="iso-right" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#172336" />
                  <stop offset="100%" stopColor="#070C15" />
                </linearGradient>
                <linearGradient id="water-top" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#7DD3FC" stopOpacity="0.72" />
                  <stop offset="100%" stopColor="#0EA5E9" stopOpacity="0.48" />
                </linearGradient>
                <linearGradient id="water-side" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.58" />
                  <stop offset="100%" stopColor="#0369A1" stopOpacity="0.28" />
                </linearGradient>
              </defs>
              {/* Isometric DEM Block Base */}
              <polygon points="48,54 220,16 392,54 220,92" fill="url(#iso-top)" stroke="#334155" strokeWidth="1" />
              <polygon points="48,54 220,92 220,118 48,80" fill="url(#iso-left)" stroke="#1E293B" strokeWidth="1" />
              <polygon points="220,92 392,54 392,80 220,118" fill="url(#iso-right)" stroke="#1E293B" strokeWidth="1" />
              {/* Recessed Basin Floor */}
              <polygon points="122,56 220,34 318,56 220,78" fill="#070D17" stroke="#38BDF8" strokeOpacity="0.28" strokeWidth="0.9" />
              {/* Dynamic 3D Extruded Water Volume */}
              {(() => {
                const lift = Math.max(4, Math.min(26, waterFrac * 26));
                const topCenterY = (56 - lift).toFixed(1);
                const topNorthY = (34 - lift).toFixed(1);
                const topSouthY = (78 - lift).toFixed(1);
                return (
                  <g>
                    <polygon points={`122,${topCenterY} 220,${topNorthY} 318,${topCenterY} 220,${topSouthY}`} fill="url(#water-top)" stroke="#7DD3FC" strokeWidth="1.2" />
                    <polygon points={`122,${topCenterY} 220,${topSouthY} 220,78 122,56`} fill="url(#water-side)" />
                    <polygon points={`220,${topSouthY} 318,${topCenterY} 318,56 220,78`} fill="#0284C7" fillOpacity="0.34" />
                  </g>
                );
              })()}
              <text x="54" y="106" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">DEM DIP −{cleanSinkM.toFixed(1)}m</text>
              <rect x="242" y="4" width="186" height="16" rx="4" fill="#06090F" fillOpacity="0.92" stroke="#38BDF8" strokeOpacity="0.35" strokeWidth="0.8" />
              <text x="335" y="14.5" textAnchor="middle" fill="#E0F2FE" fontSize="8.5" fontFamily="var(--font-mono)">
                Ponding ~{livePondCm} cm · {activeZone.impervious_pct}% paved
              </text>
            </svg>
            <div className="mt-2 grid grid-cols-4 divide-x divide-white/[0.07] border-t border-white/[0.07] pt-2.5 font-mono text-[10px]">
              <div className="pr-2">
                <p className="font-sans text-[9px] text-slate-400">Onset</p>
                <p className="font-semibold text-sky-400">
                  {activeZone.rain_to_flood_mm >= 150 ? ">150" : `≥${activeZone.rain_to_flood_mm}`} mm
                </p>
              </div>
              <div className="px-2">
                <p className="font-sans text-[9px] text-slate-400">Area</p>
                <p className="font-semibold text-white">{activeZone.area_ha} ha</p>
              </div>
              <div className="px-2">
                <p className="font-sans text-[9px] text-slate-400">Drain</p>
                <p className="truncate font-semibold text-slate-200">
                  {activeZone.nearest_drain_m >= 2000
                    ? `${(activeZone.nearest_drain_m / 1000).toFixed(1)} km (distant)`
                    : `${activeZone.nearest_drain_m} m`}
                </p>
              </div>
              <div className="pl-2">
                <p className="font-sans text-[9px] text-slate-400">Dip</p>
                <p className="truncate font-semibold text-emerald-400">{cleanSinkM.toFixed(1)} m</p>
              </div>
            </div>
          </>
        ) : (
          <p className="py-6 text-center font-mono text-xs text-slate-400">Loading terrain profile…</p>
        )}
      </section>

      <section className="flex min-h-[300px] flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-[#070B12]/90 backdrop-blur-xl lg:min-h-[210px] lg:flex-1">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-3.5 py-2.5">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300">
            Hotspot Queue
          </h2>
          <span className="font-mono text-[10px] text-slate-400">
            {summary ? `${summary.critical_count} Crit · ${summary.high_count} High` : "Ranking…"}
          </span>
        </div>

        <div className={`max-h-[300px] flex-1 overflow-y-auto transition-opacity lg:max-h-none ${loading ? "opacity-65" : "opacity-100"}`}>
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 border-b border-white/[0.07] bg-[#06090F] font-mono text-[9px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-3.5 py-2">Zone</th>
                <th className="px-2.5 py-2">Tier</th>
                <th className="px-2.5 py-2">Depth</th>
                <th className="px-3.5 py-2 text-right">Onset</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] font-mono">
              {topZones.slice(0, 12).map((z) => {
                const selected = activeZone?.zone_id === z.zone_id;
                return (
                  <tr
                    key={z.zone_id}
                    onClick={() => onSelectZone(z)}
                    className={`cursor-pointer transition ${
                      selected ? "bg-sky-500/15 text-white" : "text-slate-300 hover:bg-white/[0.03]"
                    }`}
                  >
                    <td className="px-3.5 py-2 font-semibold text-white">{z.zone_id}</td>
                    <td className={`px-2.5 py-2 font-semibold ${TIER_CLASS[z.risk_tier]}`}>{z.risk_tier}</td>
                    <td className="px-2.5 py-2 tabular-nums text-rose-300">~{z.est_ponding_cm} cm</td>
                    <td className="px-3.5 py-2 text-right tabular-nums text-sky-400">
                      {z.rain_to_flood_mm >= 150 ? ">150" : `≥${z.rain_to_flood_mm}`}mm
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 border-t border-white/[0.08] bg-[#070B12] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <span className="text-slate-400">HORIZON</span>
              <SegmentedControl
                value={projectionYears}
                onChange={onProjectionChange}
                size="xs"
                layoutId="telemetry-horizon-pill"
                ariaLabel="Climate projection horizon"
                options={([0, 2, 5, 10] as ProjectionYear[]).map((y) => ({
                  value: y,
                  label: y === 0 ? "Now" : `+${y}Y`,
                }))}
              />
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={onToggleParkDetention}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
                  parkDetention
                    ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200"
                    : "border-white/[0.12] bg-white/[0.04] text-slate-300 hover:border-emerald-400/40 hover:text-emerald-200"
                }`}
              >
                <Trees className="h-3 w-3" />
                Parks: {parkDetention ? "ON" : "OFF"}
              </button>

              {isExplicitSelection && activeZone && (
                <button
                  type="button"
                  onClick={onToggleZoneOnlyFix}
                  className={`rounded-lg border px-2 py-0.5 font-semibold transition ${
                    zoneOnlyFix
                      ? "border-amber-400/55 bg-amber-500/20 text-amber-200"
                      : "border-white/[0.12] bg-white/[0.04] text-slate-300 hover:border-amber-400/40 hover:text-amber-200"
                  }`}
                >
                  {zoneOnlyFix ? `${activeZone.zone_id} Only` : "Isolate Zone"}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSavedOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-semibold transition ${
                  savedOpen
                    ? "border-indigo-400/55 bg-indigo-500/20 text-indigo-200"
                    : "border-white/[0.12] bg-white/[0.04] text-slate-300 hover:border-indigo-400/40 hover:text-indigo-200"
                }`}
              >
                <Bookmark className="h-3 w-3" /> Saved
              </button>

              {(projectionYears !== 0 || nbsPct !== 0 || drainClogPct !== 0 || parkDetention || zoneOnlyFix || rainfallMmHr !== defaultRainfall) && (
                <button
                  type="button"
                  onClick={onResetScenario}
                  title={`Reset scenario to Baseline · ${defaultRainfall} mm/hr`}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2 py-0.5 font-semibold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <RotateCcw className="h-3 w-3" /> Reset
                </button>
              )}
            </div>
          </div>

          <div className="mt-2.5 flex items-center gap-3 text-[10px]">
            <span className="shrink-0 font-mono text-slate-400">NBS PERMEABLE</span>
            <Slider
              value={nbsPct}
              onValueChange={onNbsPctChange}
              min={0}
              max={40}
              step={5}
              tone="emerald"
              ariaLabel="Nature-based permeable pavement reduction percent"
              className="flex-1"
            />
            <span className="w-16 text-right font-mono font-semibold text-emerald-400">-{nbsPct}% paved</span>
          </div>

          <div className="mt-2 flex items-center gap-3 text-[10px]">
            <span className="shrink-0 font-mono text-slate-400">DRAIN CLOG</span>
            <Slider
              value={drainClogPct}
              onValueChange={onDrainClogPctChange}
              min={0}
              max={100}
              step={10}
              tone="amber"
              ariaLabel="Stormwater drain blockage percent"
              className="flex-1"
            />
            <span className="w-16 text-right font-mono font-semibold text-amber-300">{drainClogPct}% clogged</span>
          </div>

          {savedOpen && (
            <div className="mt-2 rounded-xl border border-white/[0.09] bg-[#060A12]/90 p-2.5">
              {storageError && <p role="alert" className="mb-1.5 text-[10px] text-rose-300">{storageError}</p>}
              <p className="mb-1.5 font-mono text-[10px] text-slate-400">
                Workspace-scoped storage (durable when PostgreSQL is configured; ephemeral on SQLite serverless restarts).
              </p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  aria-label="Scenario name"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="Save current scenario..."
                  className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#090F18] px-2.5 py-1 text-[11px] text-white placeholder:text-slate-400 outline-none focus:border-sky-400"
                />
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="rounded-lg border border-sky-400/50 bg-sky-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-sky-200 transition hover:bg-sky-500/25"
                >
                  {saving ? "…" : "Save"}
                </button>
              </div>
              {savedList.length > 0 && (
                <div className="mt-1.5 max-h-20 space-y-1 overflow-y-auto">
                  {savedList.map((s) => (
                    <div key={s.id} className="flex items-center justify-between gap-2 text-[10px]">
                      <button
                        type="button"
                        onClick={() => onApplySavedScenario(s)}
                        className="truncate text-left text-slate-300 hover:text-sky-300"
                      >
                        {s.name}
                      </button>
                      <button type="button" onClick={() => void handleDelete(s.id)} disabled={deletingId === s.id} aria-label={`Delete saved scenario ${s.name}`} className="text-slate-400 hover:text-rose-400 disabled:opacity-50">
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>
    </aside>
  );
}
