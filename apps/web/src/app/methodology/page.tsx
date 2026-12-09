"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldAlert, ShieldCheck, Waves } from "lucide-react";
import { fetchMethodology, fetchValidation } from "@/lib/api";
import type { MethodologyReport, ValidationReport } from "@/lib/types";

interface AblationRowItem {
  removed_factor: string;
  nominal_weight: string;
  ablated_roc_auc: number;
  delta_roc_auc: number;
  ablated_lift_10_pct: number;
  delta_lift_10_pct: number;
}

interface SpatialBlockItem {
  quadrant: string;
  cell_count: number;
  positive_cells: number;
  roc_auc: number;
  lift_top_10_pct: number;
}

interface AblationReportData {
  catchment_slug: string;
  baseline_roc_auc: number;
  baseline_pr_auc: number;
  baseline_lift_10_pct: number;
  incident_count: number;
  total_cells: number;
  ablations: AblationRowItem[];
  spatial_blocks: SpatialBlockItem[];
  notes: string;
}

interface CalibrateResult {
  normalized_weights: Record<string, number>;
  baseline_roc_auc: number;
  calibrated_roc_auc: number;
  delta_roc_auc: number;
  calibrated_pr_auc: number;
  baseline_lift_10_pct: number;
  calibrated_lift_10_pct: number;
  hit_rate_top_20_pct: number;
  incident_count: number;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");

export default function MethodologyPage() {
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [methodology, setMethodology] = useState<MethodologyReport | null>(null);
  const [ablation, setAblation] = useState<AblationReportData | null>(null);

  // Empirical Weight Calibration State
  const [wTerrain, setWTerrain] = useState(0.10);
  const [wImpervious, setWImpervious] = useState(0.45);
  const [wDrainGap, setWDrainGap] = useState(0.10);
  const [wUnderpass, setWUnderpass] = useState(0.35);
  const [calResult, setCalResult] = useState<CalibrateResult | null>(null);
  const [calLoading, setCalLoading] = useState(false);

  // Field Incident Reporting Loop State
  const [repLocation, setRepLocation] = useState("");
  const [repLat, setRepLat] = useState("28.5642");
  const [repLng, setRepLng] = useState("77.2342");
  const [repDepth, setRepDepth] = useState(35);
  const [repDriver, setRepDriver] = useState("Silted Roadside Grate");
  const [repStatus, setRepStatus] = useState<string | null>(null);
  const [repSubmitting, setRepSubmitting] = useState(false);

  const runCalibration = (wt: number, wi: number, wd: number, wu: number) => {
    setCalLoading(true);
    fetch(`${API_BASE}/v1/catchments/barapullah/calibrate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        w_terrain: wt,
        w_impervious: wi,
        w_drain_gap: wd,
        w_underpass: wu,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: CalibrateResult | null) => {
        if (d) setCalResult(d);
      })
      .catch(() => {})
      .finally(() => setCalLoading(false));
  };

  useEffect(() => {
    runCalibration(0.10, 0.45, 0.10, 0.35);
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
          reporter_note: "Logged via DrainScope Field Verification Console",
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const saved = await res.json();
      setRepStatus(`Logged ${saved.id} (${saved.location}) — live map overlay & calibration updated.`);
      setRepLocation("");
      runCalibration(wTerrain, wImpervious, wDrainGap, wUnderpass);
    } catch (err) {
      setRepStatus(`Error: ${err instanceof Error ? err.message : "Failed to log incident"}`);
    } finally {
      setRepSubmitting(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    fetchValidation("barapullah", controller.signal).then(setValidation).catch(() => {});
    fetchMethodology("barapullah", controller.signal).then(setMethodology).catch(() => {});
    fetch(`${API_BASE}/v1/catchments/barapullah/ablation`, { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AblationReportData | null) => {
        if (d) setAblation(d);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return (
    <div className="min-h-screen bg-[#080B10] text-slate-200">
      <header className="border-b border-white/10 bg-[#080B10]/90 backdrop-blur-xl">
        <div className="mx-auto flex max-w-4xl items-center justify-between px-6 py-4">
          <Link href="/" className="flex items-center gap-2">
            <Waves className="h-4 w-4 text-[#22C5E5]" />
            <span className="text-xs font-bold tracking-[0.16em] text-white">DRAINSCOPE</span>
          </Link>
          <Link
            href="/workspace"
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-white/10"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Workspace
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-6 py-10">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#22C5E5]">
            Scientific Transparency &amp; Commercial Compliance
          </p>
          <h1 className="mt-1 text-3xl font-bold text-white">Methodology, Validation &amp; Licenses</h1>
          <p className="mt-2 text-sm text-slate-400">
            Every weight, scope cap, spatial uncertainty caveat, and commercial data license behind the Barapullah screening model.
          </p>
        </div>

        {/* Live Validation Card */}
        <section
          className={`rounded-2xl border p-5 ${
            validation?.validated
              ? "border-emerald-400/35 bg-emerald-500/[0.07]"
              : "border-amber-400/35 bg-amber-500/[0.07]"
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            {validation?.validated ? (
              <ShieldCheck className="h-5 w-5 text-emerald-300" />
            ) : (
              <ShieldAlert className="h-5 w-5 text-amber-300" />
            )}
            <span>{validation?.status_label || "Loading validation status…"}</span>
          </div>
          {validation?.source_name && (
            <p className="mt-1 text-xs text-slate-300">Source: {validation.source_name}</p>
          )}
          <p className="mt-1.5 text-xs text-slate-400">{validation?.notes}</p>

          {validation?.validated && (
            <div className="mt-4 grid grid-cols-2 gap-3 font-mono sm:grid-cols-5">
              {[
                ["ROC-AUC", String(validation.roc_auc)],
                ["PR-AUC", String(validation.pr_auc)],
                ["Top-10% Lift", `${validation.lift_top_10_pct}x`],
                ["Top-20% Hit", `${validation.hit_rate_top_20_pct}%`],
                ["Incidents", String(validation.incident_points_in_aoi)],
              ].map(([lbl, val]) => (
                <div key={lbl} className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                  <p className="font-sans text-[10px] text-slate-400">{lbl}</p>
                  <p className="mt-0.5 text-base font-bold text-emerald-300">{val}</p>
                </div>
              ))}
            </div>
          )}
        </section>

        {methodology && (
          <div className="space-y-4">
            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">1. Spatial Uncertainty (30m DEM)</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{methodology.spatial_uncertainty_note}</p>
            </section>

            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">2. Rational Method Small-Catchment Cap</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                1-hour runoff volume (KL) and peak discharge (L/s) are strictly restricted to small individual zones
                (&le;{methodology.rational_method_max_area_ha} ha). Merged contours larger than{" "}
                {methodology.rational_method_max_area_ha} ha suppress peak discharge, and Rational Method flows are never
                aggregated across the 78 km² Barapullah basin.
              </p>
            </section>

            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">3. OSM Drain Completeness Caveat</h2>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">{methodology.osm_drain_caveat}</p>
            </section>

            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">
                4. What-If Stress Scenarios &amp; Display Cutoff (WSI &ge; {methodology.display_wsi_cutoff})
              </h2>
              <div className="mt-3 space-y-2 font-mono text-xs">
                {Object.entries(methodology.stress_scenarios).map(([yr, s]) => (
                  <div key={yr} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
                    <p className="font-bold text-white">
                      {s.label}: +{s.imp_creep}% concrete · +{Math.round((s.rain_mult - 1) * 100)}% storm · +
                      {Math.round((s.drain_decay - 1) * 100)}% drain siltation
                    </p>
                    <p className="mt-1 font-sans text-[11px] text-slate-400">{s.rationale}</p>
                  </div>
                ))}
              </div>
            </section>

            {ablation && ablation.ablations.length > 0 && (
              <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
                <h2 className="text-sm font-bold text-white">
                  5. Feature Ablation &amp; Spatial Block Cross-Validation
                </h2>
                <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{ablation.notes}</p>

                <div className="mt-3 overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 text-[10px] uppercase tracking-wider text-slate-400">
                      <tr>
                        <th className="py-2 pr-3">Removed Physical Driver</th>
                        <th className="px-3 py-2 font-mono">Weight</th>
                        <th className="px-3 py-2 font-mono">Ablated ROC-AUC</th>
                        <th className="px-3 py-2 font-mono">&Delta; ROC-AUC</th>
                        <th className="px-3 py-2 font-mono">Top-10% Lift</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06] font-mono tabular-nums">
                      {ablation.ablations.map((row) => (
                        <tr key={row.removed_factor}>
                          <td className="py-2.5 pr-3 font-sans text-slate-200">{row.removed_factor}</td>
                          <td className="px-3 py-2.5 text-slate-400">{row.nominal_weight}</td>
                          <td className="px-3 py-2.5 text-white">{row.ablated_roc_auc.toFixed(3)}</td>
                          <td
                            className={`px-3 py-2.5 font-semibold ${
                              row.delta_roc_auc < 0 ? "text-rose-300" : "text-slate-300"
                            }`}
                          >
                            {row.delta_roc_auc >= 0 ? `+${row.delta_roc_auc.toFixed(3)}` : row.delta_roc_auc.toFixed(3)}
                          </td>
                          <td className="px-3 py-2.5 text-[#22C5E5]">{row.ablated_lift_10_pct.toFixed(2)}x</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {ablation.spatial_blocks.length > 0 && (
                  <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
                    {ablation.spatial_blocks.map((blk) => (
                      <div
                        key={blk.quadrant}
                        className="rounded-xl border border-white/[0.08] bg-[#080B10]/70 p-3 text-xs"
                      >
                        <p className="font-semibold text-white">{blk.quadrant}</p>
                        <p className="mt-1 font-mono text-[11px] text-slate-400">
                          {blk.cell_count} cells · {blk.positive_cells} incident cells · ROC-AUC{" "}
                          <span className="text-[#22C5E5]">{blk.roc_auc.toFixed(3)}</span> · Lift{" "}
                          <span className="text-emerald-300">{blk.lift_top_10_pct.toFixed(2)}x</span>
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* 6. Interactive Empirical Weight Calibration Explorer */}
            <section className="rounded-2xl border border-[#22C5E5]/30 bg-[#0C121A] p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white">
                    6. Empirical Weight Calibration &amp; Sensitivity Explorer
                  </h2>
                  <p className="mt-1 text-xs text-slate-400">
                    Phase 3 ablation showed 10m imperviousness (-0.141) and underpass traps (-0.077) drive empirical
                    discrimination. Test calibrated vs. heuristic weights live across all 716 cells:
                  </p>
                </div>
                <div className="flex gap-2 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => {
                      setWTerrain(0.35);
                      setWImpervious(0.25);
                      setWDrainGap(0.25);
                      setWUnderpass(0.15);
                      runCalibration(0.35, 0.25, 0.25, 0.15);
                    }}
                    className="rounded-lg border border-white/15 bg-white/[0.04] px-2.5 py-1 text-slate-300 hover:text-white"
                  >
                    Heuristic Preset
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setWTerrain(0.10);
                      setWImpervious(0.45);
                      setWDrainGap(0.10);
                      setWUnderpass(0.35);
                      runCalibration(0.10, 0.45, 0.10, 0.35);
                    }}
                    className="rounded-lg border border-[#22C5E5]/50 bg-[#22C5E5]/15 px-2.5 py-1 font-semibold text-[#22C5E5] hover:bg-[#22C5E5]/25"
                  >
                    Empirical Preset
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-3 sm:grid-cols-4 font-mono text-xs">
                {[
                  ["Terrain (30m DEM)", wTerrain, setWTerrain],
                  ["Impervious (10m)", wImpervious, setWImpervious],
                  ["OSM Drain Gap", wDrainGap, setWDrainGap],
                  ["Underpass Trap", wUnderpass, setWUnderpass],
                ].map(([lbl, val, setter]) => (
                  <div key={lbl as string} className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                    <div className="flex justify-between text-[11px] text-slate-300">
                      <span className="font-sans">{lbl as string}</span>
                      <span className="text-[#22C5E5]">{(val as number).toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={val as number}
                      onChange={(e) => {
                        const nv = Number(e.target.value);
                        (setter as (v: number) => void)(nv);
                        const next = {
                          t: lbl === "Terrain (30m DEM)" ? nv : wTerrain,
                          i: lbl === "Impervious (10m)" ? nv : wImpervious,
                          d: lbl === "OSM Drain Gap" ? nv : wDrainGap,
                          u: lbl === "Underpass Trap" ? nv : wUnderpass,
                        };
                        runCalibration(next.t, next.i, next.d, next.u);
                      }}
                      className="mt-2 w-full cursor-pointer"
                    />
                  </div>
                ))}
              </div>

              {calResult && (
                <div className="mt-4 grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
                  <div className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                    <p className="font-sans text-[10px] text-slate-400">Calibrated ROC-AUC</p>
                    <p className="mt-0.5 text-base font-bold text-white">
                      {calResult.calibrated_roc_auc.toFixed(3)}{" "}
                      <span
                        className={`text-xs ${
                          calResult.delta_roc_auc >= 0 ? "text-emerald-300" : "text-rose-300"
                        }`}
                      >
                        ({calResult.delta_roc_auc >= 0 ? `+${calResult.delta_roc_auc.toFixed(3)}` : calResult.delta_roc_auc.toFixed(3)})
                      </span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                    <p className="font-sans text-[10px] text-slate-400">Calibrated PR-AUC</p>
                    <p className="mt-0.5 text-base font-bold text-[#22C5E5]">{calResult.calibrated_pr_auc.toFixed(3)}</p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                    <p className="font-sans text-[10px] text-slate-400">Top-10% Lift</p>
                    <p className="mt-0.5 text-base font-bold text-emerald-300">
                      {calResult.calibrated_lift_10_pct.toFixed(2)}x
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-[#080B10]/70 p-3">
                    <p className="font-sans text-[10px] text-slate-400">Top-20% Hit Rate</p>
                    <p className="mt-0.5 text-base font-bold text-white">
                      {calResult.hit_rate_top_20_pct}% {calLoading ? "…" : ""}
                    </p>
                  </div>
                </div>
              )}
            </section>

            {/* 7. Municipal Field Incident & Grate-Audit Reporting Flywheel */}
            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">
                7. Field Incident &amp; Grate-Audit Reporting Loop
              </h2>
              <p className="mt-1.5 text-xs text-slate-400">
                Log verified pre-monsoon grate blockages or waterlogging observations in Barapullah (28.51–28.62°N,
                77.18–77.29°E) to append directly to the live workspace overlay and validation corpus:
              </p>
              <div className="mt-3 grid gap-2.5 sm:grid-cols-5 text-xs">
                <input
                  type="text"
                  value={repLocation}
                  onChange={(e) => setRepLocation(e.target.value)}
                  placeholder="Corridor / junction name..."
                  className="sm:col-span-2 rounded-lg border border-white/10 bg-[#080B10] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#22C5E5]"
                />
                <input
                  type="text"
                  value={repLat}
                  onChange={(e) => setRepLat(e.target.value)}
                  placeholder="Lat (e.g. 28.5642)"
                  className="rounded-lg border border-white/10 bg-[#080B10] px-3 py-2 font-mono text-white outline-none focus:border-[#22C5E5]"
                />
                <input
                  type="text"
                  value={repLng}
                  onChange={(e) => setRepLng(e.target.value)}
                  placeholder="Lng (e.g. 77.2342)"
                  className="rounded-lg border border-white/10 bg-[#080B10] px-3 py-2 font-mono text-white outline-none focus:border-[#22C5E5]"
                />
                <button
                  type="button"
                  onClick={() => void submitFieldIncident()}
                  disabled={repSubmitting || !repLocation.trim()}
                  className="rounded-lg bg-[#22C5E5] px-3 py-2 font-semibold text-[#080B10] transition hover:brightness-110 disabled:opacity-50"
                >
                  {repSubmitting ? "Logging…" : "Log Field Incident"}
                </button>
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                <label className="flex items-center gap-1.5">
                  <span>Observed Ponding:</span>
                  <input
                    type="number"
                    min={5}
                    max={250}
                    value={repDepth}
                    onChange={(e) => setRepDepth(Number(e.target.value))}
                    className="w-16 rounded border border-white/10 bg-[#080B10] px-2 py-1 font-mono text-white"
                  />
                  <span>cm</span>
                </label>
                <select
                  value={repDriver}
                  onChange={(e) => setRepDriver(e.target.value)}
                  className="rounded border border-white/10 bg-[#080B10] px-2.5 py-1 text-white"
                >
                  <option value="Silted Roadside Grate">Silted Roadside Grate</option>
                  <option value="Underpass Sump Overflow">Underpass Sump Overflow</option>
                  <option value="Trunk Nallah Backwater">Trunk Nallah Backwater</option>
                  <option value="Carriageway Crown Dip">Carriageway Crown Dip</option>
                </select>
                {repStatus && <span className="font-mono text-[11px] text-emerald-300">{repStatus}</span>}
              </div>
            </section>

            <section className="rounded-2xl border border-white/10 bg-[#0C121A] p-5">
              <h2 className="text-sm font-bold text-white">8. Commercial Data &amp; Basemap Licensing</h2>
              <ul className="mt-2 list-disc space-y-1.5 pl-5 text-xs text-slate-300">
                <li>{methodology.dem_license_note}</li>
                <li>Land Cover: ESA WorldCover 10m 2021 (CC BY 4.0 — commercial use permitted with attribution).</li>
                <li>Infrastructure Vectors: &copy; OpenStreetMap contributors (ODbL 1.0).</li>
                <li>
                  Basemaps: CARTO Dark Matter (free commercial tier up to 1M tile requests/month with registered API key
                  &amp; attribution) and Esri World Imagery; supports self-hosted Protomaps/PMTiles via{" "}
                  <code className="text-cyan-300">NEXT_PUBLIC_BASEMAP_STYLE_URL</code>.
                </li>
              </ul>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
