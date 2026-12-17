"use client";

import * as SliderPrimitive from "@radix-ui/react-slider";
import { cn } from "@/lib/cn";

interface SliderProps {
  value: number;
  onValueChange: (val: number) => void;
  min: number;
  max: number;
  step?: number;
  ariaLabel: string;
  disabled?: boolean;
  tone?: "sky" | "emerald" | "amber";
  className?: string;
}

export function Slider({
  value,
  onValueChange,
  min,
  max,
  step = 1,
  ariaLabel,
  disabled = false,
  tone = "sky",
  className,
}: SliderProps) {
  const rangeTone =
    tone === "emerald"
      ? "bg-emerald-400"
      : tone === "amber"
        ? "bg-amber-400"
        : "bg-sky-400";
  const thumbRing =
    tone === "emerald"
      ? "border-emerald-400 focus-visible:ring-emerald-400/50"
      : tone === "amber"
        ? "border-amber-400 focus-visible:ring-amber-400/50"
        : "border-sky-400 focus-visible:ring-sky-400/50";

  return (
    <SliderPrimitive.Root
      value={[value]}
      onValueChange={([v]) => {
        if (typeof v === "number") onValueChange(v);
      }}
      min={min}
      max={max}
      step={step}
      disabled={disabled}
      aria-label={ariaLabel}
      className={cn(
        "relative flex h-5 w-full touch-none select-none items-center data-[disabled]:opacity-50",
        className,
      )}
    >
      <SliderPrimitive.Track className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-slate-800/90">
        <SliderPrimitive.Range className={cn("absolute h-full rounded-full transition-colors", rangeTone)} />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        className={cn(
          "block h-3.5 w-3.5 rounded-full border-2 bg-slate-950 shadow-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-4",
          thumbRing,
        )}
      />
    </SliderPrimitive.Root>
  );
}
