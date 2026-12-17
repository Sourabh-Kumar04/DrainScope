"use client";

import { useEffect, useState } from "react";
import {
  BadgeCheck,
  Box,
  Camera,
  Droplets,
  Eye,
  Factory,
  Landmark,
  Layers,
  MapPin,
  Radar,
  ShieldAlert,
  Sparkles,
  Sprout,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { fetchLocationInspection } from "@/lib/api";
import type {
  LocationInspectionResponse,
  ProjectionYear,
  RiskTier,
} from "@/lib/types";

interface LocationInspectorDrawerProps {
  catchmentSlug: string;
  target: { lat: number; lng: number };
  rainfallMmHr: number;
  projectionYears: ProjectionYear;
  nbsPct: number;
  parkDetention: boolean;
  onClose: () => void;
  onSarAvailability?: (available: boolean) => void;
  onOpen3DFluidSim?: (zoneId: string) => void;
  onOpenStreet3D?: (zoneId: string) => void;
  onOpenBrief?: (zoneId: string) => void;
}

const TIER_CLASS: Record<RiskTier, string> = {
  Critical: "border-rose-400/50 bg-rose-500/12 text-rose-200",
  High: "border-orange-400/50 bg-orange-500/12 text-orange-200",
  Moderate: "border-sky-400/50 bg-sky-500/12 text-sky-200",
  Low: "border-emerald-400/50 bg-emerald-500/12 text-emerald-200",
};

const SOLUTION_META = {
  engineering: { icon: Wrench, label: "Engineering", cls: "border-[#5BB4F8]/45 bg-[#5BB4F8]/10 text-[#7DD3FC]" },
  nbs: { icon: Sprout, label: "Nature-based", cls: "border-emerald-400/45 bg-emerald-500/10 text-emerald-200" },
  maintenance: { icon: Factory, label: "Maintenance", cls: "border-amber-400/45 bg-amber-500/10 text-amber-200" },
} as const;

const sectionVariants = {
  hidden: { opacity: 0, y: 14 },
  visible: { opacity: 1, y: 0 },
};

const containerVariants = {
  hidden: {},
  visible: { transition: { staggerChildren: 0.06 } },
};

function formatOptional(value: number | null | undefined, suffix: string, digits = 1): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${Number(value.toFixed(digits))}${suffix}`;
}

function formatObserved(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function StatRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-[#1D2A3B] py-1.5 last:border-b-0">
      <span className="text-[11px] text-[#7D92AA]">{label}</span>
      <span className="font-mono text-[11px] font-semibold tabular-nums text-white">{value}</span>
    </div>
  );
}

export default function LocationInspectorDrawer({
  catchmentSlug,
  target,
  rainfallMmHr,
  projectionYears,
  nbsPct,
  parkDetention,
  onClose,
  onSarAvailability,
  onOpen3DFluidSim,
  onOpenStreet3D,
  onOpenBrief,
}: LocationInspectorDrawerProps) {
  const [inspection, setInspection] = useState<LocationInspectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setInspection(null);
    fetchLocationInspection(
      catchmentSlug,
      {
        lat: target.lat,
        lng: target.lng,
        rainfall_mm_hr: rainfallMmHr,
        projection_years: projectionYears,
        nbs_pct: nbsPct,
        park_detention: parkDetention,
      },
      controller.signal,
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        setInspection(data);
        onSarAvailability?.(Boolean(data.sar_mask_available));
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
        setError(err instanceof Error ? err.message : "Location inspection failed.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [catchmentSlug, target.lat, target.lng, rainfallMmHr, projectionYears, nbsPct, parkDetention, onSarAvailability]);

  return (
    <AnimatePresence>
    <motion.aside
      role="dialog"
      aria-label="Location inspection drawer"
      initial={isMobile ? { y: "100%" } : { x: 400, opacity: 0 }}
      animate={isMobile ? { y: 0 } : { x: 0, opacity: 1 }}
      exit={isMobile ? { y: "100%" } : { x: 400, opacity: 0 }}
      transition={{ type: "spring", stiffness: 300, damping: 30 }}
      className="fixed inset-y-0 right-0 z-50 flex w-full max-w-md flex-col border-l border-[#223042] bg-[#0F1622]/97 shadow-2xl backdrop-blur-xl max-md:inset-x-0 max-md:top-auto max-md:max-h-[82vh] max-md:rounded-t-2xl max-md:border-l-0 max-md:border-t"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[#223042] px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#5BB4F8]">
            <MapPin className="h-3 w-3" /> Location Inspector
          </p>
          <p className="mt-0.5 font-mono text-[11px] tabular-nums text-slate-300">
            {target.lat.toFixed(5)}°N · {target.lng.toFixed(5)}°E
          </p>
          <p className="font-mono text-[10px] text-[#7D92AA]">
            {rainfallMmHr} mm/hr{projectionYears > 0 ? ` · +${projectionYears}Y` : ""}{nbsPct > 0 ? ` · -${nbsPct}% paved` : ""}
            {parkDetention ? " · parks ON" : ""}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close location inspector"
          className="rounded border border-[#223042] bg-[#0B1017] p-1.5 text-[#94A3B8] transition hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-3">
        {loading && (
          <div className="space-y-3" role="status" aria-label="Loading location inspection">
            {[0, 1, 2, 3, 4].map((row) => (
              <div key={row} className="space-y-1.5">
                <div className="h-3 w-1/3 animate-pulse rounded bg-[#1B2736]" />
                <div className="h-6 w-full animate-pulse rounded bg-[#151D29]" />
                <div className="h-6 w-4/5 animate-pulse rounded bg-[#151D29]" />
              </div>
            ))}
          </div>
        )}

        {!loading && error && (
          <div role="alert" className="rounded border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        {!loading && inspection && (
          <motion.div variants={containerVariants} initial="hidden" animate="visible" className="space-y-4">
            <motion.section variants={sectionVariants} aria-label="Location and zone match" className="rounded-lg border border-[#223042] bg-[#101722] p-3">
              <h3 className="mb-1 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                <Layers className="h-3 w-3 text-[#5BB4F8]" /> Location &amp; Zone Match
              </h3>
              <StatRow label="Matched zone" value={inspection.matched_zone_id ?? "No screening zone"} />
              <StatRow label="Hotspot group" value={inspection.matched_hotspot_id ?? "—"} />
              <StatRow label="H3 cell" value={inspection.h3_id ?? "—"} />
              <StatRow label="Elevation" value={formatOptional(inspection.elevation_m, " m")} />
              <StatRow label="Slope" value={formatOptional(inspection.slope_pct, "%")} />
              <StatRow label="Impervious cover" value={formatOptional(inspection.impervious_pct, "%")} />
              <StatRow
                label="Soil group / Ksat"
                value={inspection.soil_group ? `${inspection.soil_group} · ${formatOptional(inspection.ksat_mm_hr, " mm/hr", 2)}` : "—"}
              />
              {inspection.boundary_note && (
                <p className="mt-2 text-[11px] leading-relaxed text-[#9EB1C7]">{inspection.boundary_note}</p>
              )}
              {inspection.matched_zone_id && (onOpen3DFluidSim || onOpenStreet3D || onOpenBrief) && (
                <div className="mt-3 flex flex-wrap gap-1.5 border-t border-slate-800/80 pt-2.5">
                  {onOpen3DFluidSim && (
                    <button
                      type="button"
                      onClick={() => onOpen3DFluidSim(inspection.matched_zone_id!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-500/45 bg-sky-500/12 px-2.5 py-1 font-mono text-[10px] font-medium text-sky-300 transition hover:border-sky-400 hover:bg-sky-500/20 hover:text-white"
                    >
                      <Box className="h-3 w-3" /> 2D Physics 3D
                    </button>
                  )}
                  {onOpenStreet3D && (
                    <button
                      type="button"
                      onClick={() => onOpenStreet3D(inspection.matched_zone_id!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 font-mono text-[10px] text-slate-200 transition hover:border-sky-500/50 hover:text-white"
                    >
                      <Eye className="h-3 w-3" /> Street Flood 3D
                    </button>
                  )}
                  {onOpenBrief && (
                    <button
                      type="button"
                      onClick={() => onOpenBrief(inspection.matched_zone_id!)}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-[10px] text-emerald-300 transition hover:border-emerald-400 hover:text-white"
                    >
                      <Sparkles className="h-3 w-3" /> Brief
                    </button>
                  )}
                </div>
              )}
            </motion.section>

            <motion.section variants={sectionVariants} aria-label="Historical records" className="rounded-lg border border-[#223042] bg-[#101722] p-3">
              <h3 className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                <Landmark className="h-3 w-3 text-amber-300" /> Historical Records
              </h3>
              {inspection.nearby_incidents.length === 0 ? (
                <p className="text-[11px] text-[#7D92AA]">No incident records within the pilot snapshot radius.</p>
              ) : (
                <ul className="space-y-1.5">
                  {inspection.nearby_incidents.map((incident, idx) => {
                    const observed = formatObserved(incident.observed_at_utc);
                    return (
                      <li key={`${incident.name}-${idx}`} className="rounded border border-[#1D2A3B] bg-[#0B1017] px-2.5 py-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-[11px] font-semibold text-white">{incident.name}</span>
                          <span className="font-mono text-[10px] text-[#7D92AA]">{incident.distance_m} m</span>
                          {observed && <span className="font-mono text-[10px] text-[#7D92AA]">· {observed}</span>}
                          {incident.observed_depth_cm !== null && incident.observed_depth_cm !== undefined && (
                            <span className="font-mono text-[10px] text-rose-300">· {incident.observed_depth_cm} cm observed</span>
                          )}
                          {incident.image_url && (
                            <span className="inline-flex items-center gap-1 rounded border border-[#5BB4F8]/45 bg-[#5BB4F8]/10 px-1.5 py-0.5 text-[9px] font-semibold text-[#7DD3FC]">
                              <Camera className="h-2.5 w-2.5" /> Photo
                            </span>
                          )}
                          {Boolean(incident.sar_flood_mask_overlap) && (
                            <span className="inline-flex items-center gap-1 rounded border border-indigo-400/45 bg-indigo-500/12 px-1.5 py-0.5 text-[9px] font-semibold text-indigo-200">
                              <Radar className="h-2.5 w-2.5" /> SAR overlap
                            </span>
                          )}
                        </div>
                        <p className="font-mono text-[9px] text-[#7D92AA]">Source: {incident.source}</p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </motion.section>

            <motion.section variants={sectionVariants} aria-label="Predictions" className="rounded-lg border border-[#223042] bg-[#101722] p-3">
              <h3 className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                <Droplets className="h-3 w-3 text-[#22D3EE]" /> Predictions
              </h3>
              {inspection.risk_tier ? (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${TIER_CLASS[inspection.risk_tier]}`}>
                      {inspection.risk_tier} risk
                    </span>
                    <span className="font-mono text-[11px] text-white">~{inspection.est_ponding_cm ?? "—"} cm ponding</span>
                    <span className="font-mono text-[10px] text-[#5BB4F8]">
                      {inspection.rain_to_flood_mm === null || inspection.rain_to_flood_mm === undefined
                        ? "onset unavailable"
                        : `onset ≥${inspection.rain_to_flood_mm} mm/hr`}
                    </span>
                  </div>
                  {inspection.diagnosis_headline && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#9EB1C7]">{inspection.diagnosis_headline}</p>
                  )}
                  {inspection.screening_score_100 !== null && inspection.screening_score_100 !== undefined && (
                    <p className="mt-1 font-mono text-[10px] text-[#7D92AA]">Screening score: {inspection.screening_score_100}/100</p>
                  )}
                  {inspection.drivers.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {inspection.drivers.slice(0, 4).map((driver) => (
                        <li key={driver.key ?? driver.label} className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="truncate text-[#9EB1C7]">{driver.label}</span>
                          <span className="font-mono tabular-nums text-[#5BB4F8]">{Math.round(driver.pct)}%</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  {inspection.projections.length > 0 && (
                    <table className="mt-2 w-full text-left font-mono text-[10px]">
                      <thead className="text-[#7D92AA]">
                        <tr>
                          <th className="py-1">Horizon</th>
                          <th className="py-1">Tier</th>
                          <th className="py-1">Ponding</th>
                          <th className="py-1 text-right">High-risk Δ</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#1D2A3B]">
                        {inspection.projections.map((projection) => (
                          <tr key={projection.projection_years}>
                            <td className="py-1 text-white">+{projection.projection_years}Y</td>
                            <td className="py-1 text-[#9EB1C7]">{projection.risk_tier}</td>
                            <td className="py-1 tabular-nums text-white">~{projection.est_ponding_cm} cm</td>
                            <td className="py-1 text-right tabular-nums text-[#5BB4F8]">
                              {projection.high_risk_area_change_pct === null || projection.high_risk_area_change_pct === undefined
                                ? "—"
                                : `${projection.high_risk_area_change_pct > 0 ? "+" : ""}${projection.high_risk_area_change_pct}%`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-[#7D92AA]">No in-catchment screening prediction for this point.</p>
              )}
            </motion.section>

            {inspection.responsible_authority && (
              <motion.section variants={sectionVariants} aria-label="Responsible authority" className="rounded-lg border border-[#223042] bg-[#101722] p-3">
                <h3 className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  <ShieldAlert className="h-3 w-3 text-[#5BB4F8]" /> Responsible Authority
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-white">{inspection.responsible_authority.name}</span>
                  <span
                    title={inspection.responsible_authority.basis}
                    className={`inline-flex cursor-help items-center gap-1 rounded-full border px-2 py-0.5 text-[9px] font-semibold ${
                      inspection.responsible_authority.badge === "Verified Registry"
                        ? "border-emerald-400/50 bg-emerald-500/12 text-emerald-200"
                        : "border-amber-400/50 bg-amber-500/12 text-amber-200"
                    }`}
                  >
                    <BadgeCheck className="h-2.5 w-2.5" />
                    {inspection.responsible_authority.badge}
                  </span>
                </div>
                <p className="mt-1 text-[10px] leading-relaxed text-[#7D92AA]">{inspection.responsible_authority.basis}</p>
              </motion.section>
            )}

            {inspection.recommended_solutions.length > 0 && (
              <motion.section variants={sectionVariants} aria-label="Recommended solutions" className="rounded-lg border border-[#223042] bg-[#101722] p-3">
                <h3 className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  <TriangleAlert className="h-3 w-3 text-amber-300" /> Recommended Solutions
                </h3>
                <ul className="space-y-1.5">
                  {inspection.recommended_solutions.map((solution) => {
                    const meta = SOLUTION_META[solution.kind];
                    const Icon = meta.icon;
                    return (
                      <li key={solution.title} className="rounded border border-[#1D2A3B] bg-[#0B1017] px-2.5 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[9px] font-semibold ${meta.cls}`}>
                            <Icon className="h-2.5 w-2.5" /> {meta.label}
                          </span>
                          <span className="text-[11px] font-semibold text-white">{solution.title}</span>
                        </div>
                        <p className="mt-1 text-[10px] leading-relaxed text-[#9EB1C7]">{solution.detail}</p>
                        <p className="mt-0.5 font-mono text-[9px] text-[#7D92AA]">{solution.rationale}</p>
                      </li>
                    );
                  })}
                </ul>
              </motion.section>
            )}

            {inspection.assessment_note && (
              <motion.p variants={sectionVariants} className="rounded-lg border border-[#223042] bg-[#0B1017] p-3 text-[10px] leading-relaxed text-[#7D92AA]">
                {inspection.assessment_note}
              </motion.p>
            )}
          </motion.div>
        )}
      </div>
    </motion.aside>
    </AnimatePresence>
  );
}
