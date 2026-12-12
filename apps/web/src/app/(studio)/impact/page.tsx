"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpDown, ArrowUpRight, BarChart3, IndianRupee, Trees } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { CatchmentSummary, ProjectionYear, ZoneProperties } from "@/lib/types";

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
  catchment_slug: "barapullah",
  workspace_id: "default",
  total_hexes: 716,
  critical_count: 66,
  high_count: 164,
  moderate_count: 281,
  low_count: 205,
  mean_wsi: 0.62,
  mean_ips: 0.54,
  mean_wsi_delta: 0.0,
  storm_return_period: "5yr",
  rainfall_mm_hr: 60,
  projection_years: 0,
  nbs_impervious_reduction_pct: 0,
  park_detention_enabled: false,
};

const SEED_STRESS_SUMMARY: CatchmentSummary = {
  ...SEED_BASE_SUMMARY,
  critical_count: 89,
  high_count: 171,
  mean_wsi: 0.66,
  projection_years: 5,
};

const SEED_NBS_SUMMARY: CatchmentSummary = {
  ...SEED_BASE_SUMMARY,
  critical_count: 38,
  high_count: 129,
  mean_wsi: 0.57,
  projection_years: 5,
  nbs_impervious_reduction_pct: 25,
  park_detention_enabled: true,
};

