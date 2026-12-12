"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Download, ExternalLink, Search } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { downloadFile, toCsv } from "@/lib/export";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { ProjectionYear, RiskTier, ZoneFeatureCollection, ZoneProperties } from "@/lib/types";

type SortKey = "ips_score" | "wsi_score" | "est_ponding_cm" | "rain_to_flood_mm" | "nearest_drain_m" | "park_offset_pct";

const TIER_TEXT: Record<RiskTier, string> = {
  Critical: "text-rose-400 border-rose-400/30 bg-rose-500/10",
  High: "text-amber-300 border-amber-400/30 bg-amber-500/10",
  Moderate: "text-[#5BB4F8] border-[#5BB4F8]/30 bg-[#5BB4F8]/10",
  Low: "text-emerald-400 border-emerald-400/30 bg-emerald-500/10",
};

function HotspotsRegisterPage() {
  const { rain, setRain, yr, setYr } = useScenarioParams();
  const [zonesFc, setZonesFc] = useState<ZoneFeatureCollection | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<string>("ALL");
  const [underpassOnly, setUnderpassOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("ips_score");
  const [sortAsc, setSortAsc] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    simulateOrganicZones(
      "barapullah",
      { rainfall_mm_hr: rain, projection_years: yr, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
      controller.signal
    )
      .then((res) => setZonesFc(res.zones_geojson))
      .catch(() => {})
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, [rain, yr]);

  const rows = useMemo<ZoneProperties[]>(() => {
    if (!zonesFc) return [];
    const q = search.trim().toLowerCase();
    return zonesFc.features
      .map((f) => f.properties)
      .filter((z) => {
        if (tierFilter !== "ALL" && z.risk_tier !== tierFilter) return false;
        if (underpassOnly && !z.underpass_trap) return false;
        if (
          q &&
          !z.zone_id.toLowerCase().includes(q) &&
          !z.diagnosis_headline.toLowerCase().includes(q) &&
          !z.nearest_drain_name.toLowerCase().includes(q) &&
          !z.park_name.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => {
        const diff = a[sortBy] - b[sortBy];
        return sortAsc ? diff : -diff;
      });
  }, [zonesFc, search, tierFilter, underpassOnly, sortBy, sortAsc]);

  const kpis = useMemo(() => {
    let critical = 0;
    let high = 0;
    let underpasses = 0;
    for (const r of rows) {
      if (r.risk_tier === "Critical") critical += 1;
      else if (r.risk_tier === "High") high += 1;
      if (r.underpass_trap) underpasses += 1;
    }
    return { total: rows.length, critical, high, underpasses };
  }, [rows]);

  const seedKpis = !zonesFc && rain === 60 && yr === 0
    ? { total: 262, critical: 66, high: 164 }
    : null;

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(key === "rain_to_flood_mm");
    }
  };

  const handleExportCsv = () => {
    const flat = rows.map((z) => ({
      zone_id: z.zone_id,
      risk_tier: z.risk_tier,
      fix_first_ips: z.ips_score,
      susceptibility_wsi: z.wsi_score,
      area_ha: z.area_ha,
      est_ponding_cm: z.est_ponding_cm,
      rain_to_flood_mm_hr: z.rain_to_flood_mm,
      runoff_volume_kl: z.runoff_volume_kl,
      peak_flow_lps: z.peak_flow_lps ?? "SUPPRESSED_GT_50HA",
      concrete_pct: z.impervious_pct,
      nearest_osm_trunk_drain: z.nearest_drain_name,
      nearest_drain_m: z.nearest_drain_m,
      underpass_trap: z.underpass_trap,
      nbs_park: z.park_name,
      park_offset_pct: z.park_offset_pct,
      lat: z.centroid_lat,
      lng: z.centroid_lng,
    }));
    downloadFile(`barapullah_hotspots_${rain}mm_${yr}yr.csv`, toCsv(flat), "text/csv;charset=utf-8");
  };

  const handleExportGeoJson = () => {
    if (!zonesFc) return;
    const ids = new Set(rows.map((r) => r.zone_id));
    const payload = {
      type: "FeatureCollection",
      metadata: {
        catchment: "barapullah",
        rainfall_mm_hr: rain,
        stress_scenario_yr: yr,
        attribution: "Copernicus GLO-30 DEM | ESA WorldCover 10m (CC BY 4.0) | OpenStreetMap contributors (ODbL)",
      },
      features: zonesFc.features.filter((f) => ids.has(f.properties.zone_id)),
    };
    downloadFile(
      `barapullah_hotspots_${rain}mm_${yr}yr.geojson`,
      JSON.stringify(payload, null, 2),
      "application/geo+json"
    );
  };

  return (
    <div className="mx-auto max-w-7xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#223042] pb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#5BB4F8]">
            Barapullah Register · 716 Cells
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Waterlogging Hotspots</h1>
          <p className="mt-1 text-xs text-slate-400">
            Ranked 30m screening pockets (±30m tolerance), filterable by risk tier, road dips, and storm scenario.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <button
            onClick={handleExportCsv}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#101722] px-3.5 py-2 text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5 text-[#5BB4F8]" />
            CSV ({rows.length})
          </button>
          <button
            onClick={handleExportGeoJson}
            disabled={rows.length === 0}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#5BB4F8]/35 bg-[#5BB4F8]/10 px-3.5 py-2 text-[#7DD3FC] transition hover:border-[#5BB4F8] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            GeoJSON
          </button>
        </div>
      </div>

      {/* Hairline KPI Strip */}
      <dl className="grid grid-cols-2 divide-x divide-y divide-[#223042] border-b border-[#223042] font-mono sm:grid-cols-4 sm:divide-y-0">
        <div className="py-4 pr-4">
          <dt className="font-sans text-[11px] text-slate-400">Filtered Zones</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{loading ? (seedKpis ? seedKpis.total : "—") : kpis.total}</dd>
        </div>
        <div className="py-4 px-4">
          <dt className="font-sans text-[11px] text-slate-400">Critical</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-rose-400">{loading ? (seedKpis ? seedKpis.critical : "—") : kpis.critical}</dd>
        </div>
        <div className="py-4 px-4">
          <dt className="font-sans text-[11px] text-slate-400">High</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-amber-300">{loading ? (seedKpis ? seedKpis.high : "—") : kpis.high}</dd>
        </div>
        <div className="py-4 pl-4">
          <dt className="font-sans text-[11px] text-slate-400">Underpass Traps</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-200">{loading ? "—" : kpis.underpasses}</dd>
        </div>
      </dl>

      {/* Filter & Scenario Bar */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by zone ID, diagnosis, drain, or park…"
            className="w-full rounded-md border border-[#223042] bg-[#101722] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8]"
          />
        </div>

        <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 text-xs">
          {(["ALL", "Critical", "High", "Moderate"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTierFilter(t)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition ${
                tierFilter === t ? "bg-[#192436] text-[#5BB4F8]" : "text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <button
          onClick={() => setUnderpassOnly((v) => !v)}
          className={`rounded-md border px-3 py-1.5 text-[11px] font-medium transition ${
            underpassOnly
              ? "border-rose-400/50 bg-rose-500/15 text-rose-300"
              : "border-[#223042] bg-[#101722] text-slate-400 hover:text-white"
          }`}
        >
          Underpass Dips
        </button>

        <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 font-mono text-[11px]">
          {[25, 60, 100, 140].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setRain(v)}
              className={`rounded px-2 py-1 transition ${
                rain === v ? "bg-[#192436] font-semibold text-[#5BB4F8]" : "text-slate-400 hover:text-white"
              }`}
            >
              {v}mm
            </button>
          ))}
        </div>

        <div className="flex rounded-md border border-[#223042] bg-[#101722] p-0.5 font-mono text-[11px]">
          {([0, 2, 5, 10] as ProjectionYear[]).map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setYr(y)}
              className={`rounded px-2 py-1 transition ${
                yr === y ? "bg-[#192436] font-semibold text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {y === 0 ? "Now" : `+${y}Y`}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="mt-5 overflow-x-auto rounded-xl border border-[#223042] bg-[#101722]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-[#223042] text-[10px] font-medium uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Zone</th>
              <th className="px-3 py-3">Tier</th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("ips_score")} className="inline-flex items-center gap-1 hover:text-white">
                  Priority <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("est_ponding_cm")} className="inline-flex items-center gap-1 hover:text-white">
                  Depth <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("rain_to_flood_mm")} className="inline-flex items-center gap-1 hover:text-white">
                  Onset <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("nearest_drain_m")} className="inline-flex items-center gap-1 hover:text-white">
                  Nearest Drain <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("park_offset_pct")} className="inline-flex items-center gap-1 hover:text-white">
                  Park Relief <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3 text-right">Map</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1A2535]">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center font-mono text-slate-400">
                  Loading Barapullah zones…
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  No zones match your current filters.
                </td>
              </tr>
            ) : (
              rows.map((z) => (
                <tr key={z.zone_id} className="transition hover:bg-white/[0.025]">
                  <td className="px-4 py-3">
                    <p className="font-mono font-semibold text-white">{z.zone_id}</p>
                    <p className="max-w-[300px] text-[11px] text-slate-400">{z.diagnosis_headline}</p>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${TIER_TEXT[z.risk_tier]}`}>
                      {z.risk_tier}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono font-semibold tabular-nums text-white">{Math.round(z.ips_score * 100)}</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-rose-300">~{z.est_ponding_cm} cm</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-[#5BB4F8]">&ge;{z.rain_to_flood_mm} mm/hr</td>
                  <td className="px-3 py-3">
                    <p className="text-slate-200">{z.nearest_drain_name}</p>
                    <p className="font-mono text-[10px] tabular-nums text-slate-400">{z.nearest_drain_m} m</p>
                  </td>
                  <td className="px-3 py-3">
                    <p className="max-w-[160px] truncate text-slate-200">{z.park_name}</p>
                    <p className="font-mono text-[10px] tabular-nums text-emerald-400">~{z.park_offset_pct}% offset</p>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/map?zone=${encodeURIComponent(z.zone_id)}&rain=${rain}&yr=${yr}`}
                      className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7DD3FC] transition hover:text-white"
                    >
                      Inspect <ExternalLink className="h-3 w-3" />
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function HotspotsRegisterPageWithSuspense() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#0B1017] font-mono text-xs text-slate-400">
          Loading Hotspots Register…
        </div>
      }
    >
      <HotspotsRegisterPage />
    </Suspense>
  );
}
