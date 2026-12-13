"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Crosshair } from "lucide-react";
import { fetchValidation, simulateOrganicZones } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import ScrollToTop from "@/components/ScrollToTop";
import type { CatchmentSummary } from "@/lib/types";

export default function LandingPage() {
  const { catchments, activeCatchment, slug, setCatchmentSlug } = useCatchment();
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
      .then((res) => { if (!controller.signal.aborted) setSummary(res.summary); })
      .catch(() => {});
    return () => controller.abort();
  }, [slug, previewRain]);

  useEffect(() => {
    if (!slug) return;
    const controller = new AbortController();
    setValidation(null);
    setValidationUnavailable(false);
    fetchValidation(slug, controller.signal)
      .then((v) => { if (!controller.signal.aborted) setValidation(v); })
      .catch(() => {
        if (!controller.signal.aborted) setValidationUnavailable(true);
      });
    return () => controller.abort();
  }, [slug]);

  const qSuffix = `?catchment=${encodeURIComponent(slug)}`;

  return (
    <div className="min-h-screen overflow-x-hidden bg-[#0B1017] text-[#E6EDF5]">
      <header className="sticky top-0 z-30 border-b border-[#223042] bg-[#0B1017]/95 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <Link href={`/${qSuffix}`} className="flex items-center gap-2.5">
              <span className="flex h-6 w-6 items-center justify-center rounded border border-[#5BB4F8]/40 bg-[#101722] text-[#5BB4F8]">
                <Crosshair className="h-3.5 w-3.5" />
              </span>
              <span className="font-mono text-xs font-bold tracking-[0.16em] text-white">DRAINSCOPE</span>
            </Link>
            {catchments.length > 0 && (
              <select
                aria-label="Select catchment area"
                value={slug}
                onChange={(e) => setCatchmentSlug(e.target.value)}
                className="rounded border border-[#223042] bg-[#101722] px-2 py-1 font-mono text-[11px] text-[#7DD3FC] outline-none hover:border-[#5BB4F8]"
              >
                {catchments.map((c) => (
                  <option key={c.slug} value={c.slug}>
                    {c.display_name} ({c.area_km2} km²)
                  </option>
                ))}
              </select>
            )}
          </div>

          <nav className="hidden items-center gap-6 text-xs text-[#8BA0B8] md:flex">
            <Link href={`/map${qSuffix}`} className="transition hover:text-white">Model Map</Link>
            <Link href={`/hotspots${qSuffix}`} className="transition hover:text-white">Hotspots</Link>
            <Link href={`/screener${qSuffix}`} className="transition hover:text-white">Site Check</Link>
            <Link href={`/impact${qSuffix}`} className="transition hover:text-white">Park Impact</Link>
            <Link href={`/about${qSuffix}`} className="transition hover:text-white">Accuracy</Link>
          </nav>

          <Link
            href={`/map${qSuffix}`}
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
              {activeCatchment
                ? `${activeCatchment.region_label} · ${activeCatchment.area_km2} km²`
                : "Loading catchment…"}
            </p>
            <h1 className="mt-3 text-4xl font-bold leading-[1.06] tracking-[-0.03em] text-white sm:text-5xl">
              Hydro-operations workspace for urban pluvial flood screening.
            </h1>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                href={`/map${qSuffix}`}
                className="inline-flex items-center gap-2 rounded border border-[#5BB4F8] bg-[#5BB4F8] px-5 py-2.5 font-mono text-xs font-bold text-[#071018] transition hover:bg-[#7DD3FC]"
              >
                Open Split-Screen Workspace <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <Link
                href={`/screener${qSuffix}`}
                className="inline-flex items-center gap-2 rounded border border-[#223042] bg-[#101722] px-5 py-2.5 font-mono text-xs font-medium text-slate-200 transition hover:border-[#5BB4F8] hover:text-white"
              >
                Batch Site Check
              </Link>
            </div>

            <dl className="mt-10 grid grid-cols-3 divide-x divide-[#223042] border-y border-[#223042] py-4 font-mono">
              <div className="pr-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">Screening Grid</dt>
                <dd className="mt-1 text-lg font-semibold text-white">
                  {activeCatchment ? `${activeCatchment.hex_count} Cells` : "—"}
                </dd>
              </div>
              <div className="px-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">
                  {validation?.evaluation_scope === "spatial_holdout" ? "Holdout AUC" : "In-Sample AUC"}
                </dt>
                <dd className="mt-1 text-lg font-semibold text-[#5BB4F8]">
                  {validation?.roc_auc != null
                    ? `${validation.roc_auc.toFixed(3)} · ${validation.lift_top_10_pct?.toFixed(2) ?? "—"}× lift`
                    : validationUnavailable ? "Unvalidated" : "—"}
                </dd>
              </div>
              <div className="pl-4">
                <dt className="font-sans text-[10px] text-[#7D92AA]">Mapped Public Parks</dt>
                <dd className="mt-1 text-lg font-semibold text-[#34D399]">
                  {activeCatchment ? `${activeCatchment.park_count} parks` : "—"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 lg:col-span-5">
            <div className="rounded-lg border border-[#223042] bg-[#101722] p-4">
              <div className="flex items-center justify-between border-b border-[#1D2A3B] pb-2.5 font-mono text-[10px]">
                <span className="font-semibold uppercase tracking-[0.14em] text-[#CBD5E1]">
                  Rainfall Scenario Preview
                </span>
                <span className="text-[#5BB4F8]">{previewRain} mm/hr</span>
              </div>

              <div className="mt-3 grid grid-cols-4 gap-1 rounded border border-[#223042] bg-[#0B1017] p-1 font-mono text-[11px]">
                {presets.map((mm) => (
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

              <div className="mt-3 grid grid-cols-3 divide-x divide-[#1D2A3B] border-y border-[#1D2A3B] py-2.5 font-mono">
                <div className="pr-2">
                  <p className="font-sans text-[10px] text-[#7D92AA]">Critical</p>
                  <p className="text-base font-semibold text-[#F87171]">{summary ? summary.critical_count : "—"}</p>
                </div>
                <div className="px-3">
                  <p className="font-sans text-[10px] text-[#7D92AA]">High</p>
                  <p className="text-base font-semibold text-[#F59E0B]">{summary ? summary.high_count : "—"}</p>
                </div>
                <div className="pl-3">
                  <p className="font-sans text-[10px] text-[#7D92AA]">Mean WSI</p>
                  <p className="text-base font-semibold text-white">{summary ? `${Math.round(summary.mean_wsi * 100)}%` : "—"}</p>
                </div>
              </div>

              <Link
                href={`/map?catchment=${encodeURIComponent(slug)}&rain=${previewRain}`}
                className="mt-3 flex items-center justify-between font-mono text-[11px] text-[#7DD3FC] transition hover:text-white"
              >
                <span>Open {previewRain} mm/hr in Model Map</span>
                <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="divide-y divide-[#1D2A3B] rounded-lg border border-[#223042] bg-[#101722]">
              {[
                { idx: "01", title: "Model Map & Hydrograph", href: `/map${qSuffix}` },
                { idx: "02", title: "Hotspots Register", href: `/hotspots${qSuffix}` },
                { idx: "03", title: "Site Flood Check", href: `/screener${qSuffix}` },
                { idx: "04", title: "Park Relief & Impact", href: `/impact${qSuffix}` },
              ].map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="group flex items-center justify-between px-4 py-3 transition hover:bg-[#141E2C]"
                >
                  <div className="flex items-baseline gap-3">
                    <span className="font-mono text-[10px] text-[#647B94]">{item.idx}</span>
                    <p className="text-xs font-semibold text-white group-hover:text-[#5BB4F8]">{item.title}</p>
                  </div>
                  <ArrowUpRight className="h-3.5 w-3.5 text-[#647B94] group-hover:text-[#5BB4F8]" />
                </Link>
              ))}
            </div>
          </div>
        </div>
      </main>
      <ScrollToTop />
    </div>
  );
}
