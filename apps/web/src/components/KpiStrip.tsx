"use client";

import type { CatchmentSummary } from "@/lib/types";
import { AnimatedNumber } from "@/components/ui/MotionPrimitives";

interface KpiStripProps {
  summary: CatchmentSummary | null;
  loading: boolean;
  rainfallMmHr?: number;
  catchmentSlug?: string;
}

export default function KpiStrip({ summary, loading }: KpiStripProps) {
  if (!summary) {
    return (
      <div className="pointer-events-none h-10 w-[300px] animate-pulse rounded-xl border border-slate-800/80 bg-[#070B12]/80 backdrop-blur-xl sm:w-[340px]" />
    );
  }

  const deltaPct = Math.round(summary.mean_wsi_delta * 100);
  const meanWsiPct = Math.round(summary.mean_wsi * 100);

  return (
    <div
      className={`relative inline-flex items-center divide-x divide-white/[0.08] overflow-hidden rounded-xl border border-white/[0.09] bg-[#060B13]/88 px-1 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_20px_44px_-12px_rgba(0,0,0,0.72)] backdrop-blur-2xl transition-opacity ${
        loading ? "opacity-65" : "opacity-100"
      }`}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-4 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/30 to-transparent"
      />
      <div className="flex items-center gap-1.5 px-2.5 sm:gap-2 sm:px-3">
        <span className="h-2 w-2 rounded-full bg-rose-500 shadow-[0_0_8px_#f43f5e]" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Critical</span>
        <AnimatedNumber value={summary.critical_count} className="font-mono text-xs font-bold text-rose-400 sm:text-sm" />
      </div>
      <div className="flex items-center gap-1.5 px-2.5 sm:gap-2 sm:px-3">
        <span className="h-2 w-2 rounded-full bg-amber-400" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">High</span>
        <AnimatedNumber value={summary.high_count} className="font-mono text-xs font-bold text-amber-300 sm:text-sm" />
      </div>
      <div className="flex items-center gap-1.5 px-2.5 sm:gap-2 sm:px-3">
        <span className="h-2 w-2 rounded-full bg-sky-400" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Mean WSI</span>
        <AnimatedNumber value={meanWsiPct} suffix="%" className="font-mono text-xs font-bold text-white sm:text-sm" />
        {deltaPct !== 0 && (
          <span className={`font-mono text-[10px] font-semibold tabular-nums ${deltaPct < 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
          </span>
        )}
      </div>
    </div>
  );
}
