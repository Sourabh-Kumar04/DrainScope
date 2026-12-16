"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { fetchCatchments } from "./api";
import type { CatchmentMeta } from "./types";

interface CatchmentContextValue {
  catchments: CatchmentMeta[];
  activeCatchment: CatchmentMeta | null;
  slug: string;
  setCatchmentSlug: (nextSlug: string) => void;
  loading: boolean;
}

const CatchmentContext = createContext<CatchmentContextValue | null>(null);

export function CatchmentProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const requestedSlug = (searchParams.get("catchment") || "").trim().toLowerCase();

  const [catchments, setCatchments] = useState<CatchmentMeta[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    fetchCatchments(controller.signal)
      .then((rows) => {
        if (!controller.signal.aborted && Array.isArray(rows)) setCatchments(rows);
      })
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  const activeCatchment = useMemo(() => {
    if (catchments.length === 0) return null;
    if (requestedSlug) {
      const hit = catchments.find((c) => c.slug === requestedSlug);
      if (hit) return hit;
    }
    return catchments.find((c) => c.slug === "delhi-ncr") ?? catchments[0];
  }, [catchments, requestedSlug]);

  const slug = activeCatchment?.slug || requestedSlug || "";

  const setCatchmentSlug = useCallback(
    (nextSlug: string) => {
      const params = new URLSearchParams(window.location.search);
      params.set("catchment", nextSlug);
      params.delete("zone");
      const target = catchments.find((c) => c.slug === nextSlug);
      if (target) {
        params.set("rain", String(target.default_rainfall_mm_hr));
      }
      router.push(`${pathname}?${params.toString()}`);
    },
    [catchments, pathname, router],
  );

  const value = useMemo<CatchmentContextValue>(
    () => ({ catchments, activeCatchment, slug, setCatchmentSlug, loading }),
    [catchments, activeCatchment, slug, setCatchmentSlug, loading],
  );

  return <CatchmentContext.Provider value={value}>{children}</CatchmentContext.Provider>;
}

export function useCatchment(): CatchmentContextValue {
  const ctx = useContext(CatchmentContext);
  if (!ctx) throw new Error("useCatchment must be used inside CatchmentProvider");
  return ctx;
}
