import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { ProjectionYear } from "./types";

export function parseProjectionYear(raw: string | null, fallback: ProjectionYear = 0): ProjectionYear {
  if (raw === null) return fallback;
  const n = Number(raw);
  return n === 2 || n === 5 || n === 10 ? n : 0;
}

export function useScenarioParams(defaults?: { yr?: ProjectionYear; nbs?: number }) {
  const sp = useSearchParams();
  const [rain, setRain] = useState(() => Math.min(150, Math.max(10, Number(sp.get("rain")) || 60)));
  const [yr, setYr] = useState<ProjectionYear>(() => parseProjectionYear(sp.get("yr"), defaults?.yr ?? 0));
  const [nbsPct, setNbsPct] = useState(() => {
    const raw = sp.get("nbs");
    return raw === null ? (defaults?.nbs ?? 0) : Math.min(40, Math.max(0, Number(raw) || 0));
  });
  const [parkDetention, setParkDetention] = useState(() => sp.get("park") === "1");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    params.set("rain", String(rain));
    params.set("yr", String(yr));
    params.set("nbs", String(nbsPct));
    if (parkDetention) params.set("park", "1");
    else params.delete("park");
    const next = `${window.location.pathname}?${params.toString()}`;
    if (next !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", next);
    }
  }, [rain, yr, nbsPct, parkDetention]);

  return { rain, setRain, yr, setYr, nbsPct, setNbsPct, parkDetention, setParkDetention };
}
