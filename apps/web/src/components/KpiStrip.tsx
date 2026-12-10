"use client";

import type { CatchmentSummary } from "@/lib/types";

interface KpiStripProps {
  summary: CatchmentSummary | null;
  loading: boolean;
}

export default function KpiStrip({ summary, loading }: KpiStripProps) {
  if (!summary) {
    return <div className="absolute left-4 top-16 z-10 h-10 w-[320px] animate-pulse rounded-xl border border-white/10 bg-[#0B111B]/80 backdrop-blur-xl" />;
  }

  const deltaPct = Math.round(summary.mean_wsi_delta * 100);

  return (
    <div className={`absolute left-4 top-16 z-10 flex items-center divide-x divide-white/[0.08] rounded-xl border border-white/[0.09] bg-[#0B111B]/82 px-1 py-1.5 shadow-2xl backdrop-blur-xl transition-opacity ${loading ? "opacity-65" : "opacity-100"}`}>
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-rose-500 shadow-[0_0_8px_#f43f5e]" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Critical</span>
        <span className="font-mono text-sm font-bold tabular-nums text-rose-400">{summary.critical_count}</span>
      </div>
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-amber-400" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">High</span>
        <span className="font-mono text-sm font-bold tabular-nums text-amber-300">{summary.high_count}</span>
      </div>
      <div className="flex items-center gap-2 px-3">
        <span className="h-2 w-2 rounded-full bg-[#22D3EE]" />
        <span className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Avg Risk</span>
        <span className="font-mono text-sm font-bold tabular-nums text-white">{Math.round(summary.mean_wsi * 100)}%</span>
        {deltaPct !== 0 && (
          <span className={`font-mono text-[10px] font-semibold ${deltaPct < 0 ? "text-emerald-400" : "text-rose-400"}`}>
            {deltaPct > 0 ? `+${deltaPct}%` : `${deltaPct}%`}
          </span>
        )}
      </div>
    </div>
  );
}
