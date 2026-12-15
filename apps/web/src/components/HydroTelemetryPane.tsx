"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bookmark, Box, Eye, FileText, RotateCcw, Trash2, Trees } from "lucide-react";
import { motion } from "motion/react";
import type { CatchmentSummary, ProjectionYear, ZoneProperties } from "@/lib/types";
import type { SavedScenarioItem } from "./SimulatorDock";
import { getApiAuthHeaders } from "@/lib/api-auth";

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

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");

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
        const response = await fetch(
          `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios?catchment_slug=${encodeURIComponent(catchmentSlug)}`,
          { signal: controller.signal, headers: await getApiAuthHeaders() },
        );
        if (!response.ok) throw new Error(`Scenario list request failed (${response.status})`);
        const rows: unknown = await response.json();
        if (!Array.isArray(rows)) throw new Error("Scenario list response was invalid.");
        if (!controller.signal.aborted) setSavedList(rows as SavedScenarioItem[]);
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
      const res = await fetch(`${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
        body: JSON.stringify({
          catchment_slug: catchmentSlug,
          name,
          rainfall_mm_hr: rainfallMmHr,
          projection_years: projectionYears,
          nbs_impervious_reduction_pct: nbsPct,
          park_detention_enabled: parkDetention,
          target_zone_id: zoneOnlyFix && activeZone ? activeZone.zone_id : null,
        }),
      });
      if (!res.ok) throw new Error(`Scenario save failed (${res.status})`);
      const created: SavedScenarioItem = await res.json();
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
      const response = await fetch(
        `${API_BASE}/v1/workspaces/${encodeURIComponent(workspaceId)}/scenarios/${encodeURIComponent(id)}`,
        { method: "DELETE", headers: await getApiAuthHeaders() },
      );
      if (!response.ok) throw new Error(`Scenario delete failed (${response.status})`);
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
      x: 34 + i * 24.5,
      h: Math.max(4, (w / maxW) * 44 * Math.min(1.15, rainfallMmHr / 80 + 0.25)),
    }));

    const pts: Array<{ min: number; x: number; y: number; q: number }> = [];
    for (let m = 0; m <= 60; m += 2) {
      const norm = m / 60;
      const rise = Math.exp(-Math.pow((norm - 0.63) / 0.21, 2));
      const tail = norm > 0.63 ? Math.exp(-(norm - 0.63) * 2.2) * 0.32 : 0;
      const qFrac = Math.min(1, (rise + tail) * nbsDamp);
      const x = 34 + norm * 392;
      const y = 132 - qFrac * 56;
      pts.push({ min: m, x, y, q: Math.round(peakRate * qFrac) });
    }
    const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
    const areaPath = `${linePath} L426,132 L34,132 Z`;
    const cursorX = 34 + (cursorMin / 60) * 392;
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
  const waterY = 82 - waterFrac * 24;
  const dipDepthY = activeZone?.underpass_trap ? 86 : cleanSinkM > 0.2 ? 82 : 76;

  return (
    <aside className="flex h-auto flex-col gap-2.5 overflow-visible pr-0.5 lg:h-full lg:overflow-y-auto">
      <section className="shrink-0 rounded-lg border border-[#223042] bg-[#101722] p-3">
        <div className="flex items-center justify-between border-b border-[#1D2A3B] pb-2">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#CBD5E1]">
            Hydrological Discharge &amp; Precipitation
          </h2>
          <span className="font-mono text-[10px] text-[#5BB4F8]">
            {activeZone ? `${activeZone.zone_id} · ${rainfallMmHr} mm/hr` : `${rainfallMmHr} mm/hr`}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-3 divide-x divide-[#1D2A3B] font-mono text-[11px]">
          <div className="pr-2">
            <p className="font-sans text-[10px] text-[#7D92AA]">Peak Flow</p>
            <p className="font-semibold tabular-nums text-white">
              {peakFlowValid ? `${hydro.peakRate} L/s` : activeZone ? "Suppressed >50 ha" : "—"}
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
          <rect x="318" y="66" width="108" height="16" rx="3" fill="#0B1017" fillOpacity="0.88" stroke="#223042" strokeWidth="0.8" />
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

      <section className="shrink-0 rounded-lg border border-[#223042] bg-[#101722] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1D2A3B] pb-2">
          <div className="flex items-center gap-2">
            <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#CBD5E1]">
              Terrain Water-Surface Profile
            </h2>
            {activeZone && (
              <span className={`font-mono text-[10px] font-semibold ${TIER_CLASS[activeZone.risk_tier]}`}>
                {activeZone.zone_id} · {activeZone.risk_tier.toUpperCase()}
              </span>
            )}
          </div>

          {activeZone && (
            <div className="flex items-center gap-1 font-mono text-[10px]">
              <button
                type="button"
                onClick={onOpenStreetView}
                className="inline-flex items-center gap-1 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 text-slate-200 transition hover:border-[#5BB4F8] hover:text-[#5BB4F8]"
              >
                <Eye className="h-3 w-3" /> Street
              </button>
              <button
                type="button"
                onClick={onOpen3DSandbox}
                className="inline-flex items-center gap-1 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 text-slate-200 transition hover:border-[#5BB4F8] hover:text-[#5BB4F8]"
              >
                <Box className="h-3 w-3" /> 3D Flow
              </button>
              <button
                type="button"
                onClick={onOpenZoneBrief}
                className="inline-flex items-center gap-1 rounded border border-[#5BB4F8]/45 bg-[#5BB4F8]/10 px-2 py-1 text-[#7DD3FC] transition hover:bg-[#5BB4F8]/20"
              >
                <FileText className="h-3 w-3" /> Brief
              </button>
            </div>
          )}
        </div>

        {activeZone ? (
          <>
            <p className="mt-1.5 truncate text-[11px] text-[#9EB1C7]" title={activeZone.diagnosis_headline}>
              {activeZone.diagnosis_headline}
            </p>
            <svg viewBox="0 0 440 108" className="mt-1.5 h-[96px] w-full" role="img" aria-label="Zone elevation and ponding cross section">
              <defs>
                <linearGradient id="ground-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#3B3328" stopOpacity="0.65" />
                  <stop offset="100%" stopColor="#121822" stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id="water-fill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#5BB4F8" stopOpacity="0.52" />
                  <stop offset="100%" stopColor="#1D4ED8" stopOpacity="0.22" />
                </linearGradient>
              </defs>
              {[22, 46, 70, 94].map((y) => (
                <line key={y} x1="34" y1={y} x2="426" y2={y} stroke="#1B2736" strokeWidth="1" />
              ))}
              <text x="4" y="25" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">+3m</text>
              <text x="4" y="49" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">+1m</text>
              <text x="4" y="73" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">0m</text>
              <text x="4" y="96" fill="#647B94" fontSize="8" fontFamily="var(--font-mono)">DIP</text>
              <path d={`M112,${waterY.toFixed(1)} L332,${waterY.toFixed(1)} L318,${dipDepthY} L140,${dipDepthY} Z`} fill="url(#water-fill)" />
              <line x1="114" y1={waterY} x2="330" y2={waterY} stroke="#7DD3FC" strokeWidth="1.5" />
              <path d={`M34,30 C76,32 106,52 134,${dipDepthY} L306,${dipDepthY} C336,${dipDepthY - 8} 366,46 426,42 L426,102 L34,102 Z`} fill="url(#ground-fill)" />
              <path d={`M34,30 C76,32 106,52 134,${dipDepthY} L306,${dipDepthY} C336,${dipDepthY - 8} 366,46 426,42`} fill="none" stroke="#A89882" strokeWidth="1.6" />
              <line x1="138" y1="96" x2="356" y2="96" stroke="#5BB4F8" strokeWidth="1" strokeDasharray="3 3" />
              <rect x="136" y={Math.max(8, waterY - 20)} width="196" height="15" rx="3" fill="#0B1017" fillOpacity="0.9" stroke="#223042" strokeWidth="0.8" />
              <text x="234" y={Math.max(18.5, waterY - 9.5)} textAnchor="middle" fill="#E6EDF5" fontSize="8.5" fontFamily="var(--font-mono)">
                Ponding ~{livePondCm} cm · {activeZone.impervious_pct}% paved
              </text>
            </svg>
            <p className="mt-1 truncate font-mono text-[9px] text-[#7D92AA]">
              Outfall: {activeZone.nearest_drain_name} ({activeZone.nearest_drain_m} m) · DEM Dip {cleanSinkM.toFixed(2)} m
            </p>
            <div className="mt-2 grid grid-cols-4 divide-x divide-[#1D2A3B] border-t border-[#1D2A3B] pt-2 font-mono text-[10px]">
              <div className="pr-2">
                <p className="font-sans text-[9px] text-[#7D92AA]">WSI Onset</p>
                <p className="font-semibold text-[#5BB4F8]">
                  {activeZone.rain_to_flood_mm >= 150 ? ">150 mm/h" : `≥${activeZone.rain_to_flood_mm} mm/h`}
                </p>
              </div>
              <div className="px-2">
                <p className="font-sans text-[9px] text-[#7D92AA]">Area</p>
                <p className="font-semibold text-white">{activeZone.area_ha} ha</p>
              </div>
              <div className="px-2">
                <p className="font-sans text-[9px] text-[#7D92AA]">Drain</p>
                <p className="truncate font-semibold text-slate-200">{activeZone.nearest_drain_m} m</p>
              </div>
              <div className="pl-2">
                <p className="font-sans text-[9px] text-[#7D92AA]">Park Relief</p>
                <p className="truncate font-semibold text-[#34D399]">{activeZone.park_offset_pct > 0 && activeZone.park_offset_pct < 1 ? "<1%" : `~${activeZone.park_offset_pct}%`}</p>
              </div>
            </div>
          </>
        ) : (
          <p className="py-6 text-center font-mono text-xs text-slate-500">Loading catchment terrain profile…</p>
        )}
      </section>

      <section className="flex min-h-[320px] flex-col overflow-hidden rounded-lg border border-[#223042] bg-[#101722] lg:min-h-[210px] lg:flex-1">
        <div className="flex items-center justify-between border-b border-[#1D2A3B] px-3 py-2">
          <h2 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#CBD5E1]">
            Hotspot Register &amp; Infrastructure Dispatch
          </h2>
          <span className="font-mono text-[10px] text-[#7D92AA]">
            {summary ? `${summary.critical_count} Crit · ${summary.high_count} High${loading ? " · SYNCING" : ""}` : "Ranking…"}
          </span>
        </div>

        <div className="max-h-[320px] flex-1 overflow-y-auto lg:max-h-none">
          <table className="w-full text-left text-[11px]">
            <thead className="sticky top-0 border-b border-[#1D2A3B] bg-[#0D131D] font-mono text-[9px] uppercase tracking-wider text-[#7D92AA]">
              <tr>
                <th className="px-3 py-1.5">Zone</th>
                <th className="px-2 py-1.5">Tier</th>
                <th className="px-2 py-1.5">Depth</th>
                <th className="px-2 py-1.5">Onset</th>
                <th className="px-3 py-1.5 text-right">Nearest Outfall</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2535] font-mono">
              {topZones.slice(0, 12).map((z) => {
                const selected = activeZone?.zone_id === z.zone_id;
                return (
                  <tr
                    key={z.zone_id}
                    onClick={() => onSelectZone(z)}
                    className={`cursor-pointer transition ${
                      selected ? "bg-[#17263A] text-white" : "text-slate-300 hover:bg-[#141E2C]"
                    }`}
                  >
                    <td className="px-3 py-1.5 font-semibold text-white">{z.zone_id}</td>
                    <td className={`px-2 py-1.5 font-semibold ${TIER_CLASS[z.risk_tier]}`}>{z.risk_tier}</td>
                    <td className="px-2 py-1.5 tabular-nums text-rose-300">~{z.est_ponding_cm} cm</td>
                    <td className="px-2 py-1.5 tabular-nums text-[#5BB4F8]">&ge;{z.rain_to_flood_mm}mm</td>
                    <td className="max-w-[140px] truncate px-3 py-1.5 text-right font-sans text-[10px] text-slate-400">
                      {z.nearest_drain_name} ({z.nearest_drain_m}m)
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="shrink-0 border-t border-[#223042] bg-[#0D131D] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 font-mono text-[10px]">
              <span className="mr-1 text-[#7D92AA]">HORIZON</span>
              {([0, 2, 5, 10] as ProjectionYear[]).map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => onProjectionChange(y)}
                  className={`relative rounded border px-2 py-0.5 transition ${
                    projectionYears === y
                      ? "border-[#5BB4F8]/60 font-semibold text-[#5BB4F8]"
                      : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
                  }`}
                >
                  {projectionYears === y && (
                    <motion.span
                      layoutId="telemetry-horizon-pill"
                      transition={{ type: "spring", stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded bg-[#17263A]"
                    />
                  )}
                  <span className="relative z-10">{y === 0 ? "Now" : `+${y}Y`}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              <button
                type="button"
                onClick={onToggleParkDetention}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 transition ${
                  parkDetention
                    ? "border-[#34D399]/50 bg-[#34D399]/12 text-[#34D399]"
                    : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
                }`}
              >
                <Trees className="h-3 w-3" />
                Parks: {parkDetention ? "ON" : "OFF"}
              </button>

              {activeZone && (
                <button
                  type="button"
                  onClick={() => {
                    if (!isExplicitSelection) onSelectZone(activeZone);
                    onToggleZoneOnlyFix();
                  }}
                  className={`rounded border px-2 py-0.5 transition ${
                    zoneOnlyFix
                      ? "border-amber-400/50 bg-amber-500/15 text-amber-300"
                      : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
                  }`}
                >
                  {zoneOnlyFix ? `${activeZone.zone_id} Only` : "Basin NbS"}
                </button>
              )}

              <button
                type="button"
                onClick={() => setSavedOpen((v) => !v)}
                title="Saved Scenarios"
                className={`rounded border p-1 transition ${
                  savedOpen ? "border-[#5BB4F8] text-[#5BB4F8]" : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
                }`}
              >
                <Bookmark className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={onResetScenario}
                title={`Reset scenario to Baseline · ${defaultRainfall} mm/hr`}
                className="rounded border border-[#223042] bg-[#0B1017] p-1 text-slate-400 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            </div>
          </div>

          <div className="mt-2 flex items-center gap-3 text-[10px]">
            <span className="shrink-0 font-mono text-[#7D92AA]">NBS PERMEABLE</span>
            <input
              type="range"
              min={0}
              max={40}
              step={5}
              value={nbsPct}
              onChange={(e) => onNbsPctChange(Number(e.target.value))}
              className="flex-1 cursor-pointer"
            />
            <span className="w-16 text-right font-mono font-semibold text-[#34D399]">-{nbsPct}% paved</span>
          </div>

          {savedOpen && (
            <div className="mt-2 rounded border border-[#223042] bg-[#0B1017] p-2">
              {storageError && <p role="alert" className="mb-1.5 text-[10px] text-rose-300">{storageError}</p>}
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={scenarioName}
                  onChange={(e) => setScenarioName(e.target.value)}
                  placeholder="Save current scenario..."
                  className="min-w-0 flex-1 rounded border border-[#223042] bg-[#101722] px-2 py-1 text-[11px] text-white outline-none focus:border-[#5BB4F8]"
                />
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="rounded border border-[#5BB4F8]/50 bg-[#5BB4F8]/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-[#7DD3FC]"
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
                        className="truncate text-left text-slate-300 hover:text-[#5BB4F8]"
                      >
                        {s.name}
                      </button>
                      <button type="button" onClick={() => void handleDelete(s.id)} disabled={deletingId === s.id} aria-label={`Delete saved scenario ${s.name}`} className="text-slate-500 hover:text-rose-400 disabled:opacity-50">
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
