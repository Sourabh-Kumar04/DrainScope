"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, BarChart3, Crosshair, Droplets, Map as MapIcon, Table2, Waves } from "lucide-react";
import { simulateOrganicZones } from "@/lib/api";
import ScrollToTop from "@/components/ScrollToTop";
import type { CatchmentSummary } from "@/lib/types";

const SEED_SUMMARY: CatchmentSummary = {
  catchment_slug: "barapullah", workspace_id: "default", total_hexes: 716,
  critical_count: 66, high_count: 164, moderate_count: 281, low_count: 205,
  mean_wsi: 0.62, mean_ips: 0.54, mean_wsi_delta: 0.0, storm_return_period: "5yr",
  rainfall_mm_hr: 60, projection_years: 0, nbs_impervious_reduction_pct: 0, park_detention_enabled: false,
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

  const totalZones = Math.max(1, summary.critical_count + summary.high_count + summary.moderate_count);
  const critPct = Math.round((100 * summary.critical_count) / totalZones);
  const highPct = Math.round((100 * summary.high_count) / totalZones);

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#06090F] text-slate-100">
      <div aria-hidden="true" className="pointer-events-none fixed left-1/2 top-[-160px] h-[520px] w-[760px] -translate-x-1/2 rounded-full bg-[#22D3EE]/[0.08] blur-[140px]" />

      {/* Minimal Glass Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.07] bg-[#06090F]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-3.5">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#22D3EE] text-[#06090F]">
              <Waves className="h-4 w-4 stroke-[2.5]" />
            </div>
            <span className="text-sm font-extrabold tracking-[0.18em] text-white">DRAINSCOPE</span>
          </Link>

          <nav className="hidden items-center gap-7 text-xs font-medium text-slate-400 md:flex">
            <Link href="/map" className="transition hover:text-white">Flood Map</Link>
            <Link href="/hotspots" className="transition hover:text-white">Hotspots</Link>
            <Link href="/screener" className="transition hover:text-white">Site Check</Link>
            <Link href="/impact" className="transition hover:text-white">Park Impact</Link>
            <Link href="/about" className="transition hover:text-white">Data &amp; Accuracy</Link>
          </nav>

          <Link href="/map" className="flex items-center gap-1.5 rounded-full bg-[#22D3EE] px-4 py-2 text-xs font-bold text-[#06090F] transition hover:brightness-110">
            Open Map <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </header>

      {/* Visual-First Hero */}
      <section className="relative mx-auto max-w-6xl px-6 pb-16 pt-16 sm:pt-20">
        <div className="grid items-center gap-12 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <span className="inline-flex items-center gap-2 rounded-full border border-[#22D3EE]/25 bg-[#22D3EE]/10 px-3 py-1 font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#22D3EE]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#22D3EE]" />
              South Delhi · 78 km² Live Pilot
            </span>

            <h1 className="mt-5 text-5xl font-black leading-[0.98] tracking-[-0.04em] text-white sm:text-7xl">
              SPOT STREET <span className="text-[#22D3EE]">FLOODING</span> BEFORE RAIN HITS.
            </h1>

            <p className="mt-5 max-w-lg text-sm leading-relaxed text-slate-400">
              Pinpoint waterlogging pockets, check any address in seconds, and test green drainage relief on a live 3D map.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link href="/map" className="flex items-center gap-2 rounded-full bg-[#22D3EE] px-6 py-3 text-sm font-extrabold text-[#06090F] shadow-[0_0_32px_rgba(34,211,238,0.28)] transition hover:brightness-110">
                <MapIcon className="h-4 w-4" /> Explore Flood Map
              </Link>
              <Link href="/screener" className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.03] px-6 py-3 text-sm font-semibold text-white transition hover:border-white/30 hover:bg-white/[0.07]">
                <Crosshair className="h-4 w-4 text-[#22D3EE]" /> Check an Address
              </Link>
            </div>

            <div className="mt-10 grid max-w-md grid-cols-3 gap-4 border-t border-white/[0.08] pt-6 font-mono">
              <div><p className="text-xl font-bold text-white">78 km²</p><p className="font-sans text-[11px] text-slate-400">Mapped Basin</p></div>
              <div><p className="text-xl font-bold text-[#22D3EE]">2.79×</p><p className="font-sans text-[11px] text-slate-400">Top-Zone Accuracy</p></div>
              <div><p className="text-xl font-bold text-emerald-400">376</p><p className="font-sans text-[11px] text-slate-400">Relief Parks</p></div>
            </div>
          </div>

          {/* Live Interactive Catchment Card */}
          <div className="lg:col-span-5">
            <div className="rounded-3xl border border-white/[0.09] bg-[#0B111B]/90 p-6 shadow-2xl backdrop-blur-xl">
              <div className="flex items-center justify-between">
                <div>
                  <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-400">Live Simulation</p>
                  <p className="mt-0.5 text-sm font-bold text-white">Barapullah Basin</p>
                </div>
                <span className="rounded-full bg-emerald-400/12 px-2.5 py-1 font-mono text-[10px] font-semibold text-emerald-300">LIVE</span>
              </div>

              <div className="mt-5 rounded-2xl border border-white/[0.07] bg-[#111927] p-3.5">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300"><Droplets className="h-3.5 w-3.5 text-[#22D3EE]" />Rainfall Burst</span>
                  <span className="font-mono font-bold text-[#22D3EE]">{previewRain} mm/hr</span>
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {[25, 60, 100, 140].map((mm) => (
                    <button
                      key={mm}
                      onClick={() => setPreviewRain(mm)}
                      className={`rounded-xl py-1.5 font-mono text-xs font-bold transition ${previewRain === mm ? "bg-[#22D3EE] text-[#06090F]" : "bg-[#080D15] text-slate-400 hover:text-white"}`}
                    >
                      {mm}mm
                    </button>
                  ))}
                </div>
              </div>

              {/* Visual Risk Mix Bar */}
              <div className="mt-5">
                <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="bg-rose-500 transition-all duration-300" style={{ width: `${critPct}%` }} />
                  <div className="bg-amber-400 transition-all duration-300" style={{ width: `${highPct}%` }} />
                  <div className="bg-[#22D3EE]/70 transition-all duration-300" style={{ width: `${Math.max(0, 100 - critPct - highPct)}%` }} />
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2.5 font-mono">
                  <div className="rounded-xl border border-white/[0.06] bg-[#080D15] p-3">
                    <p className="font-sans text-[10px] text-slate-400">Critical</p>
                    <p className="mt-0.5 text-xl font-bold text-rose-400">{summary.critical_count}</p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#080D15] p-3">
                    <p className="font-sans text-[10px] text-slate-400">High</p>
                    <p className="mt-0.5 text-xl font-bold text-amber-300">{summary.high_count}</p>
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#080D15] p-3">
                    <p className="font-sans text-[10px] text-slate-400">Avg Risk</p>
                    <p className="mt-0.5 text-xl font-bold text-[#22D3EE]">{Math.round(summary.mean_wsi * 100)}%</p>
                  </div>
                </div>
              </div>

              <Link href={`/map?rain=${previewRain}`} className="mt-4 flex w-full items-center justify-between rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-xs font-semibold text-white transition hover:border-[#22D3EE]/50 hover:bg-white/[0.07]">
                <span>Open {previewRain} mm/hr on Flood Map</span>
                <ArrowUpRight className="h-4 w-4 text-[#22D3EE]" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Compact 4-Tile Command Grid */}
      <section className="border-t border-white/[0.07] py-14">
        <div className="mx-auto grid max-w-6xl gap-4 px-6 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: MapIcon, num: "01", title: "Flood Map", sub: "3D pockets, drains & street view", href: "/map" },
            { icon: Table2, num: "02", title: "Hotspots", sub: "Ranked zones & CSV exports", href: "/hotspots" },
            { icon: Crosshair, num: "03", title: "Site Check", sub: "Score up to 100 addresses", href: "/screener" },
            { icon: BarChart3, num: "04", title: "Park Impact", sub: "Compare relief & budgets", href: "/impact" },
          ].map((c) => {
            const Icon = c.icon;
            return (
              <Link key={c.title} href={c.href} className="group flex items-center justify-between rounded-2xl border border-white/[0.08] bg-[#0B111B] p-5 transition hover:-translate-y-0.5 hover:border-[#22D3EE]/45">
                <div className="flex items-center gap-3.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#22D3EE]/10 text-[#22D3EE]">
                    <Icon className="h-4 w-4" />
                  </div>
                  <div>
                    <p className="font-mono text-[10px] text-slate-500">{c.num}</p>
                    <p className="text-sm font-bold text-white">{c.title}</p>
                    <p className="text-[11px] text-slate-400">{c.sub}</p>
                  </div>
                </div>
                <ArrowUpRight className="h-4 w-4 text-slate-500 transition group-hover:text-[#22D3EE]" />
              </Link>
            );
          })}
        </div>
      </section>

      <footer className="border-t border-white/[0.06] py-6">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-[11px] text-slate-500">
          <span>Open satellite elevation, land cover &amp; street drainage data · South Delhi Pilot</span>
          <Link href="/about" className="font-medium text-slate-300 transition hover:text-[#22D3EE]">Data &amp; Accuracy &rarr;</Link>
        </div>
      </footer>
      <ScrollToTop />
    </div>
  );
}
