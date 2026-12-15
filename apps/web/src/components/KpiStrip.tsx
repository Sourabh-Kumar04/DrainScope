"use client";

import { useEffect } from "react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import type { CatchmentSummary } from "@/lib/types";

interface KpiStripProps {
  summary: CatchmentSummary | null;
  loading: boolean;
  rainfallMmHr?: number;
  catchmentSlug?: string;
}

function AnimatedNumber({ value, className }: { value: number; className?: string }) {
  const motionValue = useMotionValue(value);
  const rounded = useTransform(motionValue, (latest: number) => String(Math.round(latest)));

  useEffect(() => {
    const controls = animate(motionValue, value, { duration: 0.55, ease: "easeOut" });
    return () => controls.stop();
  }, [motionValue, value]);

  return <motion.span className={className}>{rounded}</motion.span>;
}

export default function KpiStrip({ summary, loading, rainfallMmHr, catchmentSlug }: KpiStripProps) {
  if (!summary) {
    return <div className="absolute left-4 top-16 z-10 h-10 w-[320px] animate-pulse rounded-xl border border-white/10 bg-[#0B111B]/80 backdrop-blur-xl" />;
  }

  const deltaPct = Math.round(summary.mean_wsi_delta * 100);
  const meanWsiPct = Math.round(summary.mean_wsi * 100);
  // Rainfall/catchment identity participates in the React key so counters replay
  // whenever the scenario context changes, not only when the summary object swaps.
  const scenarioKey = `${catchmentSlug ?? summary.catchment_slug}:${rainfallMmHr ?? summary.rainfall_mm_hr}`;

  return (
    <div
      key={scenarioKey}
      className={`absolute left-4 top-16 z-10 flex items-center divide-x divide-white/[0.08] rounded-xl border border-white/[0.09] bg-[#0B111B]/82 px-1 py-1.5 shadow-2xl backdrop-blur-xl transition-opacity ${loading ? "opacity-65" : "opacity-100"}`}
    >
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-rose-500 shadow-[0_0_8px_#f43f5e]" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Critical</span>
        <AnimatedNumber value={summary.critical_count} className="font-mono text-sm font-bold tabular-nums text-rose-400" />
      </div>
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-amber-400" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">High</span>
        <AnimatedNumber value={summary.high_count} className="font-mono text-sm font-bold tabular-nums text-amber-300" />
      </div>
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-[#22D3EE]" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Avg Risk</span>
        <AnimatedNumber value={meanWsiPct} className="font-mono text-sm font-bold tabular-nums text-white" />
        {deltaPct !== 0 && (
          <span className={`font-mono text-[10px] font-semibold tabular-nums ${deltaPct < 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
          </span>
        )}
      </div>
    </div>
  );
}
