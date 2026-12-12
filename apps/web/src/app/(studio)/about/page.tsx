"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, Cpu, Database, Globe, Layers, MapPin, ShieldCheck, Sliders, Waves } from "lucide-react";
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

const DRIVER_TAGS = [
  "Silted Roadside Grate",
  "Underpass Sump Overflow",
  "Main Drain Backwater",
  "Road Dip Pooling",
];

const QUICK_CORRIDORS: Array<[string, string, string]> = [
  ["Moolchand Underpass", "28.5642", "77.2342"],
  ["AIIMS Flyover", "28.5703", "77.2098"],
  ["Chirag Delhi", "28.5389", "77.2323"],
  ["Nehru Place", "28.5493", "77.2530"],
];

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
      setRepStatus(`Saved ${saved.id} (${saved.location}) — live map pins updated.`);
      setRepLocation("");
      runCalibration(wTerrain, wImpervious, wDrainGap, wUnderpass);
    } catch (err) {
      setRepStatus(`Error: ${err instanceof Error ? err.message : "Failed to save"}`);
    } finally {
      setRepSubmitting(false);
    }
  };

  const TABS: Array<{ id: AboutTab; label: string; icon: typeof ShieldCheck }> = [
    { id: "accuracy", label: "Accuracy & Drivers", icon: ShieldCheck },
    { id: "calibrate", label: "Weight Tuning", icon: Sliders },
    { id: "report", label: "Log Field Report", icon: MapPin },
    { id: "sources", label: "Data & Limits", icon: Layers },
  ];

  return (
    <div className="mx-auto max-w-5xl px-6 py-8 text-slate-200">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-[#22D3EE]">
            <Waves className="h-3.5 w-3.5" />
            Model Transparency
          </div>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Data, Accuracy &amp; Field Validation</h1>
        </div>
        <Link href="/map" className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#22D3EE]/50 hover:bg-white/[0.08]">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Flood Map
        </Link>
      </div>

      {validation?.validated && (
        <div className="mt-6 grid grid-cols-2 gap-3 font-mono sm:grid-cols-5">
          {[
            ["Calibrated AUC", calResult ? calResult.calibrated_roc_auc.toFixed(3) : String(validation.roc_auc), "text-[#22D3EE]", "border-t-[#22D3EE]/70"],
            ["Top-10% Gain", `${calResult ? calResult.calibrated_lift_10_pct.toFixed(2) : validation.lift_top_10_pct}x`, "text-emerald-400", "border-t-emerald-400/70"],
            ["Top-20% Match", `${calResult ? calResult.hit_rate_top_20_pct : validation.hit_rate_top_20_pct}%`, "text-white", "border-t-white/35"],
            ["Flood Records", String(validation.incident_points_in_aoi), "text-amber-300", "border-t-amber-400/70"],
            ["Mapped Cells", String(validation.total_cells), "text-slate-300", "border-t-slate-500/60"],
          ].map(([lbl, val, cls, borderTop]) => (
            <div key={lbl} className={`rounded-2xl border border-white/[0.08] border-t-2 ${borderTop} bg-[#0B111B] p-3.5`}>
              <p className="font-sans text-[10px] text-slate-400">{lbl}</p>
              <p className={`mt-1 text-xl font-bold tabular-nums ${cls}`}>{val}</p>
            </div>
          ))}
        </div>
      )}

      <div className="mt-6 flex flex-wrap gap-1.5 rounded-2xl border border-white/[0.08] bg-[#0B111B] p-1.5">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold transition ${
                tab === t.id ? "bg-[#22D3EE] text-[#06090F] shadow-[0_0_16px_rgba(34,211,238,0.22)]" : "text-slate-400 hover:bg-white/[0.05] hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {tab === "accuracy" && ablation && (
        <div className="mt-5 space-y-5">
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5">
            <h2 className="text-sm font-bold text-white">What Drives Flood Accuracy?</h2>
            <p className="mt-1 text-xs text-slate-400">Impact on overall accuracy (ROC-AUC) when each physical factor is ablated:</p>
            <div className="mt-4 space-y-3">
              {ablation.ablations.map((r) => {
                const impact = Math.min(100, Math.round(Math.abs(r.delta_roc_auc) * 550));
                const hurts = r.delta_roc_auc < 0;
                return (
                  <div key={r.removed_factor} className="rounded-xl border border-white/[0.06] bg-[#070B12] p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-200">{r.removed_factor}</span>
                      <span className={`font-mono font-bold tabular-nums ${hurts ? "text-rose-400" : "text-slate-400"}`}>
                        {r.delta_roc_auc >= 0 ? `+${r.delta_roc_auc.toFixed(3)}` : r.delta_roc_auc.toFixed(3)} AUC · {r.ablated_lift_10_pct.toFixed(2)}x gain
                      </span>
                    </div>
                    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                      <div className={`h-full rounded-full ${hurts ? "bg-gradient-to-r from-[#22D3EE] to-rose-400" : "bg-slate-600"}`} style={{ width: `${Math.max(8, impact)}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {ablation.spatial_blocks.map((blk) => (
              <div key={blk.quadrant} className="rounded-2xl border border-white/[0.08] bg-[#0B111B] p-4 text-xs">
                <div className="flex items-center justify-between">
                  <p className="font-bold text-white">{blk.quadrant}</p>
                  <span className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-bold text-emerald-300">
                    {blk.lift_top_10_pct.toFixed(2)}x gain
                  </span>
                </div>
                <div className="mt-2.5 flex items-center justify-between font-mono text-[11px] text-slate-400">
                  <span>{blk.cell_count} cells · {blk.positive_cells} flood zones</span>
                  <span className="font-bold text-[#22D3EE]">AUC {blk.roc_auc.toFixed(3)}</span>
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-[#22D3EE]" style={{ width: `${Math.min(100, Math.round(blk.roc_auc * 100))}%` }} />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "calibrate" && (
        <div className="mt-5 rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-white">Live Factor Weight Explorer</h2>
              <p className="mt-1 text-xs text-slate-400">Adjust weights across all 716 cells and benchmark live against 65+ recorded South Delhi floods.</p>
            </div>
            <div className="flex gap-2 font-mono text-[11px]">
              <button
                type="button"
                onClick={() => { setWTerrain(0.35); setWImpervious(0.25); setWDrainGap(0.25); setWUnderpass(0.15); runCalibration(0.35, 0.25, 0.25, 0.15); }}
                className="rounded-xl border border-white/15 bg-white/[0.04] px-3 py-1.5 text-slate-300 transition hover:text-white"
              >
                Default Equal
              </button>
              <button
                type="button"
                onClick={() => { setWTerrain(0.10); setWImpervious(0.45); setWDrainGap(0.10); setWUnderpass(0.35); runCalibration(0.10, 0.45, 0.10, 0.35); }}
                className="rounded-xl border border-[#22D3EE]/50 bg-[#22D3EE]/15 px-3 py-1.5 font-semibold text-[#22D3EE] transition hover:bg-[#22D3EE]/25"
              >
                Calibrated Best (0.693)
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-3 font-mono text-xs sm:grid-cols-4">
            {[
              ["Paved Surface (10m)", wImpervious, setWImpervious, "i"],
              ["Road Underpass Dip", wUnderpass, setWUnderpass, "u"],
              ["Ground Elevation", wTerrain, setWTerrain, "t"],
              ["Drain Distance", wDrainGap, setWDrainGap, "d"],
            ].map(([lbl, val, setter, key]) => (
              <div key={lbl as string} className="rounded-xl border border-white/[0.08] bg-[#070B12] p-3.5">
                <div className="flex justify-between text-[11px]">
                  <span className="font-sans text-slate-300">{lbl as string}</span>
                  <span className="font-bold text-[#22D3EE]">{(val as number).toFixed(2)}</span>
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
                  className="mt-2.5 w-full cursor-pointer"
                />
              </div>
            ))}
          </div>

          {calResult && (
            <div className="mt-4 grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
              <div className="rounded-xl border border-white/[0.08] bg-[#070B12] p-3.5">
                <p className="font-sans text-[10px] text-slate-400">Overall Accuracy (AUC)</p>
                <p className="mt-0.5 text-lg font-bold text-white">
                  {calResult.calibrated_roc_auc.toFixed(3)}{" "}
                  <span className="text-xs text-emerald-400">
                    ({calResult.delta_roc_auc >= 0 ? `+${calResult.delta_roc_auc.toFixed(3)}` : calResult.delta_roc_auc.toFixed(3)})
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#070B12] p-3.5">
                <p className="font-sans text-[10px] text-slate-400">Precision Score</p>
                <p className="mt-0.5 text-lg font-bold text-[#22D3EE]">{calResult.calibrated_pr_auc.toFixed(3)}</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#070B12] p-3.5">
                <p className="font-sans text-[10px] text-slate-400">Top 10% Gain</p>
                <p className="mt-0.5 text-lg font-bold text-emerald-400">{calResult.calibrated_lift_10_pct.toFixed(2)}x</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-[#070B12] p-3.5">
                <p className="font-sans text-[10px] text-slate-400">Top 20% Match Rate</p>
                <p className="mt-0.5 text-lg font-bold text-white">{calResult.hit_rate_top_20_pct}%</p>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "report" && (
        <div className="mt-5 rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5">
          <h2 className="text-sm font-bold text-white">Log Field Observation or Blocked Grate</h2>
          <p className="mt-1 text-xs text-slate-400">Add a verified waterlogging point in South Delhi (28.51–28.62°N, 77.18–77.29°E) to update the live map immediately.</p>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Corridor Preset:</span>
            {QUICK_CORRIDORS.map(([name, lat, lng]) => (
              <button
                key={name}
                type="button"
                onClick={() => { setRepLocation(name); setRepLat(lat); setRepLng(lng); }}
                className="rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-0.5 text-[10px] text-slate-300 transition hover:border-[#22D3EE]/50 hover:text-[#22D3EE]"
              >
                {name}
              </button>
            ))}
          </div>

          <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-5">
            <input type="text" value={repLocation} onChange={(e) => setRepLocation(e.target.value)} placeholder="Junction or road name..." className="rounded-xl border border-white/10 bg-[#070B12] px-3 py-2.5 text-white placeholder-slate-500 outline-none focus:border-[#22D3EE] sm:col-span-2" />
            <input type="text" value={repLat} onChange={(e) => setRepLat(e.target.value)} placeholder="Latitude" className="rounded-xl border border-white/10 bg-[#070B12] px-3 py-2.5 font-mono text-white outline-none focus:border-[#22D3EE]" />
            <input type="text" value={repLng} onChange={(e) => setRepLng(e.target.value)} placeholder="Longitude" className="rounded-xl border border-white/10 bg-[#070B12] px-3 py-2.5 font-mono text-white outline-none focus:border-[#22D3EE]" />
            <button type="button" onClick={() => void submitFieldIncident()} disabled={repSubmitting || !repLocation.trim()} className="rounded-xl bg-[#22D3EE] px-4 py-2.5 font-bold text-[#06090F] transition hover:brightness-110 disabled:opacity-50">
              {repSubmitting ? "Saving…" : "Add to Map"}
            </button>
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <label className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#070B12] px-3 py-1.5">
              <span>Depth:</span>
              <input type="number" min={5} max={250} value={repDepth} onChange={(e) => setRepDepth(Number(e.target.value))} className="w-14 bg-transparent font-mono font-bold text-white outline-none" />
              <span className="font-mono text-[11px] text-slate-500">cm</span>
            </label>

            <div className="flex flex-wrap gap-1.5">
              {DRIVER_TAGS.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setRepDriver(tag)}
                  className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                    repDriver === tag
                      ? "border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]"
                      : "border-white/10 bg-[#070B12] text-slate-400 hover:text-white"
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>

            {repStatus && (
              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {repStatus}
              </span>
            )}
          </div>
        </div>
      )}

      {tab === "sources" && methodology && (
        <div className="mt-5 space-y-5">
          {/* 4-Stage Visual Architecture Pipeline */}
          <div className="rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5">
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-[#22D3EE]">
              End-to-End Architecture · Zero-GPU Cloud Runtime
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              {[
                { step: "01", icon: Globe, title: "Open Earth Data", desc: "Copernicus 30m DEM, ESA 10m Land Cover, OSM drains & 376 parks." },
                { step: "02", icon: Cpu, title: "Offline GIS & CV", desc: "716 H3 cells + Grounding-DINO & Depth-Anything-V2 kerbside inlet pins." },
                { step: "03", icon: Database, title: "CPU API + Live Feeds", desc: "FastAPI + DuckDB, Open-Meteo 72h rain, and Gemini 3.5 Flash-Lite briefs." },
                { step: "04", icon: Layers, title: "3D Manning Studio", desc: "MapLibre GL + Three.js diffusive Manning solver draped in Esri imagery." },
              ].map((stage) => {
                const Icon = stage.icon;
                return (
                  <div key={stage.step} className="rounded-xl border border-white/[0.07] bg-[#070B12] p-3.5">
                    <div className="flex items-center justify-between">
                      <Icon className="h-4 w-4 text-[#22D3EE]" />
                      <span className="font-mono text-[10px] text-slate-500">{stage.step}</span>
                    </div>
                    <p className="mt-2.5 text-xs font-bold text-white">{stage.title}</p>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{stage.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ["30m Satellite Elevation", "30m · Open License", "Copernicus GLO-30 DEM & live AWS Terrarium tiles. Zone outlines carry a ±30m screening tolerance."],
              ["10m Land Cover", "10m · CC BY 4.0", "ESA WorldCover 2021 separates paved concrete from permeable green surfaces across all 716 cells."],
              ["Drainage & Parks", "OSM · ODbL 1.0", "OpenStreetMap maps 184 trunk drains, 445 underpasses, and 376 parks; kerbside grates require on-site verification."],
              ["Small-Zone Runoff Cap", `≤${methodology.rational_method_max_area_ha} ha Cap`, `Peak discharge (L/s) is computed only for individual zones ≤${methodology.rational_method_max_area_ha} ha and never summed basin-wide.`],
            ].map(([title, badge, body]) => (
              <div key={title} className="rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white">{title}</h3>
                  <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-[#22D3EE]">
                    {badge}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{body}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
