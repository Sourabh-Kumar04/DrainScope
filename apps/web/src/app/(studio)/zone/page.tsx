"use client";

import dynamic from "next/dynamic";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  Box,
  Check,
  ExternalLink,
  FileText,
  History,
  Layers,
  MapPin,
  Satellite,
  Share2,
  Trees,
} from "lucide-react";
import { fetchSarManifest, fetchZoneHistory, simulateOrganicZones } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { ProjectionYear, RiskTier, SarManifestResponse, ZoneHistoryResponse, ZoneProperties } from "@/lib/types";
import { FadeIn, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

const FlowSandbox3DModal = dynamic(() => import("@/components/FlowSandbox3DModal"), { ssr: false });
const ZoneBriefModal = dynamic(() => import("@/components/ZoneBriefModal"), { ssr: false });

const TIER_BADGE: Record<RiskTier, string> = {
  Critical: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  High: "border-amber-400/40 bg-amber-500/15 text-amber-300",
  Moderate: "border-sky-400/40 bg-sky-500/15 text-sky-300",
  Low: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
};

function parseYear(raw: string | null): ProjectionYear {
  const n = Number(raw);
  return n === 2 || n === 5 || n === 10 ? n : 0;
}

function ZoneDossierInner() {
  const { slug } = useCatchment();
  const searchParams = useSearchParams();
  const requestedId = searchParams.get("id") ?? "";
  const [rain, setRain] = useState<number>(() => {
    const n = Number(searchParams.get("rain"));
    return Number.isFinite(n) && n >= 10 && n <= 150 ? n : 60;
  });
  const [yr, setYr] = useState<ProjectionYear>(() => parseYear(searchParams.get("yr")));

  const [zones, setZones] = useState<ZoneProperties[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [sandboxOpen, setSandboxOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [history, setHistory] = useState<ZoneHistoryResponse | null>(null);
  const [sarManifest, setSarManifest] = useState<SarManifestResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    simulateOrganicZones(
      slug,
      {
        rainfall_mm_hr: rain,
        projection_years: yr,
        nbs_impervious_reduction_pct: 0,
        park_detention_enabled: false,
        include_below_cutoff_zones: true,
      },
      controller.signal,
      requestedId ? undefined : { limit: 10 },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          const list = res.zones_geojson.features
            .map((f) => f.properties)
            .sort((a, b) => b.ips_score - a.ips_score);
          setZones(list);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && !(err instanceof Error && err.name === "AbortError")) {
          setError(err instanceof Error ? err.message : "Could not load zone dossier.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [slug, rain, yr, requestedId]);

  const zoneNotFound = useMemo(() => {
    if (!requestedId || zones.length === 0) return false;
    return !zones.some((z) => z.zone_id === requestedId);
  }, [zones, requestedId]);

  const activeZone = useMemo(() => {
    if (zones.length === 0) return null;
    if (requestedId) {
      return zones.find((z) => z.zone_id === requestedId) ?? zones[0];
    }
    return zones[0];
  }, [zones, requestedId]);

  useEffect(() => {
    if (!slug || !activeZone) {
      setHistory(null);
      setHistoryError(null);
      return;
    }
    const controller = new AbortController();
    setHistoryLoading(true);
    setHistoryError(null);
    fetchZoneHistory(slug, activeZone.zone_id, 1500, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setHistory(res);
      })
      .catch((err) => {
        if (!controller.signal.aborted && !(err instanceof Error && err.name === "AbortError")) {
          setHistory(null);
          setHistoryError(err instanceof Error ? err.message : "Could not load historical overlap.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setHistoryLoading(false);
      });
    return () => controller.abort();
  }, [slug, activeZone]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetchSarManifest(slug, controller.signal)
      .then((m) => {
        if (!controller.signal.aborted) setSarManifest(m);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSarManifest(null);
      });
    return () => controller.abort();
  }, [slug]);

  const handleCopy = () => {
    if (!activeZone || typeof window === "undefined") return;
    const url = `${window.location.origin}/zone?id=${encodeURIComponent(activeZone.zone_id)}&rain=${rain}&yr=${yr}`;
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/hotspots"
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#070C14]/85 px-3 py-1.5 text-xs font-medium text-slate-300 backdrop-blur-xl transition hover:border-sky-400/45 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5 text-sky-400" /> Hotspots Register
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            value={rain}
            onChange={setRain}
            size="xs"
            layoutId="zone-rain-pill"
            ariaLabel="Rainfall mm per hour"
            options={[25, 60, 100, 140].map((v) => ({ value: v, label: `${v}mm` }))}
          />
          <SegmentedControl
            value={yr}
            onChange={setYr}
            size="xs"
            layoutId="zone-yr-pill"
            ariaLabel="Projection horizon"
            options={([0, 2, 5, 10] as ProjectionYear[]).map((y) => ({
              value: y,
              label: y === 0 ? "Now" : `+${y}Y`,
            }))}
          />
        </div>
      </div>

      <PageHeader
        badge={
          <>
            <Layers className="h-3 w-3" /> Zone Engineering Dossier
          </>
        }
        title={activeZone ? activeZone.zone_id : "Zone Dossier"}
        description={activeZone?.diagnosis_headline ?? "Shareable engineering breakdown for any modeled hotspot zone."}
        actions={
          activeZone ? (
            <>
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-white"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Share2 className="h-3.5 w-3.5 text-sky-400" />}
                {copied ? "Copied Link" : "Copy Link"}
              </button>
              <button
                type="button"
                onClick={() => setSandboxOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/50 bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/30"
              >
                <Box className="h-3.5 w-3.5" /> 3D Flow Sim
              </button>
              <button
                type="button"
                onClick={() => setBriefOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/45 bg-indigo-500/20 px-3.5 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/30"
              >
                <FileText className="h-3.5 w-3.5" /> PDF Brief
              </button>
              <Link
                href={`/map?zone=${encodeURIComponent(activeZone.zone_id)}&rain=${rain}&yr=${yr}`}
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-400 to-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:brightness-110"
              >
                Open 3D Map <ExternalLink className="h-3.5 w-3.5" />
              </Link>
            </>
          ) : undefined
        }
      />

      {error && (
        <SpotlightCard role="alert" className="mb-6 p-5 text-sm text-rose-300">
          {error}
        </SpotlightCard>
      )}

      {!loading && zoneNotFound && (
        <div
          role="status"
          className="mb-6 rounded-2xl border border-amber-400/35 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
          Zone <strong className="font-mono text-white">{requestedId}</strong> was not found in the active dataset — showing the highest-priority zone instead.
        </div>
      )}

      {loading && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl border border-white/[0.06] bg-slate-900/60" />
          ))}
        </div>
      )}

      {!loading && activeZone && (
        <FadeIn className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Risk Tier</div>
              <div className="mt-2">
                <span className={`inline-flex rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${TIER_BADGE[activeZone.risk_tier]}`}>
                  {activeZone.risk_tier}
                </span>
              </div>
              <div className="mt-2 font-mono text-[11px] text-slate-400">
                WSI {Math.round(activeZone.wsi_score * 100)}% · IPS {Math.round(activeZone.ips_score * 100)}
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Est. Ponding</div>
              <div className="font-display mt-1 text-3xl font-semibold text-rose-400">
                ~{activeZone.est_ponding_cm} <span className="font-mono text-xs font-normal text-slate-400">cm</span>
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                Onset {activeZone.rain_to_flood_mm >= 150 ? ">150" : `≥${activeZone.rain_to_flood_mm}`} mm/hr
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">1-Hr Runoff</div>
              <div className="font-display mt-1 text-3xl font-semibold text-sky-300">
                {activeZone.runoff_volume_kl.toLocaleString()} <span className="font-mono text-xs font-normal text-slate-400">KL</span>
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                {activeZone.rational_method_valid && activeZone.peak_flow_lps !== null
                  ? `Peak ${activeZone.peak_flow_lps} L/s`
                  : "Peak flow capped >50 ha"}
              </div>
            </SpotlightCard>
            <SpotlightCard className="p-4">
              <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Impervious Cover</div>
              <div className="font-display mt-1 text-3xl font-semibold text-amber-300">
                {activeZone.impervious_pct}<span className="font-mono text-xs font-normal text-slate-400">%</span>
              </div>
              <div className="mt-1 font-mono text-[11px] text-slate-400">
                Area {activeZone.area_ha.toFixed(1)} ha
              </div>
            </SpotlightCard>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <SpotlightCard className="p-5">
              <h2 className="font-display flex items-center gap-2 text-sm font-semibold text-white">
                <MapPin className="h-4 w-4 text-sky-400" /> Drainage &amp; Coordinates
              </h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <dt className="text-slate-400">Centroid</dt>
                  <dd className="font-mono text-slate-100">
                    {activeZone.centroid_lat.toFixed(5)}°N, {activeZone.centroid_lng.toFixed(5)}°E
                  </dd>
                </div>
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <dt className="text-slate-400">Nearest Trunk Drain</dt>
                  <dd className="font-medium text-white">{activeZone.nearest_drain_name}</dd>
                </div>
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <dt className="text-slate-400">Distance to Outfall</dt>
                  <dd className="font-mono text-sky-300">
                    {activeZone.nearest_drain_m >= 2000
                      ? `${(activeZone.nearest_drain_m / 1000).toFixed(1)} km (distant)`
                      : `${activeZone.nearest_drain_m} m`}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-400">Underpass Dip</dt>
                  <dd className="font-mono text-slate-100">{activeZone.underpass_trap ? "Yes (Trap Risk)" : "No"}</dd>
                </div>
              </dl>
            </SpotlightCard>

            <SpotlightCard className="p-5">
              <h2 className="font-display flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <Trees className="h-4 w-4" /> Nearby NbS Detention Park
              </h2>
              <dl className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <dt className="text-slate-400">Park Name</dt>
                  <dd className="font-medium text-white">
                    {activeZone.park_name === "water=pond" ? "Retention Pond" : activeZone.park_name}
                  </dd>
                </div>
                <div className="flex justify-between border-b border-white/[0.06] pb-2">
                  <dt className="text-slate-400">Runoff Offset</dt>
                  <dd className="font-mono text-emerald-400">~{activeZone.park_offset_pct}%</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-400">Hotspot Group</dt>
                  <dd className="font-mono text-slate-100">{activeZone.hotspot_id ?? activeZone.zone_id}</dd>
                </div>
              </dl>
            </SpotlightCard>
          </div>

          <SpotlightCard className="p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display flex items-center gap-2 text-sm font-semibold text-white">
                <History className="h-4 w-4 text-amber-400" /> Historical Incidents &amp; SAR Overlap
              </h2>
              {history && !historyLoading && (
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                      history.sar_overlap_detected
                        ? "border-rose-400/40 bg-rose-500/15 text-rose-300"
                        : history.sar_mask_available
                          ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-300"
                          : "border-white/[0.1] bg-white/[0.04] text-slate-400"
                    }`}
                  >
                    <Satellite className="h-3 w-3" />
                    {history.sar_overlap_detected
                      ? "SAR Flood Overlap"
                      : history.sar_mask_available
                        ? "No SAR Overlap"
                        : sarManifest && sarManifest.granule_count > 0
                          ? `${sarManifest.granule_count} OPERA DSWx Scenes Indexed (Unrasterized)`
                          : "SAR Mask Unavailable"}
                  </span>
                  <span className="rounded-full border border-white/[0.1] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-slate-300">
                    {history.nearby_incidents.length} within 1.5 km
                  </span>
                </div>
              )}
            </div>

            {historyLoading && (
              <div className="h-16 animate-pulse rounded-xl border border-white/[0.06] bg-slate-900/60" />
            )}

            {!historyLoading && historyError && (
              <p className="text-xs text-rose-300">{historyError}</p>
            )}

            {!historyLoading && !historyError && history && history.nearby_incidents.length === 0 && (
              <p className="text-xs text-slate-400">
                No verified historical waterlogging incidents recorded within 1.5 km of this zone centroid.
              </p>
            )}

            {!historyLoading && !historyError && history && history.nearby_incidents.length > 0 && (
              <div className="divide-y divide-white/[0.06]">
                {history.nearby_incidents.map((inc, idx) => (
                  <div
                    key={`${inc.name}-${inc.distance_m}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-white">{inc.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">
                        {inc.source} · {inc.lat.toFixed(4)}°N, {inc.lng.toFixed(4)}°E
                      </div>
                    </div>
                    <span className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-300">
                      {Math.round(inc.distance_m)} m
                    </span>
                  </div>
                ))}
              </div>
            )}
          </SpotlightCard>

          <SpotlightCard className="p-5">
            <h2 className="font-display mb-3 text-sm font-semibold text-white">Switch Top Priority Zone</h2>
            <div className="flex flex-wrap gap-2">
              {zones.slice(0, 10).map((z) => {
                const selected = z.zone_id === activeZone.zone_id;
                return (
                  <Link
                    key={z.zone_id}
                    href={`/zone?id=${encodeURIComponent(z.zone_id)}&rain=${rain}&yr=${yr}`}
                    className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                      selected
                        ? "border-sky-400/60 bg-sky-500/20 text-sky-100"
                        : "border-white/[0.08] bg-white/[0.03] text-slate-300 hover:border-sky-400/40 hover:text-white"
                    }`}
                  >
                    {z.zone_id} ({Math.round(z.ips_score * 100)})
                  </Link>
                );
              })}
            </div>
          </SpotlightCard>
        </FadeIn>
      )}

      {sandboxOpen && activeZone && (
        <FlowSandbox3DModal
          catchmentSlug={slug}
          zone={activeZone}
          initialRainfallMmHr={rain}
          onClose={() => setSandboxOpen(false)}
        />
      )}

      {briefOpen && activeZone && (
        <ZoneBriefModal
          catchmentSlug={slug}
          zone={activeZone}
          rainfallMmHr={rain}
          projectionYears={yr}
          nbsPct={0}
          parkDetention={false}
          onClose={() => setBriefOpen(false)}
        />
      )}
    </main>
  );
}

export default function ZoneDossierPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#04070D] font-mono text-xs text-slate-400">
          Loading Zone Dossier…
        </div>
      }
    >
      <ZoneDossierInner />
    </Suspense>
  );
}
