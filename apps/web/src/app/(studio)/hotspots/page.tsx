"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowUpDown, Download, ExternalLink, Search } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import { downloadFile, toCsv } from "@/lib/export";
import { useScenarioParams } from "@/lib/useScenarioParams";
import type { CatchmentSummary, ProjectionYear, RiskTier, ZoneFeatureCollection, ZoneProperties } from "@/lib/types";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { useCatchment } from "@/lib/catchment-context";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { AnimatedNumber, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";

type SortKey = "ips_score" | "wsi_score" | "est_ponding_cm" | "rain_to_flood_mm" | "nearest_drain_m" | "park_offset_pct";

const TIER_TEXT: Record<RiskTier, string> = {
  Critical: "text-rose-400 border-rose-400/30 bg-rose-500/10",
  High: "text-amber-300 border-amber-400/30 bg-amber-500/10",
  Moderate: "text-[#5BB4F8] border-[#5BB4F8]/30 bg-[#5BB4F8]/10",
  Low: "text-emerald-400 border-emerald-400/30 bg-emerald-500/10",
};

function HotspotsRegisterPage() {
  const { slug, activeCatchment } = useCatchment();
  const { rain, setRain, yr, setYr } = useScenarioParams();
  const requestRain = useDebouncedValue(rain);
  const requestYr = useDebouncedValue(yr);
  const [zonesFc, setZonesFc] = useState<ZoneFeatureCollection | null>(null);
  const [zoneSummary, setZoneSummary] = useState<CatchmentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [tierFilter, setTierFilter] = useState<"ALL" | RiskTier>("ALL");
  const [underpassOnly, setUnderpassOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>("ips_score");
  const [sortAsc, setSortAsc] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 25;

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    simulateOrganicZones(
      slug,
      {
        rainfall_mm_hr: requestRain,
        projection_years: requestYr,
        nbs_impervious_reduction_pct: 0,
        park_detention_enabled: false,
        include_below_cutoff_zones: true,
      },
      controller.signal
    )
      .then((res) => { setZonesFc(res.zones_geojson); setZoneSummary(res.summary); })
      .catch((err: Error) => { if (err.name !== "AbortError") setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [slug, requestRain, requestYr]);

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

  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const visibleRows = rows.slice(page * pageSize, (page + 1) * pageSize);

  useEffect(() => {
    setPage(0);
  }, [search, tierFilter, underpassOnly, sortBy, sortAsc, requestRain, requestYr]);

  useEffect(() => {
    setPage((current) => Math.min(current, pageCount - 1));
  }, [pageCount]);

  const kpis = useMemo(() => {
    let critical = 0;
    let high = 0;
    let underpasses = 0;
    const hotspotIds = new Set<string>();
    const allFeatures = zonesFc?.features ?? [];
    for (const feat of allFeatures) {
      const r = feat.properties;
      hotspotIds.add(r.hotspot_id ?? r.zone_id);
      if (r.risk_tier === "Critical") critical += 1;
      else if (r.risk_tier === "High") high += 1;
      if (r.underpass_trap) underpasses += 1;
    }
    return { total: rows.length, allZones: allFeatures.length, hotspots: hotspotIds.size, critical, high, underpasses };
  }, [zonesFc, rows.length]);

  const toggleSort = (key: SortKey) => {
    if (sortBy === key) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(key === "rain_to_flood_mm");
    }
  };

  const ariaSortFor = (key: SortKey): "ascending" | "descending" | "none" => {
    if (sortBy !== key) return "none";
    return sortAsc ? "ascending" : "descending";
  };

  const handleExportCsv = () => {
    const flat = rows.map((z) => ({
      zone_id: z.zone_id,
      hotspot_id: z.hotspot_id ?? "",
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
    try {
      downloadFile(`${slug}_hotspots_${rain}mm_${yr}yr.csv`, toCsv(flat, zoneSummary?.data_attribution ?? "Source products could not be verified; consult the catchment provenance documentation."), "text/csv;charset=utf-8");
      setExportMessage("CSV export started.");
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : "Browser could not create the download."}`);
    }
  };

  const handleExportGeoJson = () => {
    if (!zonesFc) return;
    const ids = new Set(rows.map((r) => r.zone_id));
    const payload = {
      type: "FeatureCollection",
      metadata: {
        catchment: slug,
        rainfall_mm_hr: rain,
        stress_scenario_yr: yr,
        attribution: zoneSummary?.data_attribution ?? "Source products could not be verified; consult the catchment provenance documentation.",
      },
      features: zonesFc.features.filter((f) => ids.has(f.properties.zone_id)),
    };
    try {
      downloadFile(
        `${slug}_hotspots_${rain}mm_${yr}yr.geojson`,
        JSON.stringify(payload, null, 2),
        "application/geo+json"
      );
      setExportMessage("GeoJSON export started.");
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : "Browser could not create the download."}`);
    }
  };

  const handleExportChecklist = () => {
    const top = rows.slice(0, 25);
    const lines = [
      `# DrainScope Pre-Monsoon Field Checklist (${activeCatchment?.display_name ?? slug})`,
      `Scenario: ${rain} mm/hr · Horizon: ${yr === 0 ? "Now" : `+${yr}Y`} · Generated from ${rows.length.toLocaleString()} filtered zones`,
      "",
      "| # | Zone | Tier | Est. Depth | Onset | Nearest Drain | Underpass Dip | Park Relief | Coords |",
      "| :- | :--- | :--- | :---: | :---: | :--- | :---: | :---: | :--- |",
      ...top.map(
        (z, i) =>
          `| ${i + 1} | ${z.zone_id} | ${z.risk_tier} | ~${z.est_ponding_cm} cm | ${z.rain_to_flood_mm >= 150 ? ">150" : `≥${z.rain_to_flood_mm}`} mm/hr | ${z.nearest_drain_name} (${z.nearest_drain_m}m) | ${z.underpass_trap ? "Yes" : "No"} | ~${z.park_offset_pct}% | ${z.centroid_lat.toFixed(4)}, ${z.centroid_lng.toFixed(4)} |`,
      ),
      "",
      "## Action Tasks",
      ...top.map(
        (z) =>
          `- [ ] **${z.zone_id}** (${z.risk_tier}, ~${z.est_ponding_cm} cm) — Inspect grates & outfall at ${z.nearest_drain_name}${z.underpass_trap ? "; pre-stage mobile sump pump" : ""}.`,
      ),
    ];
    try {
      downloadFile(
        `${slug}_checklist_${rain}mm_${yr}yr.md`,
        lines.join("\n"),
        "text/markdown;charset=utf-8",
      );
      setExportMessage("Field work-order checklist downloaded.");
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : "Browser could not create the download."}`);
    }
  };

  return (
    <div className="mx-auto max-w-7xl px-6 py-10 sm:px-10">
      <PageHeader
        badge={`${activeCatchment?.display_name ?? slug} Register`}
        title="Waterlogging Hotspots"
        actions={
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <button
              type="button"
              onClick={handleExportChecklist}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-3.5 py-2 font-semibold text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/25 hover:text-white disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              Checklist .md
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-2 font-semibold text-emerald-200 transition hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-white disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              CSV ({rows.length.toLocaleString()})
            </button>
            <button type="button"
              onClick={handleExportGeoJson}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/45 bg-sky-500/18 px-3.5 py-2 font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/28 hover:text-white disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              GeoJSON
            </button>
          </div>
        }
      />
      {exportMessage && <p role={exportMessage.startsWith("Export failed:") ? "alert" : "status"} className={`mt-2 text-xs ${exportMessage.startsWith("Export failed:") ? "text-rose-300" : "text-emerald-300"}`}>{exportMessage}</p>}

      {/* 3D KPI Cards Strip */}
      <dl className="mt-5 grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
        <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
          <dt className="font-sans text-[11px] text-slate-400">Distinct Hotspots</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-white">
            {loading ? "—" : <AnimatedNumber value={kpis.hotspots} />}
          </dd>
          <dd className="text-[10px] text-slate-400">
            {loading ? "" : `${kpis.total.toLocaleString()} shown · ${kpis.allZones.toLocaleString()} total`}
          </dd>
        </SpotlightCard>
        <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
          <dt className="font-sans text-[11px] text-slate-400">Critical</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-rose-400">
            {loading ? "—" : <AnimatedNumber value={kpis.critical} />}
          </dd>
        </SpotlightCard>
        <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
          <dt className="font-sans text-[11px] text-slate-400">High</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-amber-300">
            {loading ? "—" : <AnimatedNumber value={kpis.high} />}
          </dd>
        </SpotlightCard>
        <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
          <dt className="font-sans text-[11px] text-slate-400">Underpass Traps</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums text-slate-200">
            {loading ? "—" : <AnimatedNumber value={kpis.underpasses} />}
          </dd>
        </SpotlightCard>
      </dl>

      {/* Filter & Scenario Bar */}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[260px] flex-1">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search zone, hotspot, drain, or park…"
            className="w-full rounded-xl border border-white/[0.1] bg-[#090F18]/90 py-2 pl-9 pr-3 text-xs text-white placeholder-slate-400 outline-none focus:border-sky-400"
          />
        </div>

        <SegmentedControl
          value={tierFilter}
          onChange={setTierFilter}
          layoutId="hotspots-tier-pill"
          ariaLabel="Filter hotspots by risk tier"
          options={(["ALL", "Critical", "High", "Moderate", "Low"] as const).map((t) => ({ value: t, label: t }))}
        />

        <button
          type="button"
          aria-pressed={underpassOnly}
          onClick={() => setUnderpassOnly((v) => !v)}
          className={`rounded-xl border px-3 py-1.5 text-[11px] font-semibold transition ${
            underpassOnly
              ? "border-rose-400/60 bg-rose-500/22 text-rose-100 shadow-[0_0_14px_rgba(244,63,94,0.2)]"
              : "border-rose-400/30 bg-rose-500/10 text-rose-200 hover:border-rose-400/50 hover:bg-rose-500/18"
          }`}
        >
          Underpass Dips
        </button>

        <SegmentedControl
          value={rain}
          onChange={setRain}
          layoutId="hotspots-rain-pill"
          ariaLabel="Rainfall preset mm per hour"
          options={(activeCatchment?.rainfall_presets_mm_hr ?? [25, 60, 100, 140]).map((v) => ({ value: v, label: `${v}mm` }))}
        />

        <SegmentedControl
          value={yr}
          onChange={setYr}
          layoutId="hotspots-yr-pill"
          ariaLabel="Climate stress horizon"
          options={([0, 2, 5, 10] as ProjectionYear[]).map((y) => ({ value: y, label: y === 0 ? "Now" : `+${y}Y` }))}
        />
      </div>

      {/* Table */}
      <div className="relative mt-5 overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#070B12]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_48px_-16px_rgba(0,0,0,0.65)] backdrop-blur-xl">
        <table className="w-full text-left text-xs">
          <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#090F1A]/95 text-[10px] font-medium uppercase tracking-wider text-slate-400 backdrop-blur-md">
            <tr>
              <th className="px-4 py-3">Zone</th>
              <th className="px-3 py-3">Tier</th>
              <th aria-sort={ariaSortFor("ips_score")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("ips_score")} className="inline-flex items-center gap-1 hover:text-white">
                  Priority <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th aria-sort={ariaSortFor("wsi_score")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("wsi_score")} className="inline-flex items-center gap-1 hover:text-white">
                  Susceptibility <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th aria-sort={ariaSortFor("est_ponding_cm")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("est_ponding_cm")} className="inline-flex items-center gap-1 hover:text-white">
                  Depth <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th aria-sort={ariaSortFor("rain_to_flood_mm")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("rain_to_flood_mm")} className="inline-flex items-center gap-1 hover:text-white">
                  Onset <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th aria-sort={ariaSortFor("nearest_drain_m")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("nearest_drain_m")} className="inline-flex items-center gap-1 hover:text-white">
                  Nearest Drain <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th aria-sort={ariaSortFor("park_offset_pct")} className="px-3 py-3">
                <button type="button" onClick={() => toggleSort("park_offset_pct")} className="inline-flex items-center gap-1 hover:text-white">
                  Park Relief <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-3 text-right">Map</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1A2535]">
            {error ? (
              <tr>
                <td colSpan={9} role="alert" className="px-4 py-10 text-center text-rose-300">
                  Could not load hotspot data: {error}
                </td>
              </tr>
            ) : loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={i} className="animate-pulse">
                  <td colSpan={9} className="px-4 py-3.5">
                    <div className="h-4 w-full rounded bg-slate-800/60" />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                  No zones match your current filters.
                </td>
              </tr>
            ) : (
              visibleRows.map((z) => (
                <tr key={z.zone_id} className="transition hover:bg-white/[0.025]">
                  <td className="px-4 py-3">
                    <Link
                      href={`/zone?id=${encodeURIComponent(z.zone_id)}&rain=${rain}&yr=${yr}`}
                      className="font-mono font-semibold text-white underline-offset-2 hover:text-sky-300 hover:underline"
                    >
                      {z.zone_id}
                    </Link>
                    <p className="font-mono text-[10px] text-[#7DD3FC]">{z.hotspot_id ?? "Hotspot group unavailable"}</p>
                    <p className="max-w-[300px] text-[11px] text-slate-400">{z.contour_band} band · {z.diagnosis_headline}</p>
                  </td>
                  <td className="px-3 py-3">
                    <span className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${TIER_TEXT[z.risk_tier]}`}>
                      {z.risk_tier}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-mono font-semibold tabular-nums text-white">
                    <div>{Math.round(z.ips_score * 100)}</div>
                    <div className="mt-1 h-1 w-12 overflow-hidden rounded-full bg-white/[0.07]">
                      <div className="h-full rounded-full bg-sky-400/80" style={{ width: `${Math.min(100, Math.round(z.ips_score * 100))}%` }} />
                    </div>
                  </td>
                  <td className="px-3 py-3 font-mono tabular-nums text-slate-200">{Math.round(z.wsi_score * 100)}</td>
                  <td className="px-3 py-3 font-mono tabular-nums text-rose-300">
                    <div>~{z.est_ponding_cm} cm</div>
                    <div className="mt-1 h-1 w-14 overflow-hidden rounded-full bg-white/[0.07]">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-sky-400 to-rose-400"
                        style={{ width: `${Math.min(100, Math.max(12, Math.round((z.est_ponding_cm / 50) * 100)))}%` }}
                      />
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono tabular-nums text-[#5BB4F8]">
                    {z.rain_to_flood_mm >= 150 ? ">150 mm/hr" : `≥${z.rain_to_flood_mm} mm/hr`}
                  </td>
                  <td className="px-3 py-3">
                    <p className="text-slate-200">{z.nearest_drain_name}</p>
                    <p className="font-mono text-[10px] tabular-nums text-slate-400">
                      {z.nearest_drain_m >= 2000
                        ? `${(z.nearest_drain_m / 1000).toFixed(1)} km (distant)`
                        : `${z.nearest_drain_m} m`}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <p className="max-w-[160px] truncate text-slate-200">{z.park_name === "water=pond" ? "Retention Pond" : z.park_name}</p>
                    <p className="font-mono text-[10px] tabular-nums text-emerald-400">~{z.park_offset_pct}% offset</p>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Link
                      href={`/map?zone=${encodeURIComponent(z.zone_id)}&rain=${rain}&yr=${yr}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white"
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
      <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
        <span>
          {rows.length === 0 ? "0 zones" : `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, rows.length)} of ${rows.length} zones`}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(0, current - 1))}
            disabled={page === 0}
            className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1 font-medium text-slate-200 transition hover:border-sky-400/45 hover:bg-sky-500/12 disabled:opacity-40"
          >
            Previous
          </button>
          <span className="font-mono text-sky-300">{page + 1} / {pageCount}</span>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
            disabled={page >= pageCount - 1}
            className="rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1 font-medium text-slate-200 transition hover:border-sky-400/45 hover:bg-sky-500/12 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}

export default function HotspotsRegisterPageWithSuspense() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#04070D] font-mono text-xs text-slate-400">
          Loading Hotspots Register…
        </div>
      }
    >
      <HotspotsRegisterPage />
    </Suspense>
  );
}
