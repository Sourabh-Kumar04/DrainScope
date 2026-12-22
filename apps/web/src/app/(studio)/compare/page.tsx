"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Download,
  GitCompareArrows,
  Loader2,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { compareScenarios, downloadCatchmentExport } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { CatchmentSummary, ProjectionYear, ScenarioCompareResponse, ScenarioZoneDiff } from "@/lib/types";
import { FadeIn, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { StudioRouteTabs } from "@/components/StudioRouteTabs";
import { Slider } from "@/components/ui/Slider";

const YEAR_OPTIONS: ProjectionYear[] = [0, 2, 5, 10];
const STORM_PRESETS = [
  { label: "Light", mm: 30 },
  { label: "Design", mm: 60 },
  { label: "Severe", mm: 100 },
  { label: "Extreme", mm: 130 },
];

function TierDistributionBar({ label, summary }: { label: string; summary: CatchmentSummary }) {
  const total = Math.max(1, summary.total_hexes);
  const segments = [
    { key: "Critical", count: summary.critical_count, cls: "bg-rose-500" },
    { key: "High", count: summary.high_count, cls: "bg-amber-400" },
    { key: "Moderate", count: summary.moderate_count, cls: "bg-sky-400" },
    { key: "Low", count: summary.low_count, cls: "bg-emerald-500/80" },
  ];
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-[11px]">
        <span className="font-mono uppercase tracking-wider text-slate-300">{label}</span>
        <span className="font-mono text-slate-400">
          Mean WSI <strong className="text-white">{summary.mean_wsi.toFixed(2)}</strong> · {summary.total_hexes.toLocaleString()} cells
        </span>
      </div>
      <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-900 ring-1 ring-white/10">
        {segments.map((seg) => {
          const pct = (seg.count / total) * 100;
          if (pct <= 0) return null;
          return (
            <div
              key={seg.key}
              style={{ width: `${pct}%` }}
              title={`${seg.key}: ${seg.count.toLocaleString()} (${pct.toFixed(1)}%)`}
              className={`${seg.cls} h-full transition-all duration-500`}
            />
          );
        })}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
        {segments.map((seg) => (
          <span key={seg.key} className="inline-flex items-center gap-1.5">
            <span className={`h-2 w-2 rounded-full ${seg.cls}`} />
            {seg.key}: <strong className="text-slate-200">{seg.count.toLocaleString()}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

export default function ComparePage() {
  const { slug } = useCatchment();
  const [baseRain, setBaseRain] = useState(60);
  const [baseYear, setBaseYear] = useState<ProjectionYear>(0);
  const [candRain, setCandRain] = useState(60);
  const [candYear, setCandYear] = useState<ProjectionYear>(5);
  const [candNbs, setCandNbs] = useState(20);
  const [candPark, setCandPark] = useState(true);
  const [candClog, setCandClog] = useState(0);

  const [result, setResult] = useState<ScenarioCompareResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const runComparison = async (
    bRain: number,
    bYr: ProjectionYear,
    cRain: number,
    cYr: ProjectionYear,
    cNbs: number,
    cPark: boolean,
    cClog: number,
  ) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const data = await compareScenarios(
        slug,
        {
          rainfall_mm_hr: bRain,
          projection_years: bYr,
          nbs_impervious_reduction_pct: 0,
          park_detention_enabled: false,
          drain_clog_pct: 0,
        },
        {
          rainfall_mm_hr: cRain,
          projection_years: cYr,
          nbs_impervious_reduction_pct: cNbs,
          park_detention_enabled: cPark,
          drain_clog_pct: cClog,
        },
        12,
        controller.signal,
      );
      if (!controller.signal.aborted) setResult(data);
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(err instanceof Error ? err.message : "Comparison failed.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  useEffect(() => {
    if (!slug) return;
    setResult(null);
    setError(null);
    void runComparison(60, 0, 60, 5, 20, true, 0);
    return () => {
      abortRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  const handleCompare = () => runComparison(baseRain, baseYear, candRain, candYear, candNbs, candPark, candClog);

  const handleExport = async (layer: "zones" | "underpasses", format: "csv" | "geojson") => {
    const key = `${layer}-${format}`;
    setExporting(key);
    setError(null);
    try {
      const blob = await downloadCatchmentExport(slug, layer, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `drainscope_${slug}_${layer}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setExporting(null);
    }
  };

  const zoneMapHref = (z: ScenarioZoneDiff) => {
    const qs = new URLSearchParams({
      rain: String(candRain),
      yr: String(candYear),
      nbs: String(candNbs),
      park: candPark ? "1" : "0",
      zone: z.zone_id,
    });
    if (z.lat != null && z.lng != null) {
      qs.set("lat", String(z.lat));
      qs.set("lng", String(z.lng));
      qs.set("label", z.zone_name);
    }
    return `/map?${qs.toString()}`;
  };

  const deltaTone = (val: number) =>
    val === 0 ? "text-slate-300" : val < 0 ? "text-emerald-400" : "text-rose-400";

  const maxAbsDelta = result
    ? Math.max(
        1,
        ...result.top_improved_zones.map((z) => Math.abs(z.delta_wsi)),
        ...result.top_worsened_zones.map((z) => Math.abs(z.delta_wsi)),
      )
    : 1;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <StudioRouteTabs />

      <PageHeader
        badge={
          <>
            <GitCompareArrows className="h-3 w-3" /> Scenario Diff Studio
          </>
        }
        title="Compare Scenarios"
        description="Measure modeled risk-tier shifts, mean WSI deltas, and top-impacted zones between two storm and intervention states."
        actions={
          <>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => handleExport("zones", "csv")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/90 bg-slate-900/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-400/60 hover:text-white disabled:opacity-50"
            >
              {exporting === "zones-csv" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
              ) : (
                <Download className="h-3.5 w-3.5 text-sky-400" />
              )}
              Zones CSV
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => handleExport("underpasses", "geojson")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/90 bg-slate-900/80 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-400/60 hover:text-white disabled:opacity-50"
            >
              {exporting === "underpasses-geojson" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" />
              ) : (
                <Download className="h-3.5 w-3.5 text-cyan-400" />
              )}
              Underpasses GeoJSON
            </button>
          </>
        }
      />

      <div className="grid gap-5 md:grid-cols-2">
        <SpotlightCard className="border-white/[0.08] bg-[#070C14]/90 p-5">
          <div className="mb-4 flex items-center justify-between border-b border-white/[0.06] pb-3">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-slate-200">
              <span className="h-2 w-2 rounded-full bg-sky-400" /> Scenario A · Baseline
            </span>
            <span className="rounded-md bg-sky-500/10 px-2 py-0.5 font-mono text-xs text-sky-300">
              {baseRain} mm/hr
            </span>
          </div>
          <div className="mb-3 flex flex-wrap gap-1.5">
            {STORM_PRESETS.map((p) => (
              <button
                key={p.mm}
                type="button"
                onClick={() => setBaseRain(p.mm)}
                className={`rounded-md px-2 py-1 font-mono text-[10px] transition ${
                  baseRain === p.mm
                    ? "border border-sky-400/50 bg-sky-500/20 text-sky-200"
                    : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
                }`}
              >
                {p.label} {p.mm}
              </button>
            ))}
          </div>
          <Slider
            ariaLabel="Baseline rainfall in mm/hr"
            min={10}
            max={150}
            step={5}
            value={baseRain}
            onValueChange={setBaseRain}
          />
          <div className="mt-4 flex items-center justify-between gap-2">
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Horizon</span>
            <SegmentedControl
              value={baseYear}
              onChange={setBaseYear}
              size="xs"
              layoutId="compare-base-yr"
              ariaLabel="Baseline projection horizon"
              options={YEAR_OPTIONS.map((yr) => ({ value: yr, label: yr === 0 ? "Now" : `+${yr}Y` }))}
            />
          </div>
        </SpotlightCard>

        <SpotlightCard
          spotlightColor="rgba(52, 211, 153, 0.14)"
          className="border-emerald-500/20 bg-[#070C14]/90 p-5"
        >
          <div className="mb-4 flex items-center justify-between border-b border-white/[0.06] pb-3">
            <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> Scenario B · Candidate
            </span>
            <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 font-mono text-xs text-emerald-300">
              {candRain} mm/hr · -{candNbs}% NbS{candClog > 0 ? ` · ${candClog}% clog` : ""}
            </span>
          </div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
            <span>Rainfall intensity</span>
            <span className="font-mono text-emerald-300">{candRain} mm/hr</span>
          </div>
          <Slider
            ariaLabel="Candidate rainfall in mm/hr"
            tone="emerald"
            min={10}
            max={150}
            step={5}
            value={candRain}
            onValueChange={setCandRain}
          />
          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
              <span>NbS impervious reduction</span>
              <span className="font-mono text-emerald-300">{candNbs}%</span>
            </div>
            <Slider
              ariaLabel="Candidate NbS impervious reduction percentage"
              tone="emerald"
              min={0}
              max={40}
              step={5}
              value={candNbs}
              onValueChange={setCandNbs}
            />
          </div>
          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-400">
              <span>Drain blockage (silt/debris)</span>
              <span className="font-mono text-amber-300">{candClog}%</span>
            </div>
            <Slider
              ariaLabel="Candidate drain blockage percentage"
              min={0}
              max={100}
              step={10}
              value={candClog}
              onValueChange={setCandClog}
            />
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-2">
              {YEAR_OPTIONS.map((yr) => (
                <button
                  key={yr}
                  type="button"
                  aria-pressed={candYear === yr}
                  onClick={() => setCandYear(yr)}
                  className={`rounded-lg px-3 py-1 font-mono text-xs transition ${
                    candYear === yr
                      ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                      : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {yr === 0 ? "Now" : `+${yr}Y`}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={candPark}
              onClick={() => setCandPark((v) => !v)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition ${
                candPark
                  ? "border border-emerald-400/50 bg-emerald-500/20 text-emerald-200"
                  : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
              }`}
            >
              Park Detention: {candPark ? "On" : "Off"}
            </button>
          </div>
        </SpotlightCard>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={handleCompare}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:brightness-110 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompareArrows className="h-4 w-4" />}
          {loading ? "Computing Diff..." : "Run Comparison"}
        </button>
        {error && (
          <span role="alert" className="text-xs text-rose-400">
            {error}
          </span>
        )}
      </div>

      {loading && !result && (
        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-white/[0.06] bg-slate-900/60" />
          ))}
        </div>
      )}

      {result && (
        <FadeIn className="mt-8 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Mean WSI Δ</div>
              <div className={`font-display mt-1 text-3xl font-semibold ${deltaTone(result.delta.mean_wsi_delta)}`}>
                {result.delta.mean_wsi_delta > 0 ? "+" : ""}
                {result.delta.mean_wsi_delta.toFixed(2)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                {result.baseline_summary.mean_wsi.toFixed(2)} → {result.candidate_summary.mean_wsi.toFixed(2)}
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Critical Cells Δ</div>
              <div className={`font-display mt-1 text-3xl font-semibold ${deltaTone(result.delta.critical_count_delta)}`}>
                {result.delta.critical_count_delta > 0 ? "+" : ""}
                {result.delta.critical_count_delta.toLocaleString()}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                {result.baseline_summary.critical_count.toLocaleString()} → {result.candidate_summary.critical_count.toLocaleString()}
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">High Cells Δ</div>
              <div className={`font-display mt-1 text-3xl font-semibold ${deltaTone(result.delta.high_count_delta)}`}>
                {result.delta.high_count_delta > 0 ? "+" : ""}
                {result.delta.high_count_delta.toLocaleString()}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                {result.baseline_summary.high_count.toLocaleString()} → {result.candidate_summary.high_count.toLocaleString()}
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Mean IPS Δ</div>
              <div className={`font-display mt-1 text-3xl font-semibold ${deltaTone(result.delta.mean_ips_delta)}`}>
                {result.delta.mean_ips_delta > 0 ? "+" : ""}
                {result.delta.mean_ips_delta.toFixed(2)}
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                {result.baseline_summary.mean_ips.toFixed(2)} → {result.candidate_summary.mean_ips.toFixed(2)}
              </div>
            </SpotlightCard>
          </div>

          <SpotlightCard className="space-y-4 p-5">
            <h2 className="font-display text-sm font-semibold text-white">Risk-Tier Distribution Shift</h2>
            <TierDistributionBar label="Scenario A · Baseline" summary={result.baseline_summary} />
            <TierDistributionBar label="Scenario B · Candidate" summary={result.candidate_summary} />
          </SpotlightCard>

          <div className="grid gap-5 lg:grid-cols-2">
            <SpotlightCard className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <TrendingDown className="h-4 w-4" /> Top Improved Zones
              </h2>
              <div className="space-y-2">
                {result.top_improved_zones.length === 0 && (
                  <p className="text-xs text-slate-500">No zones reduced WSI under this candidate.</p>
                )}
                {result.top_improved_zones.map((z) => {
                  const pct = Math.min(100, (Math.abs(z.delta_wsi) / maxAbsDelta) * 100);
                  return (
                    <div
                      key={z.zone_id}
                      className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-100">{z.zone_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {z.baseline_tier} → {z.candidate_tier}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono">
                          <span className="font-semibold text-emerald-400">{z.delta_wsi.toFixed(1)}</span>
                          <Link
                            href={zoneMapHref(z)}
                            aria-label={`View ${z.zone_name} on map`}
                            className="rounded-md border border-slate-800 bg-slate-900 p-1 text-sky-400 transition hover:border-sky-500/40 hover:text-sky-300"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                        <div className="h-full rounded-full bg-emerald-400/80" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </SpotlightCard>

            <SpotlightCard className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold text-rose-300">
                <TrendingUp className="h-4 w-4" /> Top Worsened Zones
              </h2>
              <div className="space-y-2">
                {result.top_worsened_zones.length === 0 && (
                  <p className="text-xs text-slate-500">No zones increased WSI under this candidate.</p>
                )}
                {result.top_worsened_zones.map((z) => {
                  const pct = Math.min(100, (Math.abs(z.delta_wsi) / maxAbsDelta) * 100);
                  return (
                    <div
                      key={z.zone_id}
                      className="rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-100">{z.zone_name}</div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {z.baseline_tier} → {z.candidate_tier}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono">
                          <span className="font-semibold text-rose-400">+{z.delta_wsi.toFixed(1)}</span>
                          <Link
                            href={zoneMapHref(z)}
                            aria-label={`View ${z.zone_name} on map`}
                            className="rounded-md border border-slate-800 bg-slate-900 p-1 text-sky-400 transition hover:border-sky-500/40 hover:text-sky-300"
                          >
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Link>
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                        <div className="h-full rounded-full bg-rose-400/80" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </SpotlightCard>
          </div>
        </FadeIn>
      )}
    </main>
  );
}
