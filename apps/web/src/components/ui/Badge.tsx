"use client";

import { cn } from "@/lib/cn";

type BadgeTone = "neutral" | "sky" | "emerald" | "amber" | "orange" | "rose";

const TONE_MAP: Record<BadgeTone, string> = {
  neutral: "border-slate-700/80 bg-slate-900/90 text-slate-300",
  sky: "border-sky-500/35 bg-sky-500/10 text-sky-300",
  emerald: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
  amber: "border-amber-500/35 bg-amber-500/10 text-amber-300",
  orange: "border-orange-500/35 bg-orange-500/10 text-orange-300",
  rose: "border-rose-500/35 bg-rose-500/10 text-rose-300",
};

export function Badge({
  tone = "neutral",
  className,
  children,
}: {
  tone?: BadgeTone;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide",
        TONE_MAP[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
