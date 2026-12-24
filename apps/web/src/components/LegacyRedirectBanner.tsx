"use client";

import { useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { Info, X } from "lucide-react";

export function LegacyRedirectBanner() {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(searchParams.get("from") === "legacy");
  }, [searchParams]);

  if (!visible) return null;

  const dismiss = () => {
    setVisible(false);
    if (typeof window !== "undefined") {
      const next = new URLSearchParams(window.location.search);
      next.delete("from");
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
          This page moved to a shorter DrainScope URL (<code className="font-mono text-sky-200">{pathname}</code>). Please update your bookmark.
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
