import { cn } from "@/lib/cn";

interface BrandMarkProps {
  size?: "sm" | "md";
  className?: string;
}

export function BrandMark({ size = "sm", className }: BrandMarkProps) {
  const iconBox = size === "md" ? "h-8 w-8 rounded-xl" : "h-7 w-7 rounded-lg";
  const svgSize = size === "md" ? 20 : 18;
  const wordSize = size === "md" ? "text-[17px]" : "text-[15px]";

  return (
    <span className={cn("inline-flex items-center gap-2.5 select-none", className)}>
      <span
        className={cn(
          "relative flex shrink-0 items-center justify-center overflow-hidden border border-sky-400/35 bg-gradient-to-br from-sky-500/20 via-[#0A1626] to-cyan-500/15 shadow-[0_0_18px_rgba(56,189,248,0.18),inset_0_1px_0_rgba(255,255,255,0.14)]",
          iconBox,
        )}
      >
        <svg
          width={svgSize}
          height={svgSize}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          className="relative z-10"
        >
          {/* Layered topographic elevation contours */}
          <path
            d="M3 16.5C6.2 13.5 9.2 18.8 12.6 15.2C15.5 12.1 18.2 14.8 21 11.8"
            stroke="rgba(125,211,252,0.55)"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M3 12C6.4 8.8 9.6 14 13.2 10.2C16 7.2 18.4 9.5 21 6.8"
            stroke="url(#ds-flow-grad)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M5 19.5C8 17.5 11.2 20.5 14.8 18.2C17.2 16.6 19 17.4 20.5 15.8"
            stroke="rgba(56,189,248,0.3)"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          {/* Focal hydro telemetry node */}
          <circle cx="13.2" cy="10.2" r="2.2" fill="#38BDF8" />
          <circle cx="13.2" cy="10.2" r="4.2" stroke="rgba(56,189,248,0.35)" strokeWidth="1" />
          <defs>
            <linearGradient id="ds-flow-grad" x1="3" y1="12" x2="21" y2="7" gradientUnits="userSpaceOnUse">
              <stop stopColor="#38BDF8" />
              <stop offset="0.55" stopColor="#22D3EE" />
              <stop offset="1" stopColor="#67E8F9" />
            </linearGradient>
          </defs>
        </svg>
      </span>
      <span
        className={cn(
          "font-display flex items-baseline leading-none tracking-[-0.03em]",
          wordSize,
        )}
      >
        <span className="font-semibold text-white">Drain</span>
        <span className="bg-gradient-to-r from-sky-300 via-cyan-300 to-sky-400 bg-clip-text font-bold text-transparent">
          Scope
        </span>
      </span>
    </span>
  );
}
