"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Box,
  Compass,
  Crosshair,
  Layers,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trees,
} from "lucide-react";
import { fetchValidation, simulateOrganicZones } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import ScrollToTop from "@/components/ScrollToTop";
import type { CatchmentSummary } from "@/lib/types";
import { AnimatedNumber, FadeIn, PulseDot, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Badge } from "@/components/ui/Badge";

const NCR_CORRIDORS = [
  { name: "Minto Bridge", area: "Central Delhi", lng: 77.2248, lat: 28.6345, zoom: 14.5 },
  { name: "ITO / Ring Rd", area: "Central-East", lng: 77.2416, lat: 28.6285, zoom: 14.2 },
  { name: "Moolchand Underpass", area: "South Delhi", lng: 77.2342, lat: 28.5646, zoom: 14.5 },
  { name: "Gurugram NH-48", area: "Cyber City / Hero Honda", lng: 77.0885, lat: 28.4955, zoom: 13.5 },
  { name: "Noida Sec-18", area: "Shahdara Link", lng: 77.3248, lat: 28.5708, zoom: 13.8 },
  { name: "Indirapuram / NH-24", area: "Ghaziabad West", lng: 77.3688, lat: 28.6415, zoom: 13.8 },
];

export default function LandingPage() {
  const { activeCatchment, slug } = useCatchment();
  const presets = activeCatchment?.rainfall_presets_mm_hr ?? [25, 60, 100, 140];
  const defaultRain = activeCatchment?.default_rainfall_mm_hr ?? 60;

  const [summary, setSummary] = useState<CatchmentSummary | null>(null);
  const [previewRain, setPreviewRain] = useState<number>(defaultRain);
  const [validation, setValidation] = useState<Awaited<ReturnType<typeof fetchValidation>> | null>(null);
  const [validationUnavailable, setValidationUnavailable] = useState(false);

  useEffect(() => {
    setPreviewRain(defaultRain);
  }, [slug, defaultRain]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setSummary(null);
    simulateOrganicZones(
      slug,
      { rainfall_mm_hr: previewRain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
      controller.signal,
    )
      .then((res) => {
        if (!controller.signal.aborted) setSummary(res.summary);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [slug, previewRain]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setValidation(null);
    setValidationUnavailable(false);
    fetchValidation(slug, controller.signal)
      .then((v) => {
        if (!controller.signal.aborted) setValidation(v);
      })
      .catch(() => {
        if (!controller.signal.aborted) setValidationUnavailable(true);
      });
    return () => controller.abort();
  }, [slug]);

  const extentTitle = activeCatchment
    ? `${activeCatchment.display_name} · ${Math.round(activeCatchment.area_km2).toLocaleString()} km²`
    : "Delhi NCR · 3,600 km²";

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#06090F] text-slate-100">
      {/* Subtle 21st.dev atmospheric glow + hairline grid */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 bg-grid-obsidian opacity-70"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-48 left-1/2 h-[520px] w-[960px] -translate-x-1/2 rounded-full bg-sky-500/10 blur-[120px]"
      />

      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#06090F]/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-400">
                <Crosshair className="h-3.5 w-3.5" />
              </span>
              <span className="font-mono text-xs font-bold tracking-[0.18em] text-white">DRAINSCOPE</span>
            </Link>
            <Badge tone="sky" className="hidden font-mono sm:inline-flex">
              <PulseDot tone="cyan" />
              {extentTitle}
            </Badge>
          </div>

          <nav className="hidden items-center gap-6 text-xs font-medium text-slate-400 md:flex">
            <Link href="/map" className="transition hover:text-white">Model Map</Link>
            <Link href="/hotspots" className="transition hover:text-white">Hotspots</Link>
            <Link href="/screener" className="transition hover:text-white">Site Check</Link>
            <Link href="/impact" className="transition hover:text-white">Park Impact</Link>
            <Link href="/about" className="transition hover:text-white">Accuracy</Link>
          </nav>

          <Link
            href="/map"
            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/15 px-3.5 py-1.5 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/25 hover:text-white"
          >
            Launch Studio <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:py-14">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          {/* Left Hero Column */}
          <FadeIn className="lg:col-span-7">
            <div className="inline-flex items-center gap-2 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 font-mono text-[10px] text-sky-300 sm:text-[11px]">
              <Sparkles className="h-3 w-3 shrink-0 text-sky-400" />
              <span>Unified Delhi NCR Hydro-Operations</span>
            </div>

            <h1 className="mt-4 bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-4xl font-bold leading-[1.06] tracking-tight text-transparent sm:text-5xl">
              Pluvial flood screening, 2D physics &amp; site diagnostics across Delhi NCR.
            </h1>

            <p className="mt-4 max-w-xl text-sm leading-relaxed text-slate-400 sm:text-base">
              Screen{" "}
              <span className="font-mono text-slate-200">3,600 km²</span>{" "}
              across Delhi, Gurugram, Noida, Faridabad, and Ghaziabad. Click any street or underpass for instant
              30m terrain attribution, D8 ponding physics, and municipal drain jurisdiction.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-2.5 sm:gap-3">
              <Link
                href="/map"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-sky-400 px-5 py-2.5 font-mono text-xs font-bold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:bg-sky-300 sm:w-auto"
              >
                Open Split-Screen Studio <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/screener"
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/80 px-4 py-2.5 font-mono text-xs font-medium text-slate-200 transition hover:border-sky-500/60 hover:text-white sm:flex-initial sm:px-5"
              >
                Site Screener
              </Link>
              <Link
                href="/hotspots"
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-800 px-4 py-2.5 font-mono text-xs text-slate-300 transition hover:border-slate-700 hover:text-white sm:flex-initial"
              >
                Hotspots
              </Link>
            </div>

            <dl className="mt-9 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <SpotlightCard className="p-3.5">
                <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">H3 Screening Grid</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-white">
                  {activeCatchment ? <AnimatedNumber value={activeCatchment.hex_count} /> : "—"}
                </dd>
                <p className="mt-0.5 text-[10px] text-slate-500">Res-9 cells</p>
              </SpotlightCard>

              <SpotlightCard className="p-3.5">
                <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  {validation?.evaluation_scope === "spatial_holdout" ? "Holdout ROC AUC" : "In-Sample AUC"}
                </dt>
                <dd className="mt-1 font-mono text-xl font-bold text-sky-400">
                  {validation?.roc_auc != null ? (
                    <AnimatedNumber value={validation.roc_auc} decimals={3} />
                  ) : validationUnavailable ? (
                    "Offline"
                  ) : (
                    "—"
                  )}
                </dd>
                <p className="mt-0.5 text-[10px] text-slate-500">
                  {validation?.lift_top_10_pct ? `${validation.lift_top_10_pct.toFixed(2)}× top-decile lift` : "Spatial CV"}
                </p>
              </SpotlightCard>

              <SpotlightCard className="p-3.5">
                <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Mapped Parks</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-emerald-400">
                  {activeCatchment ? <AnimatedNumber value={activeCatchment.park_count} /> : "—"}
                </dd>
                <p className="mt-0.5 text-[10px] text-slate-500">NbS detention pool</p>
              </SpotlightCard>

              <SpotlightCard className="p-3.5">
                <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Mapped Zones</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-amber-300">
                  {activeCatchment ? <AnimatedNumber value={activeCatchment.zone_count} /> : "—"}
                </dd>
                <p className="mt-0.5 text-[10px] text-slate-500">Topographic basins</p>
              </SpotlightCard>
            </dl>
          </FadeIn>

          {/* Right Column: Live Rainfall Scenario Preview + Quick Corridor Jumps */}
          <FadeIn delay={0.08} className="space-y-4 lg:col-span-5">
            <SpotlightCard className="p-4.5">
              <div className="flex items-center justify-between border-b border-slate-800/80 pb-3">
                <div className="flex items-center gap-2">
                  <Activity className="h-3.5 w-3.5 text-sky-400" />
                  <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-200">
                    Live NCR Rainfall Preview
                  </span>
                </div>
                <Badge tone="sky" className="font-mono">
                  {previewRain} mm/hr
                </Badge>
              </div>

              <div className="mt-3">
                <SegmentedControl
                  value={previewRain}
                  onChange={setPreviewRain}
                  ariaLabel="Preview rainfall scenario intensity"
                  layoutId="landing-rain-pill"
                  className="grid w-full grid-cols-4"
                  options={presets.map((mm) => ({ value: mm, label: `${mm} mm` }))}
                />
              </div>

              <div className="mt-3.5 grid grid-cols-3 divide-x divide-slate-800/80 rounded-xl border border-slate-800/80 bg-slate-950/70 py-3 font-mono">
                <div className="px-3">
                  <p className="font-sans text-[10px] text-slate-400">Critical Zones</p>
                  <p className="mt-0.5 text-lg font-bold text-rose-400">
                    {summary ? <AnimatedNumber value={summary.critical_count} /> : "—"}
                  </p>
                </div>
                <div className="px-3">
                  <p className="font-sans text-[10px] text-slate-400">High Risk</p>
                  <p className="mt-0.5 text-lg font-bold text-amber-400">
                    {summary ? <AnimatedNumber value={summary.high_count} /> : "—"}
                  </p>
                </div>
                <div className="px-3">
                  <p className="font-sans text-[10px] text-slate-400">Mean WSI</p>
                  <p className="mt-0.5 text-lg font-bold text-slate-100">
                    {summary ? <AnimatedNumber value={Math.round(summary.mean_wsi * 100)} suffix="%" /> : "—"}
                  </p>
                </div>
              </div>

              <Link
                href={`/map?rain=${previewRain}`}
                className="mt-3.5 flex items-center justify-between rounded-xl border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 font-mono text-[11px] font-medium text-sky-200 transition hover:border-sky-400 hover:bg-sky-500/20 hover:text-white"
              >
                <span>Open {previewRain} mm/hr scenario in Studio</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </SpotlightCard>

            <SpotlightCard className="p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-300">
                  <Compass className="h-3.5 w-3.5 text-sky-400" />
                  Corridor Quick-Launch
                </span>
                <span className="font-mono text-[10px] text-slate-500">Click to inspect</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {NCR_CORRIDORS.map((c) => (
                  <Link
                    key={c.name}
                    href={`/map?rain=${previewRain}&lat=${c.lat}&lng=${c.lng}&zoom=${c.zoom}&label=${encodeURIComponent(c.name)}`}
                    className="group rounded-xl border border-slate-800/80 bg-slate-950/70 px-3 py-2 transition hover:border-sky-500/45 hover:bg-slate-900/90"
                  >
                    <div className="flex items-center justify-between">
                      <span className="truncate text-xs font-semibold text-slate-200 group-hover:text-sky-300">
                        {c.name}
                      </span>
                      <MapPin className="h-3 w-3 shrink-0 text-slate-600 group-hover:text-sky-400" />
                    </div>
                    <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">{c.area}</p>
                  </Link>
                ))}
              </div>
            </SpotlightCard>
          </FadeIn>
        </div>

        {/* Bento Capability Grid */}
        <FadeIn delay={0.14} className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          {[
            {
              icon: Box,
              title: "2D Shallow-Water Sandbox",
              desc: "DEM-coupled raster solver simulating live ponding accumulation, infiltration decay, and sponge relief on any zone.",
              href: "/map",
              tag: "Interactive 3D",
            },
            {
              icon: Layers,
              title: "Click-Anywhere Inspector",
              desc: "Sample Copernicus 30m DEM, WorldCover imperviousness, Sentinel-1 SAR overlap, and agency ownership at any NCR pin.",
              href: "/map",
              tag: "Live Attribution",
            },
            {
              icon: Trees,
              title: "Park NbS & Detention",
              desc: "Quantify storage relief across 4,971 mapped NCR parks and evaluate green-cover retrofit sensitivity curves.",
              href: "/impact",
              tag: "Cost / Benefit",
            },
            {
              icon: ShieldCheck,
              title: "Holdout Audit & Calibration",
              desc: "Inspect 4-fold spatial block cross-validation, feature ablation drops, and WSI weight calibration against 65 incidents.",
              href: "/about",
              tag: "Audited Data",
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <Link key={card.title} href={card.href} className="block h-full">
                <SpotlightCard className="flex h-full flex-col justify-between p-4.5">
                  <div>
                    <div className="flex items-center justify-between">
                      <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-sky-400">
                        <Icon className="h-4 w-4" />
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">{card.tag}</span>
                    </div>
                    <h2 className="mt-3.5 text-sm font-semibold text-slate-100">{card.title}</h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{card.desc}</p>
                  </div>
                  <div className="mt-4 flex items-center gap-1 font-mono text-[11px] text-sky-400">
                    <span>Open tool</span>
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </div>
                </SpotlightCard>
              </Link>
            );
          })}
        </FadeIn>

        <footer className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-slate-800/80 pt-6 text-[11px] text-slate-500 sm:flex-row sm:items-center">
          <p className="max-w-2xl">
            <span className="font-mono text-slate-400">Methodological scope:</span> Topographic flood susceptibility derived
            from Copernicus GLO-30 (±30 m) DEM, ESA WorldCover 10 m, OSM drains/underpasses, and crowdsourced NCR logs.
            Screening tool only — does not replace calibrated pipe-network SWMM design studies.
          </p>
          <div className="flex shrink-0 items-center gap-4 font-mono text-[11px]">
            <Link href="/about" className="text-slate-400 hover:text-sky-300">
              <BarChart3 className="mr-1 inline h-3.5 w-3.5" />
              Validation Report
            </Link>
          </div>
        </footer>
      </main>
      <ScrollToTop />
    </div>
  );
}
