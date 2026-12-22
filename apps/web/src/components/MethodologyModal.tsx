"use client";

import { useEffect } from "react";
import { Info, ShieldAlert, X } from "lucide-react";
import { motion } from "motion/react";
import type { MethodologyReport, ValidationReport } from "@/lib/types";
import { useCatchment } from "@/lib/catchment-context";

interface MethodologyModalProps {
  methodology: MethodologyReport | null;
  validation: ValidationReport | null;
  onClose: () => void;
}

export default function MethodologyModal({ methodology, validation, onClose }: MethodologyModalProps) {
  const { activeCatchment } = useCatchment();
  const extentAreaLabel = Math.round(activeCatchment?.area_km2 ?? 3600).toLocaleString();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Methodology, Assumptions and Data Licenses"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="relative max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#080E18]/96 p-6 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_28px_70px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="flex items-center gap-2.5">
            <Info className="h-5 w-5 text-sky-400" />
            <div>
              <h2 className="text-base font-bold text-white">Methodology, Assumptions &amp; Data Licenses</h2>
              <p className="text-xs text-slate-400">
                Screening susceptibility model — transparent scope &amp; caveats
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close methodology modal"
            className="rounded-lg border border-slate-800 bg-slate-900/90 p-1.5 text-slate-400 transition hover:border-slate-700 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-xs leading-relaxed text-slate-300">
          <div
            className={`rounded-xl border p-3.5 ${
              validation?.validated
                ? "border-emerald-400/35 bg-emerald-500/10"
                : "border-amber-400/35 bg-amber-500/10"
            }`}
          >
            <div className="flex items-center gap-2 font-bold text-white">
              <ShieldAlert className={`h-4 w-4 ${validation?.validated ? "text-emerald-300" : "text-amber-300"}`} />
              <span>{validation?.status_label || "Unvalidated Screening Flood Risk"}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-300">{validation?.notes}</p>
            {validation?.roc_auc != null && (
              <div className="mt-2.5 grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4">
                <div>
                  <span className="text-slate-400">{validation.validated ? "Holdout ROC-AUC:" : "In-Sample ROC-AUC:"}</span>{" "}
                  <strong className={validation.validated ? "text-emerald-300" : "text-amber-300"}>{validation.roc_auc.toFixed(3)}</strong>
                </div>
                <div>
                  <span className="text-slate-400">{validation.validated ? "Holdout PR-AUC:" : "In-Sample PR-AUC:"}</span>{" "}
                  <strong className={validation.validated ? "text-emerald-300" : "text-amber-300"}>{validation.pr_auc != null ? validation.pr_auc.toFixed(3) : "—"}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Top 10% Lift:</span>{" "}
                  <strong className={validation.validated ? "text-emerald-300" : "text-amber-300"}>{validation.lift_top_10_pct != null ? `${validation.lift_top_10_pct.toFixed(2)}x` : "—"}</strong>
                </div>
                <div>
                  <span className="text-slate-400">Incidents:</span>{" "}
                  <strong className="text-white">{validation.incident_points_in_aoi}</strong>
                </div>
              </div>
            )}
          </div>

          {methodology && (
            <>
              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  1. Spatial Uncertainty (30m DEM)
                </h3>
                <p className="mt-1 text-slate-300">{methodology.spatial_uncertainty_note}</p>
              </div>

              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  2. OSM Drain Completeness Caveat
                </h3>
                <p className="mt-1 text-slate-300">{methodology.osm_drain_caveat}</p>
              </div>

              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  3. Rational Method Scope Cap (&le;{methodology.rational_method_max_area_ha} ha)
                </h3>
                <p className="mt-1 text-slate-300">
                  1-hour runoff volume and peak discharge (L/s) are computed strictly at small-zone scale
                  (&le;{methodology.rational_method_max_area_ha} ha) and suppressed for larger merged polygons.
                  Peak flows are never summed across the configured {extentAreaLabel} km&sup2; Delhi NCR extent.
                </p>
              </div>

              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  4. Stress Scenarios &amp; Display Cutoff (WSI &ge; {methodology.display_wsi_cutoff})
                </h3>
                <p className="mt-1 text-slate-400">
                  +2 / +5 / +10 Yr tabs are illustrative what-if stress scenarios, not calibrated climate forecasts.
                  Zones below WSI {methodology.display_wsi_cutoff} are hidden from the contour overlay.
                </p>
                <div className="mt-2 space-y-1.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3 font-mono text-[11px]">
                  {Object.entries(methodology.stress_scenarios).map(([yr, s]) => (
                    <div key={yr} className="flex flex-col border-b border-slate-800/70 pb-1.5 last:border-0 last:pb-0">
                      <span className="font-bold text-white">
                        {s.label}: +{s.imp_creep}% concrete · {Math.round((s.rain_mult - 1) * 100)}% rain ·{" "}
                        {Math.round((s.drain_decay - 1) * 100)}% drain decay
                      </span>
                      <span className="font-sans text-[10px] text-slate-400">{s.rationale}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  5. Data &amp; Basemap Licenses
                </h3>
                <ul className="mt-1 list-disc space-y-1 pl-4 text-slate-300">
                  <li>Elevation: {methodology.dem_source_name}. {methodology.dem_license_note}</li>
                  <li>Land Cover: ESA WorldCover 10m 2021 (CC BY 4.0).</li>
                  <li>Vector Infrastructure: &copy; OpenStreetMap contributors (ODbL).</li>
                  <li>
                    Basemap: CARTO Dark Matter (free commercial tier up to 1M tiles/mo with API key &amp; attribution;
                    supports self-hosted Protomaps/PMTiles via NEXT_PUBLIC_BASEMAP_STYLE_URL).
                  </li>
                </ul>
              </div>
            </>
          )}
        </div>
      </motion.div>
    </div>
  );
}
