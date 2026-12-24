"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Info, X } from "lucide-react";

export function LegacyRedirectBanner() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [mode, setMode] = useState<"legacy" | "barapullah" | null>(null);

  useEffect(() => {
    const from = searchParams.get("from");
    const catchment = searchParams.get("catchment");
    if (from === "barapullah" || catchment === "barapullah") setMode("barapullah");
    else if (from === "legacy") setMode("legacy");
    else setMode(null);
  }, [searchParams]);

  if (!mode) return null;

  const dismiss = () => {
    setMode(null);
    if (typeof window !== "undefined") {
      const next = new URLSearchParams(window.location.search);
      next.delete("from");
      next.delete("catchment");
      const qs = next.toString();
      try {
        window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname);
      } catch {
        // Ignore history restrictions in embedded frames.
      }
    }
  };

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 border-b border-sky-400/25 bg-sky-500/10 px-4 py-2 text-xs text-sky-100 backdrop-blur-md"
    >
      <div className="flex items-center gap-2">
        <Info className="h-3.5 w-3.5 shrink-0 text-sky-300" />
        <span>
          {mode === "barapullah" ? (
            <>
              The legacy Barapullah-only view has been superseded by the unified <strong className="text-sky-200">Delhi NCR (3,600 km²)</strong> catchment.
            </>
          ) : (
            <>
              This page moved to a shorter DrainScope URL (<code className="font-mono text-sky-200">{pathname}</code>). Please update your bookmark.
            </>
          )}
        </span>
      </div>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss redirect notice"
        className="rounded-md p-1 text-sky-200/80 transition hover:bg-white/10 hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
