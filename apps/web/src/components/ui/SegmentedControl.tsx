"use client";

import { useId } from "react";
import { motion } from "motion/react";
import { cn } from "@/lib/cn";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  title?: string;
  disabled?: boolean;
}

interface SegmentedControlProps<T extends string | number> {
  value: T;
  onChange: (value: T) => void;
  options: SegmentedOption<T>[];
  size?: "xs" | "sm" | "md";
  ariaLabel?: string;
  className?: string;
  activeClassName?: string;
  layoutId?: string;
}

export function SegmentedControl<T extends string | number>({
  value,
  onChange,
  options,
  size = "sm",
  ariaLabel,
  className,
  activeClassName = "border border-sky-400/50 bg-sky-500/22 text-sky-50 shadow-[0_0_16px_rgba(56,189,248,0.2)]",
  layoutId,
}: SegmentedControlProps<T>) {
  const autoId = useId();
  const pillId = layoutId ?? `seg-${autoId}`;

  const pad =
    size === "xs"
      ? "px-2 py-1 text-[10px]"
      : size === "sm"
        ? "px-2.5 py-1 text-[11px]"
        : "px-3 py-1.5 text-xs";

  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex items-center gap-0.5 rounded-xl border border-white/[0.1] bg-[#06090F]/90 p-0.5 backdrop-blur-md",
        className,
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role="radio"
            aria-checked={active}
            title={opt.title}
            disabled={opt.disabled}
            onClick={() => onChange(opt.value)}
            className={cn(
              "relative rounded-md font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:cursor-not-allowed disabled:opacity-40",
              pad,
              active ? "text-white font-semibold" : "text-slate-300 hover:text-white",
            )}
          >
            {active && (
              <motion.span
                layoutId={pillId}
                transition={{ type: "spring", stiffness: 520, damping: 38 }}
                className={cn("absolute inset-0 rounded-md", activeClassName)}
              />
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1 whitespace-nowrap">
              {opt.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}
