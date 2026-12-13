"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpDown, IndianRupee } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { CatchmentSummary, ProjectionYear, ZoneProperties } from "@/lib/types";
import { useDebouncedValue } from "@/lib/useDebouncedValue";

interface ParkRoiRow {
  parkName: string;
  areaHa: number;
  capacityKl: number;
  zonesServed: number;
  estCapexLakhs: number;
  inrPerKl: number;
  sampleZoneId: string;
}

const SEED_BASE_SUMMARY: CatchmentSummary = {
  catchment_slug: "barapullah", workspace_id: "default", total_hexes: 716,
  critical_count: 66, high_count: 164, moderate_count: 281, low_count: 205,
  mean_wsi: 0.62, mean_ips: 0.54, mean_wsi_delta: 0.0, storm_return_period: "5yr",
  rainfall_mm_hr: 60, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false,
};

const SEED_STRESS_SUMMARY: CatchmentSummary = {
  ...SEED_BASE_SUMMARY, critical_count: 89, high_count: 171, mean_wsi: 0.66, projection_years: 5,
};

const SEED_NBS_SUMMARY: CatchmentSummary = {
  ...SEED_BASE_SUMMARY, critical_count: 38, high_count: 129, mean_wsi: 0.57,
  projection_years: 5, nbs_impervious_reduction_pct: 25, park_detention_enabled: true,
};

