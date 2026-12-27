"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpDown, IndianRupee } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { CatchmentSummary, ProjectionYear, ZoneProperties } from "@/lib/types";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useCatchment } from "@/lib/catchment-context";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { AnimatedNumber, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";

interface ParkRoiRow {
  parkName: string;
  areaHa: number;
  capacityKl: number;
  zonesServed: number;
  estCapexLakhs: number;
  inrPerKl: number;
  sampleZoneId: string;
}

function AnalyticsRoiPage() {
  const { slug, activeCatchment } = useCatchment();
  const { rain, setRain, yr: stressYr, setYr: setStressYr, nbsPct, setNbsPct, parkDetention, setParkDetention } = useScenarioParams({ yr: 5, nbs: 25 });
  const requestRain = useDebouncedValue(rain);
  const requestStressYr = useDebouncedValue(stressYr);
  const requestNbsPct = useDebouncedValue(nbsPct);
  const uiCfg = activeCatchment?.ui;
  const deltaPct = uiCfg?.nbs_sensitivity_delta_pct ?? 10;
  const maxNbs = uiCfg?.max_nbs_pct ?? 40;
  const sensitivityNbsLow = Math.max(0, requestNbsPct - deltaPct);
  const sensitivityNbsHigh = Math.min(maxNbs, requestNbsPct + deltaPct);
  const sensitivityReductions = useMemo(
    () => [...new Set([sensitivityNbsLow, sensitivityNbsHigh])].filter((reductionPct) => reductionPct !== requestNbsPct),
    [sensitivityNbsLow, sensitivityNbsHigh, requestNbsPct],
  );
  const requestParkDetention = useDebouncedValue(parkDetention);
  const defaultCapex = String(uiCfg?.default_capex_inr_per_kl ?? 3200);
  const [costInput, setCostInput] = useState(defaultCapex);
  const [capexSlug, setCapexSlug] = useState<string | null>(null);
  if (activeCatchment && capexSlug !== activeCatchment.slug) {
    setCapexSlug(activeCatchment.slug);
    setCostInput(String(activeCatchment.ui?.default_capex_inr_per_kl ?? 3200));
  }
  const parsedCost = Number(costInput);
  const isCostValid = costInput.trim() !== "" && Number.isFinite(parsedCost) && parsedCost >= 500 && parsedCost <= 50000;
  const bioswaleCostPerM3 = isCostValid ? parsedCost : null;

  const [baseSummary, setBaseSummary] = useState<CatchmentSummary | null>(null);
  const [stressSummary, setStressSummary] = useState<CatchmentSummary | null>(null);
  const [nbsSummary, setNbsSummary] = useState<CatchmentSummary | null>(null);
  const [sensitivitySummaries, setSensitivitySummaries] = useState<CatchmentSummary[]>([]);
  const [zones, setZones] = useState<ZoneProperties[]>([]);
  const [sortBy, setSortBy] = useState<"capacityKl" | "areaHa" | "zonesServed" | "estCapexLakhs">("capacityKl");
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const toggleSort = (col: "capacityKl" | "areaHa" | "zonesServed" | "estCapexLakhs") => {
    if (sortBy === col) setSortAsc((v) => !v);
    else { setSortBy(col); setSortAsc(false); }
  };

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      simulateOrganicZones(slug, { rainfall_mm_hr: requestRain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false }, controller.signal, { limit: 1, includeGeometry: false }),
      simulateOrganicZones(slug, { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: 0, park_detention_enabled: false }, controller.signal, { includeGeometry: false }),
      simulateOrganicZones(slug, { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: requestNbsPct, park_detention_enabled: requestParkDetention }, controller.signal, { limit: 1, includeGeometry: false }),
      ...sensitivityReductions.map((reductionPct) =>
        simulateOrganicZones(slug, { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: reductionPct, park_detention_enabled: requestParkDetention }, controller.signal, { limit: 1, includeGeometry: false }),
      ),
    ])
      .then(([b, s, n, ...sensitivity]) => {
        setBaseSummary(b.summary);
        setStressSummary(s.summary);
        setNbsSummary(n.summary);
        setSensitivitySummaries(sensitivity.map((result) => result.summary));
        setZones(s.zones_geojson.features.map((f) => f.properties));
      })
      .catch((err: Error) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [slug, requestRain, requestStressYr, requestNbsPct, requestParkDetention, sensitivityReductions]);

  const topParks = useMemo<ParkRoiRow[]>(() => {
    const map = new Map<string, { areaSqm: number; capKl: number; zones: number; sampleZoneId: string }>();
    const EXCLUDED_NAMES = new Set(["none mapped", "public park", "unnamed park", "retention pond", "water=pond"]);
    for (const z of zones) {
      const pname = (z.park_name || "").trim();
      const lower = pname.toLowerCase();
      if (!pname || EXCLUDED_NAMES.has(lower) || lower.includes("river") || lower.includes("yamuna") || lower.includes("nallah") || lower.includes("nala") || lower.includes("drain") || lower.includes("floodplain")) continue;
      if (z.park_capacity_kl <= 0 || z.nearest_park_m > 350) continue;
      const prev = map.get(pname);
      if (prev) prev.zones += 1;
      else map.set(pname, { areaSqm: z.park_area_sqm, capKl: z.park_capacity_kl, zones: 1, sampleZoneId: z.zone_id });
    }
    return [...map.entries()]
      .map(([parkName, info]) => ({
        parkName,
        areaHa: Number((info.areaSqm / 10000).toFixed(2)),
        capacityKl: info.capKl,
        zonesServed: info.zones,
        estCapexLakhs: bioswaleCostPerM3 !== null ? Number(((info.capKl * bioswaleCostPerM3) / 100000).toFixed(1)) : -1,
        inrPerKl: bioswaleCostPerM3 ?? 0,
        sampleZoneId: info.sampleZoneId,
      }))
      .sort((a, b) => b.capacityKl - a.capacityKl)
      .slice(0, 12)
      .sort((a, b) => (sortAsc ? a[sortBy] - b[sortBy] : b[sortBy] - a[sortBy]));
  }, [zones, bioswaleCostPerM3, sortBy, sortAsc]);

  const totalDetentionKl = useMemo(() => Math.round(topParks.reduce((acc, p) => acc + p.capacityKl, 0)), [topParks]);
  const stressCritDelta = (stressSummary?.critical_count ?? 0) - (baseSummary?.critical_count ?? 0);
  const nbsCritDelta = (nbsSummary?.critical_count ?? 0) - (stressSummary?.critical_count ?? 0);
  const nbsRiskDelta = Math.round(((nbsSummary?.mean_wsi ?? 0) - (stressSummary?.mean_wsi ?? 0)) * 100);
  const sensitivityCritical = [nbsSummary, ...sensitivitySummaries].flatMap((summary) => summary ? [summary.critical_count] : []);
  const sensitivityMeanWsi = [nbsSummary, ...sensitivitySummaries].flatMap((summary) => summary ? [summary.mean_wsi] : []);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 sm:px-10">
      <PageHeader
        badge="Scenario Comparison"
        badgeTone="emerald"
        title="Park Relief & Scenario Impact"
      />
      {error && (
        <div role="alert" className="mb-4 rounded-xl border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          Could not load scenario comparison: {error}
        </div>
      )}

      {/* Controls */}
      <div className="mt-5 flex flex-wrap items-center gap-4 border-b border-slate-800/80 pb-5">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-400">Rain</span>
          <SegmentedControl
            value={rain}
            onChange={setRain}
            layoutId="impact-rain-pill"
            ariaLabel="Rainfall preset mm per hour"
            options={[40, 60, 100, 140].map((v) => ({ value: v, label: `${v}mm` }))}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-400">Horizon</span>
          <SegmentedControl
            value={stressYr}
            onChange={setStressYr}
            layoutId="impact-yr-pill"
            ariaLabel="Climate stress horizon"
            options={([0, 2, 5, 10] as ProjectionYear[]).map((y) => ({ value: y, label: y === 0 ? "Now" : `+${y}Y` }))}
          />
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-400">Relief</span>
          <SegmentedControl
            value={nbsPct}
            onChange={setNbsPct}
            layoutId="impact-nbs-pill"
            ariaLabel="Permeable relief percent"
            options={[0, 15, 25, 35].map((pct) => ({ value: pct, label: pct === 0 ? "0%" : `-${pct}%` }))}
          />
        </div>

        <button
          type="button"
          onClick={() => setParkDetention((v) => !v)}
          className={`ml-auto rounded-xl border px-3.5 py-1.5 font-mono text-xs font-semibold transition ${
            parkDetention
              ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200 shadow-[0_0_14px_rgba(16,185,129,0.2)]"
              : "border-white/[0.12] bg-white/[0.04] text-slate-200 hover:border-emerald-400/45 hover:text-emerald-200"
          }`}
        >
          Parks: {parkDetention ? "ON" : "OFF"}
        </button>
      </div>

      {/* 3 Scenario Comparison Columns with 3D Isometric Volumetric Cubes */}
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {[
          {
            step: "01",
            title: "Baseline",
            sub: `${rain} mm/hr · Current`,
            data: baseSummary,
            delta: null as string | null,
            deltaTone: "",
            accent: "#38bdf8",
          },
          {
            step: "02",
            title: stressYr === 0 ? "Baseline (0 Yr)" : `+${stressYr} Yr Stress`,
            sub: `${rain} mm/hr · Unmitigated`,
            data: stressSummary,
            delta: !loading && stressCritDelta !== 0 ? `${stressCritDelta > 0 ? "+" : ""}${stressCritDelta} Critical` : null,
            deltaTone: stressCritDelta > 0 ? "text-rose-400" : "text-emerald-400",
            accent: "#f43f5e",
          },
          {
            step: "03",
            title: stressYr === 0 ? "Baseline + NbS" : `+${stressYr} Yr + NbS`,
            sub: `-${nbsPct}% paved${parkDetention ? " + parks" : ""}`,
            data: nbsSummary,
            delta: !loading && (nbsCritDelta !== 0 || nbsRiskDelta !== 0) ? `${nbsCritDelta} Crit · ${nbsRiskDelta > 0 ? "+" : ""}${nbsRiskDelta}%` : null,
            deltaTone: nbsCritDelta <= 0 ? "text-emerald-400" : "text-rose-400",
            accent: "#10b981",
          },
        ].map((c) => {
          const maxCrit = Math.max(1, stressSummary?.critical_count ?? 1, baseSummary?.critical_count ?? 1);
          const colH = Math.round(14 + ((c.data?.critical_count ?? 0) / maxCrit) * 44);
          return (
            <SpotlightCard key={c.step} tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-5 backdrop-blur-xl">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <span className="font-mono text-[10px] text-slate-400">{c.step} · </span>
                  <span className="text-xs font-semibold text-white">{c.title}</span>
                  <p className="mt-0.5 text-[11px] text-slate-400">{c.sub}</p>
                  {c.delta && <p className={`mt-1.5 font-mono text-[11px] font-semibold ${c.deltaTone}`}>{c.delta}</p>}
                </div>
                <svg viewBox="0 0 64 72" className="h-14 w-12 shrink-0" aria-hidden="true">
                  <polygon points="8,60 32,70 56,60 32,50" fill="#0F172A" stroke="#1E293B" strokeWidth="1" />
                  <polygon points={`14,${56 - colH} 32,${49 - colH} 50,${56 - colH} 32,${63 - colH}`} fill={c.accent} fillOpacity="0.85" />
                  <polygon points={`14,${56 - colH} 32,${63 - colH} 32,63 14,56`} fill={c.accent} fillOpacity="0.48" />
                  <polygon points={`32,${63 - colH} 50,${56 - colH} 50,56 32,63`} fill={c.accent} fillOpacity="0.28" />
                </svg>
              </div>
              <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3.5 font-mono">
                <div>
                  <p className="font-sans text-[10px] text-slate-400">Critical</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-rose-400">
                    {c.data ? <AnimatedNumber value={c.data.critical_count} /> : "—"}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[10px] text-slate-400">High</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-amber-300">
                    {c.data ? <AnimatedNumber value={c.data.high_count} /> : "—"}
                  </p>
                </div>
                <div>
                  <p className="font-sans text-[10px] text-slate-400">Mean WSI</p>
                  <p className="mt-0.5 text-lg font-semibold tabular-nums text-sky-400">
                    {c.data ? <AnimatedNumber value={Math.round(c.data.mean_wsi * 100)} suffix="%" /> : "—"}
                  </p>
                </div>
              </div>
            </SpotlightCard>
          );
        })}
      </div>

      {!error && !loading && sensitivityCritical.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.08] bg-[#070B12]/90 px-4 py-2.5 font-mono text-[11px] backdrop-blur-xl">
          <span className="text-slate-400">NbS Range ({sensitivityNbsLow}–{sensitivityNbsHigh}%)</span>
          <span className="text-white">
            {Math.min(...sensitivityCritical)}–{Math.max(...sensitivityCritical)} Critical · {Math.round(Math.min(...sensitivityMeanWsi) * 100)}–{Math.round(Math.max(...sensitivityMeanWsi) * 100)}% Mean WSI
          </span>
        </div>
      )}

      {/* Park Detention Table */}
      <div className="relative mt-6 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_48px_-16px_rgba(0,0,0,0.65)] backdrop-blur-xl">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-emerald-300/25 to-transparent"
        />
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h2 className="text-sm font-semibold text-white">Adjacent Park Detention Candidates (&le;350m)</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              15% park area at 30 cm depth · Top-12 total: <span className="font-mono font-semibold text-[#5BB4F8]">{totalDetentionKl.toLocaleString()} KL</span>
            </p>
          </div>

          <div
            title="Planning assumption (₹/KL); editable for local tender rates"
            className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${isCostValid ? "border-white/[0.1] bg-[#060A12]" : "border-rose-500/60 bg-rose-950/30"}`}
          >
            <IndianRupee className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-400">Assumed Unit Cost:</span>
            <input
              type="text" inputMode="numeric" value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              aria-invalid={!isCostValid}
              className="w-20 bg-transparent font-mono text-white outline-none"
            />
            <span className="font-mono text-[11px] text-slate-400">/ KL</span>
            <button type="button" onClick={() => setCostInput("3200")} className="ml-1 rounded-md border border-white/[0.1] bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] text-sky-200 transition hover:border-sky-400/50 hover:text-white">Reset</button>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/[0.08] text-[10px] font-medium uppercase tracking-wider text-slate-400">
              <tr>
                <th className="py-2.5 pr-4">Park (OSM)</th>
                <th className="px-3 py-2.5"><button type="button" onClick={() => toggleSort("areaHa")} className="inline-flex items-center gap-1 hover:text-white">Area <ArrowUpDown className="h-3 w-3" /></button></th>
                <th className="px-3 py-2.5"><button type="button" onClick={() => toggleSort("zonesServed")} className="inline-flex items-center gap-1 hover:text-white">Zones <ArrowUpDown className="h-3 w-3" /></button></th>
                <th className="px-3 py-2.5"><button type="button" onClick={() => toggleSort("capacityKl")} className="inline-flex items-center gap-1 hover:text-white">Detention <ArrowUpDown className="h-3 w-3" /></button></th>
                <th className="px-3 py-2.5"><button type="button" onClick={() => toggleSort("estCapexLakhs")} className="inline-flex items-center gap-1 hover:text-white">Est. CapEx <ArrowUpDown className="h-3 w-3" /></button></th>
                <th className="py-2.5 pl-3 text-right">Map</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A2535]">
              {topParks.map((p) => (
                <tr key={p.parkName} className="transition hover:bg-white/[0.025]">
                  <td className="py-3 pr-4 font-medium text-white">{p.parkName}</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-slate-300">{p.areaHa} ha</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-slate-300">{p.zonesServed}</td>
                  <td className="px-3 py-3 font-mono font-semibold tabular-nums text-[#5BB4F8]">{p.capacityKl.toLocaleString()} KL</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-slate-200">{p.estCapexLakhs >= 0 ? `₹${p.estCapexLakhs} L` : "—"}</td>
                  <td className="py-3 pl-3 text-right">
                    <Link
                      href={`/map?zone=${encodeURIComponent(p.sampleZoneId)}&rain=${rain}&yr=${stressYr}&nbs=${nbsPct}&park=1`}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white"
                    >
                      Inspect <ArrowRight className="h-3 w-3" />
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export default function AnalyticsRoiPageWithSuspense() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#04070D] font-mono text-xs text-slate-400">
          Loading Park Relief &amp; Impact…
        </div>
      }
    >
      <AnalyticsRoiPage />
    </Suspense>
  );
}
