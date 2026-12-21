import type { ReactNode } from "react";
import { FadeIn } from "@/components/ui/MotionPrimitives";
import { cn } from "@/lib/cn";

interface PageHeaderProps {
  badge: ReactNode;
  badgeTone?: "sky" | "cyan" | "amber" | "emerald";
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}

const BADGE_STYLES: Record<NonNullable<PageHeaderProps["badgeTone"]>, string> = {
  sky: "border-sky-500/30 bg-sky-500/10 text-sky-300",
  cyan: "border-cyan-500/30 bg-cyan-500/10 text-cyan-300",
  amber: "border-amber-500/30 bg-amber-500/10 text-amber-300",
  emerald: "border-emerald-500/30 bg-emerald-500/10 text-emerald-300",
};

export function PageHeader({
  badge,
  badgeTone = "sky",
  title,
  description,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <FadeIn
      className={cn(
        "mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.06] pb-6",
        className,
      )}
    >
      <div>
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-widest",
            BADGE_STYLES[badgeTone],
          )}
        >
          {badge}
        </span>
        <h1 className="font-display mt-3 text-3xl font-semibold tracking-[-0.025em] text-white sm:text-4xl">
          {title}
        </h1>
        {description && <p className="mt-1.5 max-w-xl text-sm text-slate-400">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </FadeIn>
  );
}
