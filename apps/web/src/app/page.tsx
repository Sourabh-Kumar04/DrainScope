"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Waves } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import ScrollToTop from "@/components/ScrollToTop";
import type { CatchmentSummary } from "@/lib/types";

const SEED_SUMMARY: CatchmentSummary = {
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

export default function LandingPage() {
  const [summary, setSummary] = useState<CatchmentSummary>(SEED_SUMMARY);
  const [previewRain, setPreviewRain] = useState<number>(60);

  useEffect(() => {
    const controller = new AbortController();
    simulateOrganicZones(
      "barapullah",
      { rainfall_mm_hr: previewRain, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false },
      controller.signal
    )
      .then((res) => setSummary(res.summary))
      .catch(() => {});
    return () => controller.abort();
  }, [previewRain]);

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#090D12] text-[#E6EDF5]">
      {/* Subtle topographic contour lines */}
      <svg
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 h-full w-full opacity-[0.045]"
        xmlns="http://www.w3.org/2000/svg"
      >
        <defs>
          <pattern id="contour-lines" width="220" height="220" patternUnits="userSpaceOnUse">
            <path d="M 0 55 C 55 25, 110 85, 220 50" fill="none" stroke="#94A3B8" strokeWidth="1" />
            <path d="M 0 125 C 70 95, 145 160, 220 118" fill="none" stroke="#38BDF8" strokeWidth="0.8" />
            <path d="M 0 185 C 65 165, 130 205, 220 176" fill="none" stroke="#94A3B8" strokeWidth="0.7" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#contour-lines)" />
      </svg>

      {/* Top Navigation */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#090D12]/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <Waves className="h-4 w-4 text-[#38BDF8]" />
            <span className="font-mono text-xs font-bold tracking-[0.2em] text-white">DRAINSCOPE</span>
            <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">/ BARAPULLAH</span>
          </Link>

          <nav className="hidden items-center gap-7 text-xs text-slate-400 md:flex">
            <Link href="/map" className="transition hover:text-white">Flood Map</Link>
            <Link href="/hotspots" className="transition hover:text-white">Hotspots</Link>
            <Link href="/screener" className="transition hover:text-white">Site Check</Link>
            <Link href="/impact" className="transition hover:text-white">Park Impact</Link>
            <Link href="/about" className="transition hover:text-white">Data &amp; Accuracy</Link>
          </nav>

          <Link
            href="/map"
            className="inline-flex items-center gap-1.5 rounded-md border border-[#38BDF8]/40 bg-[#38BDF8]/10 px-3.5 py-1.5 font-mono text-xs font-medium text-[#7DD3FC] transition hover:border-[#38BDF8] hover:text-white"
          >
            Open Map <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Main Editorial Grid */}
      <main className="relative mx-auto max-w-6xl px-6 py-12 lg:py-16">
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
          {/* Left: Headline, Thesis & Basin Readout */}
          <div className="lg:col-span-7">
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#38BDF8]">
              South Delhi Pluvial Screening · 78 km²
            </p>

            <h1 className="mt-4 text-4xl font-bold leading-[1.06] tracking-[-0.03em] text-white sm:text-6xl">
              Spot street flooding before the storm peaks.
            </h1>

            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-400">
              Combine 30m elevation, impervious surface cover, mapped drains, and diffusive 3D flow modeling to
              identify chronic ponding pockets and test green detention across South Delhi.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link
                href="/map"
                className="inline-flex items-center gap-2 rounded-md bg-[#38BDF8] px-5 py-2.5 text-sm font-semibold text-[#071018] transition hover:bg-[#7DD3FC]"
              >
                Open Interactive Map <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/screener"
                className="inline-flex items-center gap-2 rounded-md border border-white/[0.12] px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
              >
                Screen Coordinates
              </Link>
            </div>

            {/* Hairline Metric Strip */}
            <dl className="mt-10 grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08] py-5 font-mono">
              <div className="pr-4">
                <dt className="font-sans text-[11px] text-slate-400">Catchment Area</dt>
                <dd className="mt-1 text-xl font-semibold tabular-nums text-white">78 km²</dd>
              </div>
              <div className="px-4">
                <dt className="font-sans text-[11px] text-slate-400">Top-10% Lift</dt>
                <dd className="mt-1 text-xl font-semibold tabular-nums text-[#38BDF8]">2.79×</dd>
              </div>
              <div className="pl-4">
                <dt className="font-sans text-[11px] text-slate-400">Mapped Parks</dt>
                <dd className="mt-1 text-xl font-semibold tabular-nums text-white">376</dd>
              </div>
            </dl>
          </div>

          {/* Right: Live Scenario Ledger & Workspace Index */}
          <div className="space-y-6 lg:col-span-5">
            <div className="rounded-xl border border-white/[0.09] bg-[#0F1622] p-5">
              <div className="flex items-baseline justify-between border-b border-white/[0.08] pb-3">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">Scenario Preview</p>
                  <h2 className="mt-0.5 text-sm font-semibold text-white">Barapullah Sub-Catchment</h2>
                </div>
                <span className="font-mono text-[11px] text-[#38BDF8]">{previewRain} mm/hr</span>
              </div>

              <div className="mt-4">
                <div className="grid grid-cols-4 gap-1 rounded-lg border border-white/[0.07] bg-[#090D12] p-1 font-mono text-xs">
                  {[25, 60, 100, 140].map((mm) => (
                    <button
                      key={mm}
                      onClick={() => setPreviewRain(mm)}
                      className={`rounded-md py-1.5 transition ${
                        previewRain === mm
                          ? "bg-[#192436] font-semibold text-[#38BDF8]"
                          : "text-slate-400 hover:text-white"
                      }`}
                    >
                      {mm} mm
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08] py-3.5 font-mono">
                <div className="pr-3">
                  <p className="font-sans text-[10px] text-slate-400">Critical</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-rose-400">{summary.critical_count}</p>
                </div>
                <div className="px-3">
                  <p className="font-sans text-[10px] text-slate-400">High</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-amber-300">{summary.high_count}</p>
                </div>
                <div className="pl-3">
                  <p className="font-sans text-[10px] text-slate-400">Mean WSI</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums text-white">{Math.round(summary.mean_wsi * 100)}%</p>
                </div>
              </div>

              <Link
                href={`/map?rain=${previewRain}`}
                className="mt-4 flex items-center justify-between text-xs font-medium text-[#7DD3FC] transition hover:text-white"
              >
                <span>Inspect {previewRain} mm/hr in map workspace</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* Clean Index List */}
            <div className="divide-y divide-white/[0.08] rounded-xl border border-white/[0.09] bg-[#0F1622]">
              {[
                { idx: "01", title: "Flood Map", meta: "3D terrain, drains & street depth", href: "/map" },
                { idx: "02", title: "Hotspots Register", meta: "Ranked pockets & CSV/GeoJSON export", href: "/hotspots" },
                { idx: "03", title: "Site Flood Check", meta: "Batch coordinate screening (up to 100)", href: "/screener" },
                { idx: "04", title: "Park Relief & Impact", meta: "Stress horizons & bioswale capacity", href: "/impact" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center justify-between px-5 py-3.5 transition hover:bg-white/[0.025]"
                >
                  <div className="flex items-baseline gap-3.5">
                    <span className="font-mono text-[11px] text-slate-500">{item.idx}</span>
                    <div>
                      <p className="text-sm font-medium text-white group-hover:text-[#38BDF8]">{item.title}</p>
                      <p className="text-xs text-slate-400">{item.meta}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-4 w-4 text-slate-500 transition group-hover:text-[#38BDF8]" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </main>

      <footer className="relative border-t border-white/[0.08] py-5">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500">
          <span>Copernicus 30m DEM · ESA WorldCover 10m · OpenStreetMap · Open-Meteo</span>
          <Link href="/about" className="text-slate-300 transition hover:text-[#38BDF8]">
            Methodology &amp; Validation &rarr;
          </Link>
        </div>
      </footer>
      <ScrollToTop />
    </div>
  );
}
