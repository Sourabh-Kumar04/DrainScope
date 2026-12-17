"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { fetchCatchments } from "./api";
import type { CatchmentMeta } from "./types";

interface CatchmentContextValue {
  catchments: CatchmentMeta[];
  activeCatchment: CatchmentMeta | null;
  slug: string;
  setCatchmentSlug: (nextSlug: string) => void;
  loading: boolean;
}

const DEFAULT_SLUG = "delhi-ncr";
const CatchmentContext = createContext<CatchmentContextValue | null>(null);

export function CatchmentProvider({ children }: { children: React.ReactNode }) {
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
    return catchments.find((c) => c.slug === DEFAULT_SLUG) ?? catchments[0];
  }, [catchments]);

  const slug = activeCatchment?.slug || DEFAULT_SLUG;

  // Unified Delhi NCR ("Option A") studio: retain setter signature for backwards compatibility.
  const setCatchmentSlug = useCallback(() => {}, []);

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
