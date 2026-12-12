"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Download, ExternalLink, Filter, Search } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { downloadFile, toCsv } from "@/lib/export";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { ProjectionYear, RiskTier, ZoneFeatureCollection, ZoneProperties } from "@/lib/types";

type SortKey = "ips_score" | "wsi_score" | "est_ponding_cm" | "rain_to_flood_mm" | "nearest_drain_m" | "park_offset_pct";

const TIER_PILL: Record<RiskTier, string> = {
  Critical: "border-rose-400/50 bg-rose-500/20 text-rose-300",
  High: "border-orange-400/50 bg-orange-500/20 text-orange-300",
  Moderate: "border-cyan-400/50 bg-cyan-500/20 text-cyan-200",
  Low: "border-emerald-400/50 bg-emerald-500/20 text-emerald-300",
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
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#22D3EE]">
            Priority Zones
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Barapullah Waterlogging Hotspots</h1>
          <p className="mt-1 text-xs text-slate-400">
            Rank all 30m screening pockets (±30m), filter by severity or underpass dips, and jump straight to any zone on the map.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleExportCsv}
            disabled={rows.length === 0}
            className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.05] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:border-[#22D3EE]/45 hover:bg-white/10 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5 text-[#22D3EE]" />
            Export CSV ({rows.length})
          </button>
          <button
            onClick={handleExportGeoJson}
            disabled={rows.length === 0}
            className="flex items-center gap-1.5 rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-4 py-2 text-xs font-semibold text-[#22D3EE] transition hover:bg-[#22D3EE]/20 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export GeoJSON
          </button>
        </div>
      </div>

      {/* Live KPI Summary Strip */}
      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/[0.08] border-t-2 border-t-[#22D3EE]/70 bg-[#0B111B] p-3.5">
          <p className="text-[10px] text-slate-400">Matching Zones</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-white">{loading ? "…" : kpis.total}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] border-t-2 border-t-rose-500/70 bg-[#0B111B] p-3.5">
          <p className="text-[10px] text-slate-400">Critical Tier</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-rose-400">{loading ? "…" : kpis.critical}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] border-t-2 border-t-orange-400/70 bg-[#0B111B] p-3.5">
          <p className="text-[10px] text-slate-400">High Tier</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-orange-400">{loading ? "…" : kpis.high}</p>
        </div>
        <div className="rounded-2xl border border-white/[0.08] border-t-2 border-t-amber-400/70 bg-[#0B111B] p-3.5">
          <p className="text-[10px] text-slate-400">Underpass Traps</p>
          <p className="mt-1 font-mono text-xl font-bold tabular-nums text-amber-300">{loading ? "…" : kpis.underpasses}</p>
        </div>
      </div>

      {/* Unified Filter & Segmented Scenario Bar (Zero Native Dropdowns) */}
      <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border border-white/[0.08] bg-[#0B111B] p-3.5">
        <div className="relative min-w-[210px] flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search zone ID, drain, park, or diagnosis…"
            className="w-full rounded-xl border border-white/10 bg-[#070B12] py-2 pl-9 pr-3 text-xs text-white placeholder-slate-500 outline-none focus:border-[#22D3EE]/50"
          />
        </div>

        <div className="flex items-center gap-1 rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 text-xs">
          <Filter className="ml-2 mr-1 h-3.5 w-3.5 text-slate-500" />
          {(["ALL", "Critical", "High", "Moderate"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTierFilter(t)}
              className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                tierFilter === t ? "bg-[#22D3EE] text-[#061018]" : "text-slate-400 hover:text-white"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <button
          onClick={() => setUnderpassOnly((v) => !v)}
          className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition ${
            underpassOnly
              ? "border-rose-400/60 bg-rose-500/20 text-rose-200"
              : "border-white/10 bg-[#070B12] text-slate-400 hover:text-white"
          }`}
        >
          Underpass Dips
        </button>

        <div className="flex rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 font-mono text-[11px]">
          {[25, 60, 100, 140].map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setRain(v)}
              className={`rounded-lg px-2 py-1 font-semibold transition ${
                rain === v ? "bg-[#22D3EE] text-[#061018]" : "text-slate-400 hover:text-white"
              }`}
            >
              {v}mm
            </button>
          ))}
        </div>

        <div className="flex rounded-xl border border-white/[0.06] bg-[#070B12] p-0.5 font-mono text-[11px]">
          {([0, 2, 5, 10] as ProjectionYear[]).map((y) => (
            <button
              key={y}
              type="button"
              onClick={() => setYr(y)}
              className={`rounded-lg px-2 py-1 font-semibold transition ${
                yr === y ? "bg-rose-500/85 text-white" : "text-slate-400 hover:text-white"
              }`}
            >
              {y === 0 ? "Now" : `+${y}Y`}
            </button>
          ))}
        </div>
      </div>

      {/* Data Table */}
      <div className="mt-5 overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#0B111B]">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-white/10 bg-white/[0.02] text-[10px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">Zone</th>
              <th className="px-3 py-3">Tier</th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("ips_score")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "ips_score" ? "text-[#22D3EE]" : ""}`}>
                  Priority <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("est_ponding_cm")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "est_ponding_cm" ? "text-[#22D3EE]" : ""}`}>
                  Depth <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("rain_to_flood_mm")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "rain_to_flood_mm" ? "text-[#22D3EE]" : ""}`}>
                  Floods At <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("nearest_drain_m")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "nearest_drain_m" ? "text-[#22D3EE]" : ""}`}>
                  Main Drain <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-3 py-3">
                <button onClick={() => toggleSort("park_offset_pct")} className={`inline-flex items-center gap-1 hover:text-white ${sortBy === "park_offset_pct" ? "text-[#22D3EE]" : ""}`}>
                  Park Relief <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/[0.06]">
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
              rows.map((z) => {
                const prio = Math.round(z.ips_score * 100);
                const prioBar =
                  prio >= 75 ? "bg-rose-400" : prio >= 55 ? "bg-orange-400" : "bg-[#22D3EE]";
                return (
                  <tr key={z.zone_id} className="transition hover:bg-white/[0.03]">
                    <td className="px-4 py-3">
                      <p className="font-mono font-bold text-white">{z.zone_id}</p>
                      <p className="max-w-[290px] text-[11px] leading-snug text-slate-400">{z.diagnosis_headline}</p>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[10px] font-semibold ${TIER_PILL[z.risk_tier]}`}>
                        {z.risk_tier}
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-center gap-2">
                        <span className="w-6 font-mono font-bold tabular-nums text-white">{prio}</span>
                        <div className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-white/[0.08] md:block">
                          <div className={`h-full rounded-full ${prioBar}`} style={{ width: `${Math.max(8, Math.min(100, prio))}%` }} />
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-rose-300">~{z.est_ponding_cm} cm</td>
                    <td className="px-3 py-3 font-mono tabular-nums text-[#22D3EE]">&ge;{z.rain_to_flood_mm} mm/hr</td>
                    <td className="px-3 py-3">
                      <p className="font-medium text-slate-200">{z.nearest_drain_name}</p>
                      <p className="font-mono text-[10px] text-cyan-300">{z.nearest_drain_m} m</p>
                    </td>
                    <td className="px-3 py-3">
                      <p className="max-w-[160px] truncate text-slate-200">{z.park_name}</p>
                      <p className="font-mono text-[10px] text-emerald-300">~{z.park_offset_pct}% offset</p>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/map?zone=${encodeURIComponent(z.zone_id)}&rain=${rain}&yr=${yr}`}
                        className="inline-flex items-center gap-1 rounded-full border border-[#22D3EE]/40 bg-[#22D3EE]/10 px-3 py-1 text-[11px] font-semibold text-[#22D3EE] transition hover:bg-[#22D3EE]/25"
                      >
                        Inspect
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    </td>
                  </tr>
                );
              })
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
        <div className="flex h-screen w-full items-center justify-center bg-[#080B10] font-mono text-xs text-slate-400">
          Loading Hotspots Register…
        </div>
      }
    >
      <HotspotsRegisterPage />
    </Suspense>
  );
}
