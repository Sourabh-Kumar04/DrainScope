"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useMotionTemplate, useMotionValue, useSpring, type HTMLMotionProps } from "motion/react";
import { cn } from "@/lib/cn";

export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = "",
  suffix = "",
  className,
}: {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const start = prevRef.current;
    const end = value;
    if (Math.abs(end - start) < 1e-6) {
      setDisplay(end);
      return;
    }
    const durationMs = 340;
    const t0 = performance.now();
    let raf = 0;

    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / durationMs);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(start + (end - start) * eased);
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        prevRef.current = end;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);

  return (
    <span className={cn("tabular-nums", className)}>
      {prefix}
      {display.toLocaleString(undefined, {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })}
      {suffix}
    </span>
  );
}

interface SpotlightCardProps extends HTMLMotionProps<"div"> {
  spotlightColor?: string;
  hoverLift?: boolean;
  tilt3d?: boolean;
  children: React.ReactNode;
}

export function SpotlightCard({
  spotlightColor = "rgba(56, 189, 248, 0.16)",
  hoverLift = false,
  tilt3d = false,
  className,
  children,
  onMouseMove,
  onMouseLeave,
  ...props
}: SpotlightCardProps) {
  const mouseX = useMotionValue(-1000);
  const mouseY = useMotionValue(-1000);
  const rawRx = useMotionValue(0);
  const rawRy = useMotionValue(0);
  const rotateX = useSpring(rawRx, { stiffness: 260, damping: 24 });
  const rotateY = useSpring(rawRy, { stiffness: 260, damping: 24 });
  const spotlight = useMotionTemplate`radial-gradient(320px circle at ${mouseX}px ${mouseY}px, ${spotlightColor}, transparent 72%)`;

  return (
    <motion.div
      whileHover={hoverLift ? { y: -3, transition: { type: "spring", stiffness: 380, damping: 28 } } : undefined}
      style={tilt3d ? { transformPerspective: 900, rotateX, rotateY } : undefined}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        mouseX.set(px);
        mouseY.set(py);
        if (tilt3d && rect.width > 0 && rect.height > 0) {
          rawRy.set(((px / rect.width) - 0.5) * 6.5);
          rawRx.set(-((py / rect.height) - 0.5) * 6.5);
        }
        onMouseMove?.(e);
      }}
      onMouseLeave={(e) => {
        if (tilt3d) {
          rawRx.set(0);
          rawRy.set(0);
        }
        onMouseLeave?.(e);
      }}
      className={cn(
        "group relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#070C14]/88 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_18px_44px_-16px_rgba(0,0,0,0.68)] backdrop-blur-xl transition-all duration-300 hover:border-sky-400/35",
        className,
      )}
      {...props}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/25 to-transparent"
      />
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-px rounded-2xl opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ background: spotlight }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/30 to-transparent opacity-0 transition-opacity duration-300 group-hover:opacity-100"
      />
      <div className="relative z-10 h-full">{children}</div>
    </motion.div>
  );
}

export function PulseDot({
  tone = "cyan",
  className,
}: {
  tone?: "cyan" | "emerald" | "amber" | "rose";
  className?: string;
}) {
  const tones = {
    cyan: "bg-sky-400",
    emerald: "bg-emerald-400",
    amber: "bg-amber-400",
    rose: "bg-rose-400",
  };
  return (
    <span className={cn("relative inline-flex h-2 w-2 items-center justify-center", className)}>
      <span className={cn("absolute inline-flex h-full w-full animate-ping rounded-full opacity-60", tones[tone])} />
      <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", tones[tone])} />
    </span>
  );
}

export function FadeIn({
  delay = 0,
  y = 12,
  className,
  children,
}: {
  delay?: number;
  y?: number;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}
