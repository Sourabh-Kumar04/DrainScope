"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, CloudRain, Loader2, MapPin, Search } from "lucide-react";
import { fetchCatchmentAlerts, searchCatchmentFeatures } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { CatchmentAlertsResponse, SearchResultItem } from "@/lib/types";
import { FadeIn, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";
import { StudioRouteTabs } from "@/components/StudioRouteTabs";

const LEVEL_STYLES: Record<CatchmentAlertsResponse["alert_level"], string> = {
  normal: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  watch: "border-sky-500/35 bg-sky-500/10 text-sky-300",
  advisory: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  warning: "border-rose-500/40 bg-rose-500/15 text-rose-300",
};

const LEVEL_DOT: Record<CatchmentAlertsResponse["alert_level"], string> = {
  normal: "bg-emerald-400",
  watch: "bg-sky-400",
  advisory: "bg-amber-400",
  warning: "bg-rose-400 animate-pulse",
};

export default function AlertsPage() {
  const { slug } = useCatchment();
  const [alerts, setAlerts] = useState<CatchmentAlertsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setAlerts(null);
    fetchCatchmentAlerts(slug, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setAlerts(data);
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAlerts(null);
          setError(err instanceof Error ? err.message : "Alerts unavailable.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [slug]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearching(false);
      setHasSearched(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchCatchmentFeatures(slug, trimmed, 12, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) {
            setResults(res.results);
            setHasSearched(true);
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setResults([]);
            setHasSearched(true);
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setSearching(false);
    };
  }, [slug, query]);

  const showDropdown = query.trim().length >= 2 && (searching || hasSearched);
  const gaugePct = alerts ? Math.min(100, (alerts.peak_1h_mm_hr / 60) * 100) : 0;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <StudioRouteTabs />

      <PageHeader
        badgeTone="cyan"
        badge={
          <>
            <CloudRain className="h-3 w-3" /> Monsoon Watchboard
          </>
        }
        title="Live Rainfall Alerts"
        description="Threshold monitoring combining incoming 72-hour precipitation, antecedent soil moisture, and vulnerable underpasses."
        actions={
          <div className="relative w-full min-w-[260px] max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  setQuery("");
                  setResults([]);
                  setHasSearched(false);
                }
              }}
              aria-label="Search underpasses, drains, parks, and incidents"
              placeholder="Search underpasses, drains, parks..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950/90 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 outline-none focus:border-sky-500"
            />
            {showDropdown && (
              <div className="absolute right-0 top-10 z-30 w-full rounded-xl border border-slate-800 bg-[#080D16] p-2 shadow-2xl">
                {searching && (
                  <div className="flex items-center gap-2 px-2 py-1.5 text-[11px] text-slate-400">
                    <Loader2 className="h-3 w-3 animate-spin" /> Searching...
                  </div>
                )}
                {!searching && results.length === 0 && (
                  <div className="px-2 py-1.5 text-[11px] text-slate-400">No matching features found.</div>
                )}
                {results.map((item) => (
                  <Link
                    key={`${item.layer}-${item.id}`}
                    href={`/map?lat=${item.lat}&lng=${item.lng}&zoom=14.5&label=${encodeURIComponent(item.name)}`}
                    className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-slate-800/70"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-slate-100">{item.name}</div>
                      <div className="font-mono text-[10px] capitalize text-slate-400">
                        {item.layer} · {item.subtitle}
                      </div>
                    </div>
                    <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                  </Link>
                ))}
              </div>
            )}
          </div>
        }
      />

      {loading && (
        <div className="space-y-4">
          <div className="h-44 animate-pulse rounded-2xl border border-white/[0.06] bg-slate-900/60" />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl border border-white/[0.06] bg-slate-900/60" />
            ))}
          </div>
        </div>
      )}
      {error && (
        <SpotlightCard role="alert" className="p-5 text-sm text-rose-400">
          {error}
        </SpotlightCard>
      )}
      {alerts && (
        <FadeIn className="space-y-6">
          <SpotlightCard className={`border p-6 ${LEVEL_STYLES[alerts.alert_level]}`}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 font-mono text-xs font-bold uppercase tracking-wider">
                  <AlertTriangle className="h-4 w-4" />
                  {alerts.alert_level} Alert
                </div>
                <h2 className="font-display mt-2 text-2xl font-semibold text-white">{alerts.headline}</h2>
                <p className="mt-1.5 max-w-2xl text-sm text-slate-200/85">{alerts.recommended_action}</p>
              </div>
              <div className="flex flex-col items-end gap-1.5">
                <span className="rounded-lg border border-white/15 bg-black/30 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-100">
                  {alerts.source === "open_meteo_live" ? "Open-Meteo Live" : "Monsoon Reference"}
                </span>
                {alerts.peak_timestamp_ist && (
                  <span className="font-mono text-[11px] text-slate-200/85">
                    Peak: {alerts.peak_timestamp_ist}
                  </span>
                )}
                {alerts.retrieved_at_utc && (
                  <span className="font-mono text-[10px] text-slate-300/75">
                    Synced: {new Date(alerts.retrieved_at_utc).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </div>
            </div>

            {/* Rainfall threshold gauge */}
            <div className="mt-6">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] uppercase tracking-wider text-slate-200/75">
                <span>Threshold Scale (mm/hr peak 1h)</span>
                <span>{alerts.peak_1h_mm_hr.toFixed(1)} mm/hr</span>
              </div>
              <div className="relative h-3 w-full overflow-hidden rounded-full bg-black/35 ring-1 ring-white/15">
                <div className="absolute inset-y-0 left-0 w-[20%] bg-emerald-500/50" />
                <div className="absolute inset-y-0 left-[20%] w-[21.6%] bg-sky-500/50" />
                <div className="absolute inset-y-0 left-[41.6%] w-[33.4%] bg-amber-400/55" />
                <div className="absolute inset-y-0 left-[75%] w-[25%] bg-rose-500/60" />
                <div
                  className="absolute top-1/2 h-4 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_12px_rgba(255,255,255,0.9)] transition-all duration-500"
                  style={{ left: `${gaugePct}%` }}
                />
              </div>
              <div className="mt-1.5 flex justify-between font-mono text-[10px] text-slate-300/75">
                <span>0</span>
                <span>Watch 12</span>
                <span>Advisory 25</span>
                <span>Warning 45+</span>
              </div>
            </div>
          </SpotlightCard>

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Peak 1h Rain</div>
              <div className="font-display mt-1 text-3xl font-semibold text-sky-300">
                {alerts.peak_1h_mm_hr.toFixed(1)} <span className="font-mono text-xs font-normal text-slate-400">mm/hr</span>
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">72h Forecast</div>
              <div className="font-display mt-1 text-3xl font-semibold text-white">
                {alerts.forecast_72h_total_mm.toFixed(1)} <span className="font-mono text-xs font-normal text-slate-400">mm</span>
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">72h Antecedent</div>
              <div className="font-display mt-1 text-3xl font-semibold text-white">
                {alerts.antecedent_72h_mm.toFixed(1)} <span className="font-mono text-xs font-normal text-slate-400">mm</span>
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Soil Moisture</div>
              <div className="font-display mt-1 text-3xl font-semibold text-amber-300">{alerts.moisture_regime}</div>
            </SpotlightCard>
          </div>

          <SpotlightCard className="p-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">Monitored Underpasses Matrix</h2>
              <span className="font-mono text-[10px] text-slate-500">
                {alerts.monitored_underpasses.length} active points
              </span>
            </div>
            {alerts.monitored_underpasses.length === 0 ? (
              <p className="text-xs text-slate-500">No underpass records are currently loaded for this catchment.</p>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {alerts.monitored_underpasses.map((u) => (
                  <Link
                    key={u.id}
                    href={`/map?lat=${u.lat}&lng=${u.lng}&zoom=14.5&label=${encodeURIComponent(u.name)}`}
                    className="group rounded-xl border border-slate-800/80 bg-slate-950/70 p-3.5 transition hover:border-sky-500/45 hover:bg-slate-900/70"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-2 text-xs font-medium text-slate-100">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${LEVEL_DOT[u.severity]}`} />
                        <span className="truncate">{u.name}</span>
                      </span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-500 transition group-hover:text-sky-400" />
                    </div>
                    <p className="mt-1.5 text-[11px] text-slate-400">{u.trigger_reason}</p>
                    <div className="mt-2 font-mono text-[10px] text-slate-500">
                      {u.lat.toFixed(4)}°N, {u.lng.toFixed(4)}°E
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </SpotlightCard>
        </FadeIn>
      )}
    </main>
  );
}
