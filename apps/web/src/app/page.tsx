"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, Box, Layers, ShieldCheck, Trees } from "lucide-react";
import { motion } from "motion/react";
import { fetchValidation, simulateOrganicZones } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import ScrollToTop from "@/components/ScrollToTop";
import { BrandMark } from "@/components/BrandMark";
import type { CatchmentSummary } from "@/lib/types";
import type { HeroBeacon } from "@/components/HeroTerrain3D";
import { AnimatedNumber, FadeIn, PulseDot, SpotlightCard } from "@/components/ui/MotionPrimitives";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

const HeroTerrain3D = dynamic(() => import("@/components/HeroTerrain3D"), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full animate-pulse rounded-3xl border border-white/[0.08] bg-[#070C14]/80" />
  ),
});

export default function LandingPage() {
  const router = useRouter();
  const { activeCatchment, slug } = useCatchment();
  const presets = activeCatchment?.rainfall_presets_mm_hr ?? [25, 60, 100, 140];
  const defaultRain = activeCatchment?.default_rainfall_mm_hr ?? 60;

  const [summary, setSummary] = useState<CatchmentSummary | null>(null);
  const [previewRain, setPreviewRain] = useState<number>(defaultRain);
  const [validation, setValidation] = useState<Awaited<ReturnType<typeof fetchValidation>> | null>(null);

  useEffect(() => {
    setPreviewRain(defaultRain);
  }, [slug, defaultRain]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    simulateOrganicZones(
      slug,
      { rainfall_mm_hr: previewRain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
      controller.signal,
      { limit: 1 },
    )
      .then((res) => {
        if (!controller.signal.aborted) setSummary(res.summary);
      })
      .catch(() => {
        // Keep landing hero responsive if preview telemetry is temporarily unavailable.
      });
    return () => controller.abort();
  }, [slug, previewRain]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    fetchValidation(slug, controller.signal)
      .then((v) => {
        if (!controller.signal.aborted) setValidation(v);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [slug]);

  const handleSelectBeacon = (b: HeroBeacon) => {
    router.push(`/map?rain=${previewRain}&lat=${b.lat}&lng=${b.lng}&zoom=${b.zoom}&label=${encodeURIComponent(b.name)}`);
  };

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04070D] text-slate-100">
      {/* Atmospheric 21st.dev aurora + grid */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 bg-grid-obsidian opacity-45" />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -top-56 left-1/2 h-[560px] w-[1080px] -translate-x-1/2 rounded-full bg-sky-500/12 blur-[140px]"
      />

      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-[#04070D]/80 backdrop-blur-2xl">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-6 sm:px-8">
          <div className="flex items-center gap-3.5">
            <Link href="/" className="transition hover:opacity-95">
              <BrandMark size="md" />
            </Link>
            <span className="hidden items-center gap-1.5 rounded-full border border-white/[0.08] bg-white/[0.03] px-3 py-1 font-mono text-[10px] text-sky-300 sm:inline-flex">
              <PulseDot tone="cyan" />
              Delhi NCR · 3,600 km²
            </span>
          </div>

          <nav className="hidden items-center gap-8 text-xs font-medium text-slate-400 md:flex">
            <Link href="/map" className="transition hover:text-white">3D Map</Link>
            <Link href="/hotspots" className="transition hover:text-white">Hotspots</Link>
            <Link href="/screener" className="transition hover:text-white">Site Check</Link>
            <Link href="/impact" className="transition hover:text-white">Park Impact</Link>
            <Link href="/about" className="transition hover:text-white">Accuracy</Link>
          </nav>

          <Link
            href={`/map?rain=${previewRain}`}
            className="inline-flex items-center gap-2 rounded-full border border-sky-400/40 bg-sky-500/15 px-4 py-2 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white"
          >
            Enter 3D Studio <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl px-6 py-12 sm:px-8 lg:py-16">
        <div className="grid items-center gap-12 lg:grid-cols-12">
          {/* Left Hero */}
          <FadeIn className="space-y-8 lg:col-span-6">
            <div>
              <h1 className="bg-gradient-to-b from-white via-slate-100 to-slate-400 bg-clip-text text-4xl font-bold leading-[1.06] tracking-tight text-transparent sm:text-6xl">
                3D flood physics across Delhi NCR.
              </h1>
              <p className="mt-4 max-w-md text-sm leading-relaxed text-slate-400 sm:text-base">
                Interactive 30m terrain relief, 2D shallow-water solver, and click-anywhere street diagnostics.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}>
                <Link
                  href={`/map?rain=${previewRain}`}
                  className="inline-flex items-center gap-2.5 rounded-full bg-gradient-to-r from-sky-400 to-cyan-300 px-6 py-3 font-mono text-xs font-bold text-slate-950 shadow-xl shadow-sky-500/25 transition hover:brightness-105"
                >
                  Open 3D Workspace <ArrowRight className="h-4 w-4" />
                </Link>
              </motion.div>
              <Link
                href="/screener"
                className="inline-flex items-center gap-2 rounded-full border border-white/[0.1] bg-white/[0.03] px-5 py-3 font-mono text-xs font-medium text-slate-200 transition hover:border-sky-400/50 hover:text-white"
              >
                Site Check
              </Link>
            </div>

            {/* Live Rainfall Scenario Controller */}
            <SpotlightCard className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Rain</span>
                  <SegmentedControl
                    value={previewRain}
                    onChange={setPreviewRain}
                    size="xs"
                    layoutId="landing-rain-pill"
                    ariaLabel="Preview rainfall mm per hour"
                    options={presets.map((mm) => ({ value: mm, label: `${mm} mm` }))}
                  />
                </div>
                <div className="flex items-center gap-4 font-mono text-xs">
                  <span className="text-rose-400">
                    {summary ? <AnimatedNumber value={summary.critical_count} /> : "—"} Critical
                  </span>
                  <span className="text-sky-300">
                    {summary ? <AnimatedNumber value={Math.round(summary.mean_wsi * 100)} suffix="%" /> : "—"} WSI
                  </span>
                </div>
              </div>
            </SpotlightCard>

            {/* Clean Numeric Strip */}
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                { label: "H3 Cells", val: activeCatchment?.hex_count ?? 41154, dec: 0, tone: "text-white" },
                {
                  label: validation?.validated ? "Holdout AUC" : "In-Sample AUC",
                  val: validation?.roc_auc ?? null,
                  dec: 3,
                  tone: "text-sky-400",
                },
                { label: "Parks", val: activeCatchment?.park_count ?? 4971, dec: 0, tone: "text-emerald-400" },
                { label: "Flood Zones", val: activeCatchment?.zone_count ?? 3140, dec: 0, tone: "text-amber-300" },
              ].map((s) => (
                <div key={s.label} className="rounded-2xl border border-white/[0.06] bg-white/[0.02] px-4 py-3.5">
                  <dt className="text-[10px] font-medium uppercase tracking-wider text-slate-400">{s.label}</dt>
                  <dd className={`mt-1 font-mono text-xl font-bold ${s.tone}`}>
                    {s.val != null ? <AnimatedNumber value={s.val} decimals={s.dec} /> : "—"}
                  </dd>
                </div>
              ))}
            </dl>
          </FadeIn>

          {/* Right Interactive 3D Canvas */}
          <FadeIn delay={0.1} className="relative h-[420px] rounded-3xl p-px ring-1 ring-white/[0.09] shadow-[0_24px_60px_-20px_rgba(56,189,248,0.2)] sm:h-[480px] lg:col-span-6 lg:h-[540px]">
            <HeroTerrain3D rainfallMmHr={previewRain} onSelectBeacon={handleSelectBeacon} />
          </FadeIn>
        </div>

        {/* Airy Bento Capabilities Row */}
        <FadeIn delay={0.16} className="mt-16 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: Box, title: "2D Solver + 3D Map", tag: "WebGL + Manning", href: "/map" },
            { icon: Layers, title: "Click-Anywhere Pin", tag: "DEM + Authority", href: "/map" },
            { icon: Trees, title: "Park Detention", tag: "NbS Costing", href: "/impact" },
            { icon: ShieldCheck, title: "Validation Audit", tag: "Ablation & ROC", href: "/about" },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <Link key={card.title} href={card.href} className="block">
                <SpotlightCard hoverLift className="p-5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-white/[0.04] text-sky-400">
                        <Icon className="h-4.5 w-4.5" />
                      </span>
                      <div>
                        <h2 className="text-sm font-semibold text-white">{card.title}</h2>
                        <p className="font-mono text-[11px] text-slate-400">{card.tag}</p>
                      </div>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-slate-400 transition duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-sky-400" />
                  </div>
                </SpotlightCard>
              </Link>
            );
          })}
        </FadeIn>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.02] px-5 py-3.5 text-xs">
          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
            Engineering Tools
          </span>
          <div className="flex flex-wrap items-center gap-4 text-slate-300">
            <Link href="/compare" className="transition hover:text-sky-300">Compare Scenarios →</Link>
            <Link href="/alerts" className="transition hover:text-cyan-300">Live Alerts →</Link>
            <Link href="/incidents" className="transition hover:text-amber-300">Field Incidents →</Link>
          </div>
        </div>

        <footer className="mt-12 flex flex-wrap items-center justify-between gap-4 border-t border-white/[0.06] pt-6 font-mono text-[11px] text-slate-400">
          <span>Copernicus GLO-30 (±30m) · ESA WorldCover · OpenStreetMap · Open-Meteo</span>
          <span>Screening Studio · 3,600 km² Delhi NCR</span>
        </footer>
      </main>
      <ScrollToTop />
    </div>
  );
}
