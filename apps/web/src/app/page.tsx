"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Crosshair } from "lucide-react";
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
      controller.signal,
    )
      .then((res) => setSummary(res.summary))
      .catch(() => {});
    return () => controller.abort();
  }, [previewRain]);

  const peakScale = Math.min(1, Math.max(0.28, previewRain / 140));

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0B1017] text-[#E6EDF5]">
      <header className="sticky top-0 z-30 border-b border-[#223042] bg-[#0B1017]/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-6">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded border border-[#5BB4F8]/40 bg-[#101722] text-[#5BB4F8]">
              <Crosshair className="h-3.5 w-3.5" />
            </span>
            <span className="font-mono text-xs font-bold tracking-[0.16em] text-white">DRAINSCOPE</span>
            <span className="hidden font-mono text-[10px] text-[#52657D] sm:inline">{"//"} HYDRO-OPERATIONS</span>
          </Link>

          <nav className="hidden items-center gap-6 text-xs text-[#8BA0B8] md:flex">
            <Link href="/map" className="transition hover:text-white">Model Map</Link>
            <Link href="/hotspots" className="transition hover:text-white">Hotspots</Link>
            <Link href="/screener" className="transition hover:text-white">Site Check</Link>
            <Link href="/impact" className="transition hover:text-white">Park Impact</Link>
            <Link href="/about" className="transition hover:text-white">Accuracy</Link>
          </nav>

          <Link
            href="/map"
            className="inline-flex items-center gap-1.5 rounded border border-[#5BB4F8]/50 bg-[#17263A] px-3 py-1 font-mono text-[11px] font-semibold text-[#7DD3FC] transition hover:border-[#5BB4F8] hover:text-white"
          >
            Launch Workspace <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-12 lg:py-16">
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-7">
            <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#5BB4F8]">
              Barapullah Sub-Catchment · South Delhi · 78 km²
            </p>
            <h1 className="mt-3 text-4xl font-bold leading-[1.06] tracking-[-0.03em] text-white sm:text-5xl">
              Hydro-operations workspace for urban pluvial flood screening.
            </h1>
            <p className="mt-4 max-w-xl text-sm leading-relaxed text-[#9EB1C7]">
              Inspect 30m elevation depressions, simulate 1-hour storm hydrographs and 3D diffusive Manning ponding,
              screen up to 100 coordinates, and evaluate park bioswale detention across South Delhi.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href="/map"
                className="inline-flex items-center gap-2 rounded border border-[#5BB4F8] bg-[#5BB4F8] px-5 py-2.5 font-mono text-xs font-bold text-[#071018] transition hover:bg-[#7DD3FC]"
              >
                Open Split-Screen Workspace <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href="/screener"
                className="inline-flex items-center gap-2 rounded border border-[#223042] bg-[#101722] px-5 py-2.5 font-mono text-xs font-medium text-slate-200 transition hover:border-[#5BB4F8] hover:text-white"
              >
                Batch Site Check
              </Link>
            </div>

            <dl className="mt-10 grid grid-cols-3 divide-x divide-[#223042] border-y border-[#223042] py-4 font-mono">
              <div className="pr-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">Screening Grid</dt>
                <dd className="mt-1 text-lg font-semibold text-white">716 Cells</dd>
              </div>
              <div className="px-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">Validation</dt>
                <dd className="mt-1 text-lg font-semibold text-[#5BB4F8]">0.693 AUC · 2.79×</dd>
              </div>
              <div className="pl-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">Mapped Parks</dt>
                <dd className="mt-1 text-lg font-semibold text-[#34D399]">376 Reservoirs</dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-lg border border-[#223042] bg-[#101722] p-4">
              <div className="flex items-center justify-between border-b border-[#1D2A3B] pb-2.5 font-mono text-[10px]">
                <span className="font-semibold uppercase tracking-[0.14em] text-[#CBD5E1]">
                  Live Storm Hydrograph Preview
                </span>
                <span className="text-[#5BB4F8]">{previewRain} mm/hr</span>
              </div>

              <div className="mt-3 grid grid-cols-4 gap-1 rounded border border-[#223042] bg-[#0B1017] p-1 font-mono text-[11px]">
                {[25, 60, 100, 140].map((mm) => (
                  <button
                    key={mm}
                    type="button"
                    onClick={() => setPreviewRain(mm)}
                    className={`rounded py-1 transition ${
                      previewRain === mm ? "bg-[#17263A] font-semibold text-[#5BB4F8]" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {mm} mm
                  </button>
                ))}
              </div>

              <svg viewBox="0 0 360 88" className="mt-3 h-20 w-full" aria-hidden="true">
                {[18, 44, 70].map((y) => (
                  <line key={y} x1="0" y1={y} x2="360" y2={y} stroke="#1B2736" strokeWidth="1" />
                ))}
                <path
                  d={`M0,76 C70,75 130,72 195,${(72 - peakScale * 54).toFixed(1)} C245,${(72 - peakScale * 50).toFixed(1)} 290,54 360,64 L360,80 L0,80 Z`}
                  fill="#5BB4F8"
                  fillOpacity="0.16"
                />
                <path
                  d={`M0,76 C70,75 130,72 195,${(72 - peakScale * 54).toFixed(1)} C245,${(72 - peakScale * 50).toFixed(1)} 290,54 360,64`}
                  fill="none"
                  stroke="#5BB4F8"
                  strokeWidth="2"
                />
              </svg>

              <div className="mt-2 grid grid-cols-3 divide-x divide-[#1D2A3B] border-y border-[#1D2A3B] py-2.5 font-mono">
                <div className="pr-2">
                  <p className="font-sans text-[10px] text-[#7D92AA]">Critical</p>
                  <p className="text-base font-semibold text-[#F87171]">{summary.critical_count}</p>
                </div>
                <div className="px-3">
                  <p className="font-sans text-[10px] text-[#7D92AA]">High</p>
                  <p className="text-base font-semibold text-[#F59E0B]">{summary.high_count}</p>
                </div>
                <div className="pl-3">
                  <p className="font-sans text-[10px] text-[#7D92AA]">Mean WSI</p>
                  <p className="text-base font-semibold text-white">{Math.round(summary.mean_wsi * 100)}%</p>
                </div>
              </div>

              <Link
                href={`/map?rain=${previewRain}`}
                className="mt-3 flex items-center justify-between font-mono text-[11px] text-[#7DD3FC] transition hover:text-white"
              >
                <span>Open {previewRain} mm/hr scenario in Model Map</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="divide-y divide-[#1D2A3B] rounded-lg border border-[#223042] bg-[#101722]">
              {[
                { idx: "01", title: "Model Map & Hydrograph", meta: "Split-screen 2D/3D map, cross-section & 3D Manning sim", href: "/map" },
                { idx: "02", title: "Hotspots Register", meta: "Sortable triage register with CSV & GeoJSON export", href: "/hotspots" },
                { idx: "03", title: "Site Flood Check", meta: "Batch coordinate screening up to 100 locations", href: "/screener" },
                { idx: "04", title: "Park Relief & Impact", meta: "Stress horizons & bioswale detention CapEx", href: "/impact" },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center justify-between px-4 py-3 transition hover:bg-[#141E2C]"
                >
                  <div className="flex items-baseline gap-3">
                    <span className="font-mono text-[10px] text-[#647B94]">{item.idx}</span>
                    <div>
                      <p className="text-xs font-semibold text-white group-hover:text-[#5BB4F8]">{item.title}</p>
                      <p className="text-[11px] text-[#7D92AA]">{item.meta}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#647B94] group-hover:text-[#5BB4F8]" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </main>

      <footer className="border-t border-[#223042] py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 font-mono text-[10px] text-[#647B94]">
          <span>Copernicus 30m DEM · ESA WorldCover 10m · OpenStreetMap · Open-Meteo · Gemini 3.5</span>
          <Link href="/about" className="text-slate-300 hover:text-[#5BB4F8]">Validation &amp; Sources &rarr;</Link>
        </div>
      </footer>
      <ScrollToTop />
    </div>
  );
}
