"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { fetchMethodology, fetchValidation } from "@/lib/api";
import type { MethodologyReport, ValidationReport } from "@/lib/types";

type AboutTab = "accuracy" | "calibrate" | "report" | "sources";

interface AblationRowItem {
  removed_factor: string;
  nominal_weight: string;
  ablated_roc_auc: number;
  delta_roc_auc: number;
  ablated_lift_10_pct: number;
}

interface SpatialBlockItem {
  quadrant: string;
  cell_count: number;
  positive_cells: number;
  roc_auc: number;
  lift_top_10_pct: number;
}

interface AblationReportData {
  baseline_roc_auc: number;
  baseline_pr_auc: number;
  baseline_lift_10_pct: number;
  incident_count: number;
  total_cells: number;
  ablations: AblationRowItem[];
  spatial_blocks: SpatialBlockItem[];
}

interface CalibrateResult {
  calibrated_roc_auc: number;
  delta_roc_auc: number;
  calibrated_pr_auc: number;
  calibrated_lift_10_pct: number;
  hit_rate_top_20_pct: number;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const DRIVER_TAGS = ["Silted Roadside Grate", "Underpass Sump Overflow", "Main Drain Backwater", "Road Dip Pooling"];

export default function AboutDataPage() {
  const [tab, setTab] = useState<AboutTab>("accuracy");
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [methodology, setMethodology] = useState<MethodologyReport | null>(null);
  const [ablation, setAblation] = useState<AblationReportData | null>(null);

  const [wTerrain, setWTerrain] = useState(0.10);
  const [wImpervious, setWImpervious] = useState(0.45);
  const [wDrainGap, setWDrainGap] = useState(0.10);
  const [wUnderpass, setWUnderpass] = useState(0.35);
  const [calResult, setCalResult] = useState<CalibrateResult | null>(null);

  const [repLocation, setRepLocation] = useState("");
  const [repLat, setRepLat] = useState("28.5642");
  const [repLng, setRepLng] = useState("77.2342");
  const [repDepth, setRepDepth] = useState(35);
  const [repDriver, setRepDriver] = useState(DRIVER_TAGS[0]);
  const [repStatus, setRepStatus] = useState<string | null>(null);
  const [repSubmitting, setRepSubmitting] = useState(false);

  const runCalibration = (wt: number, wi: number, wd: number, wu: number) => {
    fetch(`${API_BASE}/v1/catchments/barapullah/calibrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ w_terrain: wt, w_impervious: wi, w_drain_gap: wd, w_underpass: wu }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: CalibrateResult | null) => { if (d) setCalResult(d); })
      .catch(() => {});
  };

  useEffect(() => {
    const ctrl = new AbortController();
    fetchValidation("barapullah", ctrl.signal).then(setValidation).catch(() => {});
    fetchMethodology("barapullah", ctrl.signal).then(setMethodology).catch(() => {});
    fetch(`${API_BASE}/v1/catchments/barapullah/ablation`, { signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AblationReportData | null) => { if (d) setAblation(d); })
      .catch(() => {});
    runCalibration(0.10, 0.45, 0.10, 0.35);
    return () => ctrl.abort();
  }, []);

  const submitFieldIncident = async () => {
    if (!repLocation.trim()) return;
    setRepSubmitting(true);
    setRepStatus(null);
    try {
      const res = await fetch(`${API_BASE}/v1/catchments/barapullah/incidents/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          location: repLocation.trim(),
          lat: Number(repLat),
          lng: Number(repLng),
          observed_depth_cm: repDepth,
          driver_tag: repDriver,
          reporter_note: "Logged via DrainScope Field Console",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved = await res.json();
      setRepStatus(`Saved ${saved.id} (${saved.location})`);
      setRepLocation("");
      runCalibration(wTerrain, wImpervious, wDrainGap, wUnderpass);
    } catch (err) {
      setRepStatus(`Error: ${err instanceof Error ? err.message : "Failed to save"}`);
    } finally {
      setRepSubmitting(false);
    }
  };

  const TABS: Array<{ id: AboutTab; label: string }> = [
    { id: "accuracy", label: "Accuracy & Ablation" },
    { id: "calibrate", label: "Weight Calibration" },
    { id: "report", label: "Log Incident" },
    { id: "sources", label: "Sources & Limits" },
  ];

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 text-[#E6EDF5]">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#223042] pb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#5BB4F8]">Validation &amp; Provenance</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Model Accuracy &amp; Data Sources</h1>
        </div>
        <Link href="/map" className="inline-flex items-center gap-1.5 font-mono text-xs text-slate-300 transition hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Map
        </Link>
      </div>

      {validation?.validated && (
        <dl className="grid grid-cols-2 divide-x divide-y divide-[#223042] border-b border-[#223042] font-mono sm:grid-cols-5 sm:divide-y-0">
          {[
            ["Calibrated AUC", calResult ? calResult.calibrated_roc_auc.toFixed(3) : String(validation.roc_auc), "text-[#5BB4F8]"],
            ["Top-10% Lift", `${calResult ? calResult.calibrated_lift_10_pct.toFixed(2) : validation.lift_top_10_pct}×`, "text-emerald-400"],
            ["Top-20% Hit Rate", `${calResult ? calResult.hit_rate_top_20_pct : validation.hit_rate_top_20_pct}%`, "text-white"],
            ["Incident Points", String(validation.incident_points_in_aoi), "text-amber-300"],
            ["Total Cells", String(validation.total_cells), "text-slate-300"],
          ].map(([lbl, val, cls], idx) => (
            <div key={lbl} className={`py-4 ${idx === 0 ? "pr-4" : idx === 4 ? "pl-4" : "px-4"}`}>
              <dt className="font-sans text-[11px] text-slate-400">{lbl}</dt>
              <dd className={`mt-1 text-xl font-semibold tabular-nums ${cls}`}>{val}</dd>
            </div>
          ))}
        </dl>
      )}

      <div className="mt-5 flex flex-wrap gap-1 border-b border-[#223042] pb-3 font-mono text-xs">
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`rounded-md px-3 py-1.5 transition ${
              tab === t.id ? "bg-[#192436] font-semibold text-[#5BB4F8]" : "text-slate-400 hover:text-white"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "accuracy" && ablation && (
        <div className="mt-6 space-y-6">
          <div className="rounded-xl border border-[#223042] bg-[#101722] p-5">
            <h2 className="text-sm font-semibold text-white">Factor Ablation</h2>
            <p className="mt-0.5 text-xs text-slate-400">Change in ROC-AUC and top-10% lift when removing each input signal.</p>
            <div className="mt-4 divide-y divide-white/[0.07]">
              {ablation.ablations.map((r) => (
                <div key={r.removed_factor} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <span className="text-slate-200">{r.removed_factor}</span>
                  <span className={`font-mono tabular-nums ${r.delta_roc_auc < 0 ? "text-rose-400" : "text-slate-400"}`}>
                    {r.delta_roc_auc >= 0 ? `+${r.delta_roc_auc.toFixed(3)}` : r.delta_roc_auc.toFixed(3)} AUC · {r.ablated_lift_10_pct.toFixed(2)}× lift
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="grid divide-y divide-[#223042] rounded-xl border border-[#223042] bg-[#101722] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
            {ablation.spatial_blocks.map((blk) => (
              <div key={blk.quadrant} className="p-4 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-white">{blk.quadrant}</p>
                  <span className="font-mono text-[11px] text-emerald-400">{blk.lift_top_10_pct.toFixed(2)}× lift</span>
                </div>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-400">
                  {blk.cell_count} cells · {blk.positive_cells} positives · AUC <span className="text-[#5BB4F8]">{blk.roc_auc.toFixed(3)}</span>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "calibrate" && (
        <div className="mt-6 rounded-xl border border-[#223042] bg-[#101722] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223042] pb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Weight Calibration</h2>
              <p className="mt-0.5 text-xs text-slate-400">Evaluate custom factor weights against recorded South Delhi incidents.</p>
            </div>
            <div className="flex gap-2 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => { setWTerrain(0.35); setWImpervious(0.25); setWDrainGap(0.25); setWUnderpass(0.15); runCalibration(0.35, 0.25, 0.25, 0.15); }}
                className="rounded-md border border-[#223042] px-2.5 py-1 text-slate-300 hover:text-white"
              >
                Equal Weights
              </button>
              <button
                type="button"
                onClick={() => { setWTerrain(0.10); setWImpervious(0.45); setWDrainGap(0.10); setWUnderpass(0.35); runCalibration(0.10, 0.45, 0.10, 0.35); }}
                className="rounded-md border border-[#5BB4F8]/40 bg-[#5BB4F8]/10 px-2.5 py-1 text-[#7DD3FC]"
              >
                Calibrated (0.693)
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-4 font-mono text-xs sm:grid-cols-4">
            {[
              ["Impervious", wImpervious, setWImpervious, "i"],
              ["Underpass", wUnderpass, setWUnderpass, "u"],
              ["Elevation", wTerrain, setWTerrain, "t"],
              ["Drain Gap", wDrainGap, setWDrainGap, "d"],
            ].map(([lbl, val, setter, key]) => (
              <div key={lbl as string} className="rounded-lg border border-white/[0.07] bg-[#0B1017] p-3">
                <div className="flex justify-between text-[11px]">
                  <span className="font-sans text-slate-300">{lbl as string}</span>
                  <span className="text-[#5BB4F8]">{(val as number).toFixed(2)}</span>
                </div>
                <input
                  type="range" min={0} max={1} step={0.05} value={val as number}
                  onChange={(e) => {
                    const nv = Number(e.target.value);
                    (setter as (v: number) => void)(nv);
                    runCalibration(
                      key === "t" ? nv : wTerrain,
                      key === "i" ? nv : wImpervious,
                      key === "d" ? nv : wDrainGap,
                      key === "u" ? nv : wUnderpass,
                    );
                  }}
                  className="mt-2 w-full cursor-pointer"
                />
              </div>
            ))}
          </div>

          {calResult && (
            <dl className="mt-5 grid grid-cols-2 divide-x divide-y divide-[#223042] border-t border-[#223042] pt-4 font-mono sm:grid-cols-4 sm:divide-y-0">
              <div className="pr-3">
                <dt className="font-sans text-[10px] text-slate-400">ROC-AUC</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-white">{calResult.calibrated_roc_auc.toFixed(3)}</dd>
              </div>
              <div className="px-3">
                <dt className="font-sans text-[10px] text-slate-400">PR-AUC</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-[#5BB4F8]">{calResult.calibrated_pr_auc.toFixed(3)}</dd>
              </div>
              <div className="px-3">
                <dt className="font-sans text-[10px] text-slate-400">Top-10% Lift</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-emerald-400">{calResult.calibrated_lift_10_pct.toFixed(2)}×</dd>
              </div>
              <div className="pl-3">
                <dt className="font-sans text-[10px] text-slate-400">Top-20% Hit Rate</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-white">{calResult.hit_rate_top_20_pct}%</dd>
              </div>
            </dl>
          )}
        </div>
      )}

      {tab === "report" && (
        <div className="mt-6 rounded-xl border border-[#223042] bg-[#101722] p-5">
          <h2 className="text-sm font-semibold text-white">Log Field Incident</h2>
          <p className="mt-0.5 text-xs text-slate-400">Submit an observed waterlogging coordinate within South Delhi (28.51–28.62°N, 77.18–77.29°E).</p>

          <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-5">
            <input type="text" value={repLocation} onChange={(e) => setRepLocation(e.target.value)} placeholder="Location / junction" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8] sm:col-span-2" />
            <input type="text" value={repLat} onChange={(e) => setRepLat(e.target.value)} placeholder="Lat" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 font-mono text-white outline-none focus:border-[#5BB4F8]" />
            <input type="text" value={repLng} onChange={(e) => setRepLng(e.target.value)} placeholder="Lng" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 font-mono text-white outline-none focus:border-[#5BB4F8]" />
            <button type="button" onClick={() => void submitFieldIncident()} disabled={repSubmitting || !repLocation.trim()} className="rounded-md bg-[#5BB4F8] px-4 py-2 font-semibold text-[#071018] transition hover:bg-[#7DD3FC] disabled:opacity-50">
              {repSubmitting ? "Saving…" : "Submit"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <label className="flex items-center gap-1.5 font-mono text-[11px]">
              <span>Depth (cm):</span>
              <input type="number" min={5} max={250} value={repDepth} onChange={(e) => setRepDepth(Number(e.target.value))} className="w-16 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 text-white" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DRIVER_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setRepDriver(tag)}
                  className={`rounded border px-2.5 py-1 text-[11px] ${
                    repDriver === tag ? "border-[#5BB4F8]/40 bg-[#5BB4F8]/10 text-[#7DD3FC]" : "border-[#223042] text-slate-400 hover:text-white"
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
            {repStatus && <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" />{repStatus}</span>}
          </div>
        </div>
      )}

      {tab === "sources" && methodology && (
        <div className="mt-6 space-y-6">
          <div className="grid divide-y divide-[#223042] rounded-xl border border-[#223042] bg-[#101722] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {[
              ["01", "Elevation & Land", "Copernicus 30m DEM, ESA 10m WorldCover, OSM drains & parks."],
              ["02", "Spatial & CV Prep", "716 screening cells plus street-level inlet detection pins."],
              ["03", "API & Synthesis", "FastAPI simulation engine, Open-Meteo 72h rain & Gemini briefs."],
              ["04", "3D Flow Studio", "MapLibre GL map + Three.js diffusive Manning solver."],
            ].map(([n, t, d]) => (
              <div key={n} className="p-4">
                <p className="font-mono text-[10px] text-slate-500">{n}</p>
                <p className="mt-1 text-xs font-semibold text-white">{t}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{d}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ["30m Elevation", "Copernicus GLO-30 DEM · ±30m tolerance", "Screening ponding and local depression metrics reflect 30m satellite elevation rather than survey-grade LiDAR."],
              ["10m Land Cover", "ESA WorldCover 2021 (CC BY 4.0)", "Separates built-up impervious surfaces from vegetated and permeable land cover."],
              ["Drainage & Parks", "OpenStreetMap (ODbL 1.0)", "Maps trunk drains, road dips, and 376 public parks; minor lateral grates require field inspection."],
              ["Runoff Scope Cap", `Zones ≤${methodology.rational_method_max_area_ha} ha`, "Peak flow (L/s) is calculated only for sub-catchment zones within the area cap and is not summed basin-wide. Above the cap the inspector shows 'Suppressed >50 ha' instead of a synthesised rate."],
            ].map(([title, meta, desc]) => (
              <div key={title} className="rounded-xl border border-[#223042] bg-[#101722] p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">{title}</h3>
                  <span className="font-mono text-[10px] text-slate-400">{meta}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