function AnalyticsRoiPage() {
  const { rain, setRain, yr: stressYr, setYr: setStressYr, nbsPct, setNbsPct, parkDetention, setParkDetention } = useScenarioParams({ yr: 5, nbs: 25 });
  const [costInput, setCostInput] = useState("3200");
  const parsedCost = Number(costInput);
  const isCostValid = costInput.trim() !== "" && Number.isFinite(parsedCost) && parsedCost >= 500 && parsedCost <= 50000;
  const bioswaleCostPerM3 = isCostValid ? parsedCost : null;

  const [baseSummary, setBaseSummary] = useState<CatchmentSummary | null>(SEED_BASE_SUMMARY);
  const [stressSummary, setStressSummary] = useState<CatchmentSummary | null>(SEED_STRESS_SUMMARY);
  const [nbsSummary, setNbsSummary] = useState<CatchmentSummary | null>(SEED_NBS_SUMMARY);
  const [zones, setZones] = useState<ZoneProperties[]>([]);
  const [sortBy, setSortBy] = useState<"capacityKl" | "areaHa" | "zonesServed" | "estCapexLakhs">("capacityKl");
  const [sortAsc, setSortAsc] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);

  const toggleSort = (col: "capacityKl" | "areaHa" | "zonesServed" | "estCapexLakhs") => {
    if (sortBy === col) setSortAsc((v) => !v);
    else {
      setSortBy(col);
      setSortAsc(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      simulateOrganicZones(
        "barapullah",
        { rainfall_mm_hr: rain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
        controller.signal
      ),
      simulateOrganicZones(
        "barapullah",
        { rainfall_mm_hr: rain, projection_years: stressYr, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
        controller.signal
      ),
      simulateOrganicZones(
        "barapullah",
        { rainfall_mm_hr: rain, projection_years: stressYr, nbs_impervious_reduction_pct: nbsPct, park_detention_enabled: parkDetention },
        controller.signal
      ),
    ])
      .then(([b, s, n]) => {
        setBaseSummary(b.summary);
        setStressSummary(s.summary);
        setNbsSummary(n.summary);
        setZones(s.zones_geojson.features.map((f) => f.properties));
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [rain, stressYr, nbsPct, parkDetention]);

  const topParks = useMemo<ParkRoiRow[]>(() => {
    const map = new Map<string, { areaSqm: number; capKl: number; zones: number; sampleZoneId: string }>();
    const EXCLUDED_NAMES = new Set(["none mapped", "public park", "unnamed park"]);
    for (const z of zones) {
      const pname = (z.park_name || "").trim();
      const lower = pname.toLowerCase();
      if (!pname || EXCLUDED_NAMES.has(lower) || lower.includes("river") || lower.includes("yamuna") || lower.includes("nallah") || lower.includes("nala") || lower.includes("drain") || lower.includes("floodplain")) continue;
      if (z.park_capacity_kl <= 0 || z.nearest_park_m > 350) continue;
      const prev = map.get(pname);
      if (prev) {
        prev.zones += 1;
      } else {
        map.set(z.park_name, {
          areaSqm: z.park_area_sqm,
          capKl: z.park_capacity_kl,
          zones: 1,
          sampleZoneId: z.zone_id,
        });
      }
    }
    return [...map.entries()]
      .map(([parkName, info]) => {
        const estCapexInr = bioswaleCostPerM3 !== null ? info.capKl * bioswaleCostPerM3 : 0;
        return {
          parkName,
          areaHa: Number((info.areaSqm / 10000).toFixed(2)),
          capacityKl: info.capKl,
          zonesServed: info.zones,
          estCapexLakhs: bioswaleCostPerM3 !== null ? Number((estCapexInr / 100000).toFixed(1)) : -1,
          inrPerKl: bioswaleCostPerM3 ?? 0,
          sampleZoneId: info.sampleZoneId,
        };
      })
      .sort((a, b) => b.capacityKl - a.capacityKl)
      .slice(0, 12)
      .sort((a, b) => (sortAsc ? a[sortBy] - b[sortBy] : b[sortBy] - a[sortBy]));
  }, [zones, bioswaleCostPerM3, sortBy, sortAsc]);

  const totalDetentionKl = useMemo(
    () => Math.round(topParks.reduce((acc, p) => acc + p.capacityKl, 0)),
    [topParks]
  );

  const maxParkKl = useMemo(
    () => Math.max(1, ...topParks.map((p) => p.capacityKl)),
    [topParks]
  );

  const stressCritDelta = (stressSummary?.critical_count ?? 0) - (baseSummary?.critical_count ?? 0);
  const nbsCritDelta = (nbsSummary?.critical_count ?? 0) - (stressSummary?.critical_count ?? 0);
  const nbsRiskDelta = Math.round(((nbsSummary?.mean_wsi ?? 0) - (stressSummary?.mean_wsi ?? 0)) * 100);

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#22D3EE]">
          Scenario &amp; Relief Comparison
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Park Relief &amp; Scenario Impact</h1>
        <p className="mt-1 text-xs text-slate-400">
          Compare Baseline vs. What-If Urban Stress vs. Green Relief (NbS), and rank South Delhi parks by screening stormwater detention capacity.
        </p>
      </div>

      {/* Unified Segmented Control Bar (Zero Native Dropdowns) */}
      <div className="mt-5 flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.08] bg-[#0B111B] p-3">
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Rain</span>
          <div className="flex rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 font-mono text-[11px]">
            {[40, 60, 100, 140].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setRain(v)}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  rain === v ? "bg-[#22D3EE] text-[#06131A]" : "text-slate-400 hover:text-white"
                }`}
              >
                {v}mm
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Stress</span>
          <div className="flex rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 font-mono text-[11px]">
            {([0, 2, 5, 10] as ProjectionYear[]).map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setStressYr(y)}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  stressYr === y ? "bg-rose-500/85 text-white" : "text-slate-400 hover:text-white"
                }`}
              >
                {y === 0 ? "Now" : `+${y}Y`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">Green Relief</span>
          <div className="flex rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 font-mono text-[11px]">
            {[0, 15, 25, 35].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => setNbsPct(pct)}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  nbsPct === pct ? "bg-emerald-400 text-[#06131A]" : "text-slate-400 hover:text-white"
                }`}
              >
                {pct === 0 ? "0%" : `-${pct}%`}
              </button>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setParkDetention((v) => !v)}
          className={`ml-auto flex items-center gap-2 rounded-xl border px-3 py-1.5 font-mono text-xs font-semibold transition ${
            parkDetention
              ? "border-emerald-400/50 bg-emerald-500/15 text-emerald-300"
              : "border-white/10 bg-[#070B12] text-slate-400 hover:text-white"
          }`}
        >
          <span className={`h-2 w-2 rounded-full ${parkDetention ? "bg-emerald-400 shadow-[0_0_8px_#34d399]" : "bg-slate-600"}`} />
          Park Detention: {parkDetention ? "ON" : "OFF"}
        </button>
      </div>

      {/* 3-Column Scenario Comparison with Live Delta Badges */}
      <div className="mt-5 grid gap-4 md:grid-cols-3">
        {[
          {
            step: "01",
            title: "Baseline (Now)",
            sub: `${rain} mm/hr · No intervention`,
            data: baseSummary,
            border: "border-white/10",
            accent: "bg-slate-400",
            badge: null as null | { text: string; tone: "rose" | "emerald" | "neutral"; up: boolean },
          },
          {
            step: "02",
            title: stressYr === 0 ? "Baseline (0 Yr)" : `+${stressYr} Yr Stress (What-If)`,
            sub: `${rain} mm/hr · Unmitigated stress`,
            data: stressSummary,
            border: "border-rose-500/35",
            accent: "bg-rose-400",
            badge: !loading && stressCritDelta !== 0
              ? { text: `${stressCritDelta > 0 ? "+" : ""}${stressCritDelta} Critical`, tone: stressCritDelta > 0 ? ("rose" as const) : ("emerald" as const), up: stressCritDelta > 0 }
              : null,
          },
          {
            step: "03",
            title: stressYr === 0 ? "Baseline + Green Relief" : `+${stressYr} Yr + Green Relief`,
            sub: `-${nbsPct}% paved${parkDetention ? " + park detention" : " (parks off)"}`,
            data: nbsSummary,
            border: "border-[#22D3EE]/45",
            accent: "bg-[#22D3EE]",
            badge: !loading && (nbsCritDelta !== 0 || nbsRiskDelta !== 0)
              ? { text: `${nbsCritDelta} Critical · ${nbsRiskDelta > 0 ? "+" : ""}${nbsRiskDelta}% Risk`, tone: nbsCritDelta <= 0 ? ("emerald" as const) : ("rose" as const), up: nbsCritDelta > 0 }
              : null,
          },
        ].map((card) => {
          const avgPct = card.data ? Math.round(card.data.mean_wsi * 100) : 0;
          return (
            <div key={card.step} className={`rounded-2xl border ${card.border} bg-[#0B111B] p-5`}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[10px] font-bold text-slate-500">{card.step}</span>
                    <p className="text-xs font-bold text-white">{card.title}</p>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">{card.sub}</p>
                </div>
                {card.badge && (
                  <span
                    className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-bold ${
                      card.badge.tone === "emerald"
                        ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                        : "border-rose-400/40 bg-rose-500/15 text-rose-300"
                    }`}
                  >
                    {card.badge.up ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                    {card.badge.text}
                  </span>
                )}
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 font-mono">
                <div className="rounded-xl border border-white/[0.06] bg-[#070B12] p-2.5">
                  <p className="font-sans text-[10px] text-slate-400">Critical</p>
                  <p className="mt-0.5 text-xl font-bold text-rose-400">{loading ? "…" : (card.data?.critical_count ?? "—")}</p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#070B12] p-2.5">
                  <p className="font-sans text-[10px] text-slate-400">High</p>
                  <p className="mt-0.5 text-xl font-bold text-orange-400">{loading ? "…" : (card.data?.high_count ?? "—")}</p>
                </div>
                <div className="rounded-xl border border-white/[0.06] bg-[#070B12] p-2.5">
                  <p className="font-sans text-[10px] text-slate-400">Avg Risk</p>
                  <p className="mt-0.5 text-xl font-bold text-[#22D3EE]">{loading ? "…" : `${avgPct}%`}</p>
                </div>
              </div>

              <div className="mt-3.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className={`h-full rounded-full transition-all duration-300 ${card.accent}`} style={{ width: `${Math.min(100, Math.max(4, avgPct))}%` }} />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Editable Screening Cost Parameter + Park Detention ROI Table */}
      <div className="mt-6 rounded-2xl border border-white/10 bg-[#0B111B] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#22D3EE]/30 bg-[#22D3EE]/10">
              <Trees className="h-4 w-4 text-[#22D3EE]" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                Top Green Park Detention Candidates (&le;350m From Flood Zones)
              </h2>
              <p className="text-[11px] text-slate-400">
                Assumes 15% of mapped park area retrofitted as a 30 cm shallow bioswale · Combined top-12 capacity:{" "}
                <strong className="font-mono text-[#22D3EE]">{totalDetentionKl.toLocaleString()} KL</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1">
            <div className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs ${isCostValid ? "border-white/10 bg-[#070B12]" : "border-rose-500/60 bg-rose-950/30"}`}>
              <IndianRupee className="h-3.5 w-3.5 text-[#22D3EE]" />
              <span className="text-slate-400">Bioswale Cost:</span>
              <input
                type="text"
                inputMode="numeric"
                value={costInput}
                onChange={(e) => setCostInput(e.target.value)}
                aria-invalid={!isCostValid}
                className="w-20 rounded-md border border-white/15 bg-[#0B111B] px-2 py-0.5 font-mono text-white outline-none focus:border-[#22D3EE]/60"
              />
              <span className="font-mono text-[11px] text-slate-400">/ KL</span>
              <button
                type="button"
                onClick={() => setCostInput("3200")}
                className="rounded-md border border-white/15 px-2 py-0.5 text-[10px] text-slate-300 transition hover:bg-white/10"
              >
                Reset
              </button>
            </div>
            {!isCostValid && (
              <p className="text-[10px] text-rose-400">Enter a valid unit cost between ₹500 and ₹50,000 / KL.</p>
            )}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-400">
              <tr className="border-b border-white/10">
                <th className="py-2.5 pr-4">Public Park (OSM)</th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort("areaHa")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "areaHa" ? "text-[#22D3EE]" : ""}`}>
                    Park Area <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort("zonesServed")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "zonesServed" ? "text-[#22D3EE]" : ""}`}>
                    Adjacent Zones <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort("capacityKl")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "capacityKl" ? "text-[#22D3EE]" : ""}`}>
                    Screening Detention <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="px-3 py-2.5">
                  <button type="button" onClick={() => toggleSort("estCapexLakhs")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "estCapexLakhs" ? "text-[#22D3EE]" : ""}`}>
                    Est. Cost <ArrowUpDown className="h-3 w-3" />
                  </button>
                </th>
                <th className="py-2.5 pl-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {topParks.map((p) => {
                const capPct = Math.max(6, Math.round((p.capacityKl / maxParkKl) * 100));
                return (
                  <tr key={p.parkName} className="transition hover:bg-white/[0.03]">
                    <td className="py-3 pr-4 font-semibold text-white">{p.parkName}</td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-300">{p.areaHa} ha</td>
                    <td className="px-3 py-3 font-mono tabular-nums text-cyan-300">
                      {p.zonesServed} {p.zonesServed === 1 ? "zone" : "zones"}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="w-24 font-mono font-bold tabular-nums text-[#22D3EE]">
                          {p.capacityKl.toLocaleString()} KL
                        </span>
                        <div className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-white/[0.07] sm:block">
                          <div className="h-full rounded-full bg-gradient-to-r from-[#22D3EE] to-emerald-400" style={{ width: `${capPct}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-slate-200">
                      {p.estCapexLakhs >= 0 ? `₹${p.estCapexLakhs} Lakh` : "—"}
                    </td>
                    <td className="py-3 pl-3 text-right">
                      <Link
                        href={`/map?zone=${encodeURIComponent(p.sampleZoneId)}&rain=${rain}&yr=${stressYr}&nbs=${nbsPct}&park=1`}
                        className="inline-flex items-center gap-1 rounded-full border border-[#22D3EE]/35 bg-[#22D3EE]/10 px-2.5 py-1 text-[11px] font-semibold text-[#22D3EE] transition hover:bg-[#22D3EE]/20"
                      >
                        View <ArrowRight className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-4 flex items-center gap-1.5 text-[11px] text-slate-500">
          <BarChart3 className="h-3.5 w-3.5" />
          Indicative screening CapEx only (editable unit cost). Detailed civil BoQ requires field survey and geotechnical soil infiltration testing.
        </p>
      </div>
    </div>
  );
}

export default function AnalyticsRoiPageWithSuspense() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#080B10] font-mono text-xs text-slate-400">
          Loading Park Relief &amp; Impact…
        </div>
      }
    >
      <AnalyticsRoiPage />
    </Suspense>
  );
}