function AnalyticsRoiPage() {
  const { rain, setRain, yr: stressYr, setYr: setStressYr, nbsPct, setNbsPct, parkDetention, setParkDetention } = useScenarioParams({ yr: 5, nbs: 25 });
  const requestRain = useDebouncedValue(rain);
  const requestStressYr = useDebouncedValue(stressYr);
  const requestNbsPct = useDebouncedValue(nbsPct);
  const sensitivityNbsLow = Math.max(0, requestNbsPct - 10);
  const sensitivityNbsHigh = Math.min(35, requestNbsPct + 10);
  const sensitivityReductions = useMemo(
    () => [...new Set([sensitivityNbsLow, sensitivityNbsHigh])].filter((reductionPct) => reductionPct !== requestNbsPct),
    [sensitivityNbsLow, sensitivityNbsHigh, requestNbsPct],
  );
  const requestParkDetention = useDebouncedValue(parkDetention);
  const [costInput, setCostInput] = useState("3200");
  const parsedCost = Number(costInput);
  const isCostValid = costInput.trim() !== "" && Number.isFinite(parsedCost) && parsedCost >= 500 && parsedCost <= 50000;
  const bioswaleCostPerM3 = isCostValid ? parsedCost : null;

  const [baseSummary, setBaseSummary] = useState<CatchmentSummary | null>(SEED_BASE_SUMMARY);
  const [stressSummary, setStressSummary] = useState<CatchmentSummary | null>(SEED_STRESS_SUMMARY);
  const [nbsSummary, setNbsSummary] = useState<CatchmentSummary | null>(SEED_NBS_SUMMARY);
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
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      simulateOrganicZones("barapullah", { rainfall_mm_hr: requestRain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false }, controller.signal),
      simulateOrganicZones("barapullah", { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: 0, park_detention_enabled: false }, controller.signal),
      simulateOrganicZones("barapullah", { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: requestNbsPct, park_detention_enabled: requestParkDetention }, controller.signal),
      ...sensitivityReductions.map((reductionPct) =>
        simulateOrganicZones("barapullah", { rainfall_mm_hr: requestRain, projection_years: requestStressYr, nbs_impervious_reduction_pct: reductionPct, park_detention_enabled: requestParkDetention }, controller.signal),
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
  }, [requestRain, requestStressYr, requestNbsPct, requestParkDetention, sensitivityReductions]);

  const topParks = useMemo<ParkRoiRow[]>(() => {
    const map = new Map<string, { areaSqm: number; capKl: number; zones: number; sampleZoneId: string }>();
    const EXCLUDED_NAMES = new Set(["none mapped", "public park", "unnamed park"]);
    for (const z of zones) {
      const pname = (z.park_name || "").trim();
      const lower = pname.toLowerCase();
      if (!pname || EXCLUDED_NAMES.has(lower) || lower.includes("river") || lower.includes("yamuna") || lower.includes("nallah") || lower.includes("nala") || lower.includes("drain") || lower.includes("floodplain")) continue;
      if (z.park_capacity_kl <= 0 || z.nearest_park_m > 350) continue;
      const prev = map.get(pname);
      if (prev) prev.zones += 1;
      else map.set(z.park_name, { areaSqm: z.park_area_sqm, capKl: z.park_capacity_kl, zones: 1, sampleZoneId: z.zone_id });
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
    <div className="mx-auto max-w-6xl px-6 py-8">
      {error && (
        <div role="alert" className="mb-4 rounded-lg border border-rose-500/30 bg-rose-950/30 px-4 py-3 text-sm text-rose-200">
          Could not load scenario comparison: {error}
        </div>
      )}
      <div className="border-b border-[#223042] pb-6">
        <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#5BB4F8]">Scenario Comparison</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Park Relief &amp; Scenario Impact</h1>
        <p className="mt-1 text-xs text-slate-400">
          Compare baseline exposure, unmitigated growth stress, and green detention relief across mapped parks.
        </p>
      </div>

      {/* Controls */}
      <div className="mt-5 flex flex-wrap items-center gap-4 border-b border-[#223042] pb-5">
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-500">Rain</span>
          <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 font-mono text-[11px]">
            {[40, 60, 100, 140].map((v) => (
              <button key={v} type="button" onClick={() => setRain(v)} className={`rounded px-2.5 py-1 ${rain === v ? "bg-[#192436] font-semibold text-[#5BB4F8]" : "text-slate-400 hover:text-white"}`}>
                {v}mm
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-500">Horizon</span>
          <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 font-mono text-[11px]">
            {([0, 2, 5, 10] as ProjectionYear[]).map((y) => (
              <button key={y} type="button" onClick={() => setStressYr(y)} className={`rounded px-2.5 py-1 ${stressYr === y ? "bg-[#192436] font-semibold text-white" : "text-slate-400 hover:text-white"}`}>
                {y === 0 ? "Now" : `+${y}Y`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="font-mono text-[10px] uppercase text-slate-500">Relief</span>
          <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 font-mono text-[11px]">
            {[0, 15, 25, 35].map((pct) => (
              <button key={pct} type="button" onClick={() => setNbsPct(pct)} className={`rounded px-2.5 py-1 ${nbsPct === pct ? "bg-[#192436] font-semibold text-emerald-400" : "text-slate-400 hover:text-white"}`}>
                {pct === 0 ? "0%" : `-${pct}%`}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setParkDetention((v) => !v)}
          className={`ml-auto rounded-md border px-3 py-1.5 font-mono text-xs transition ${
            parkDetention ? "border-emerald-400/40 bg-emerald-500/10 text-emerald-300" : "border-[#223042] bg-[#101722] text-slate-400 hover:text-white"
          }`}
        >
          Parks: {parkDetention ? "ON" : "OFF"}
        </button>
      </div>

      {/* 3 Scenario Comparison Columns */}
      <div className="mt-6 grid divide-y divide-[#223042] rounded-xl border border-[#223042] bg-[#101722] md:grid-cols-3 md:divide-x md:divide-y-0">
        {[
          {
            step: "01",
            title: "Baseline",
            sub: `${rain} mm/hr · Current`,
            data: baseSummary,
            delta: null as string | null,
            deltaTone: "",
          },
          {
            step: "02",
            title: stressYr === 0 ? "Baseline (0 Yr)" : `+${stressYr} Yr Stress`,
            sub: `${rain} mm/hr · Unmitigated`,
            data: stressSummary,
            delta: !loading && stressCritDelta !== 0 ? `${stressCritDelta > 0 ? "+" : ""}${stressCritDelta} Critical` : null,
            deltaTone: stressCritDelta > 0 ? "text-rose-400" : "text-emerald-400",
          },
          {
            step: "03",
            title: stressYr === 0 ? "Baseline + NbS" : `+${stressYr} Yr + NbS`,
            sub: `-${nbsPct}% paved${parkDetention ? " + parks" : ""}`,
            data: nbsSummary,
            delta: !loading && (nbsCritDelta !== 0 || nbsRiskDelta !== 0) ? `${nbsCritDelta} Crit · ${nbsRiskDelta > 0 ? "+" : ""}${nbsRiskDelta}%` : null,
            deltaTone: nbsCritDelta <= 0 ? "text-emerald-400" : "text-rose-400",
          },
        ].map((c) => (
          <div key={c.step} className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <div>
                <span className="font-mono text-[10px] text-slate-500">{c.step} · </span>
                <span className="text-xs font-semibold text-white">{c.title}</span>
                <p className="mt-0.5 text-[11px] text-slate-400">{c.sub}</p>
              </div>
              {c.delta && <span className={`font-mono text-[11px] font-semibold ${c.deltaTone}`}>{c.delta}</span>}
            </div>
            <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-3.5 font-mono">
              <div>
                <p className="font-sans text-[10px] text-slate-400">Critical</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-rose-400">{c.data?.critical_count ?? "—"}</p>
              </div>
              <div>
                <p className="font-sans text-[10px] text-slate-400">High</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-amber-300">{c.data?.high_count ?? "—"}</p>
              </div>
              <div>
                <p className="font-sans text-[10px] text-slate-400">Mean WSI</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-[#5BB4F8]">{c.data ? `${Math.round(c.data.mean_wsi * 100)}%` : "—"}</p>
              </div>
            </div>
          </div>
        ))}
      </div>

      <section aria-label="NbS assumption sensitivity" className="mt-3 rounded-lg border border-[#223042] bg-[#101722] px-4 py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xs font-semibold text-white">NbS assumption sensitivity</h2>
          <p className="font-mono text-[10px] text-slate-400">Impervious reduction {sensitivityNbsLow}–{sensitivityNbsHigh}% · selected {requestNbsPct}%</p>
        </div>
        <p className="mt-1 text-[11px] text-slate-400">
          Holding rainfall, horizon, and park setting fixed, {error ? "sensitivity results are unavailable." : loading || sensitivityCritical.length === 0 ? "the modeled range is loading…" : `the modeled range is ${Math.min(...sensitivityCritical)}–${Math.max(...sensitivityCritical)} critical zones and ${Math.round(Math.min(...sensitivityMeanWsi) * 100)}–${Math.round(Math.max(...sensitivityMeanWsi) * 100)}% mean WSI.`} This is a scenario sensitivity range, not a confidence interval.
        </p>
      </section>

      {/* Park Detention Table */}
      <div className="mt-6 rounded-xl border border-[#223042] bg-[#101722] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#223042] pb-4">
          <div>
            <h2 className="text-sm font-semibold text-white">Adjacent Park Detention Candidates (&le;350m)</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              15% park area at 30 cm depth · Top-12 total: <span className="font-mono font-semibold text-[#5BB4F8]">{totalDetentionKl.toLocaleString()} KL</span>
            </p>
          </div>

          <div className={`flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs ${isCostValid ? "border-[#223042] bg-[#0B1017]" : "border-rose-500/60 bg-rose-950/30"}`}>
            <IndianRupee className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-slate-400">Unit Cost:</span>
            <input
              type="text" inputMode="numeric" value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              aria-invalid={!isCostValid}
              className="w-20 bg-transparent font-mono text-white outline-none"
            />
            <span className="font-mono text-[11px] text-slate-500">/ KL</span>
            <button type="button" onClick={() => setCostInput("3200")} className="ml-1 font-mono text-[10px] text-slate-400 hover:text-white">Reset</button>
          </div>
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#223042] text-[10px] font-medium uppercase tracking-wider text-slate-400">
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
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7DD3FC] hover:text-white"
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
        <div className="flex h-screen w-full items-center justify-center bg-[#0B1017] font-mono text-xs text-slate-400">
          Loading Park Relief &amp; Impact…
        </div>
      }
    >
      <AnalyticsRoiPage />
    </Suspense>
  );
}
