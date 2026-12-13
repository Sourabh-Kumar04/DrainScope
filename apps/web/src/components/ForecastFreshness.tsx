"use client";

import { useEffect, useState } from "react";

interface ForecastFreshnessProps {
  source: "open_meteo_live" | "fallback_monsoon_reference";
  retrievedAtUtc: string;
  cacheAgeSeconds: number;
}

function formatAge(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

export default function ForecastFreshness({ source, retrievedAtUtc, cacheAgeSeconds }: ForecastFreshnessProps) {
  const [ageSeconds, setAgeSeconds] = useState(Math.max(0, Math.floor(cacheAgeSeconds)));

  useEffect(() => {
    const startedAt = Date.now();
    const updateAge = () => setAgeSeconds(Math.max(0, Math.floor(cacheAgeSeconds + (Date.now() - startedAt) / 1000)));
    updateAge();
    const timer = window.setInterval(updateAge, 30_000);
    return () => window.clearInterval(timer);
  }, [retrievedAtUtc, cacheAgeSeconds]);

  const staleLiveResponse = source === "open_meteo_live" && ageSeconds >= 900;
  const label = source === "open_meteo_live" ? "Open-Meteo response retrieved" : "Seasonal reference response";

  return (
    <span title={`DrainScope response retrieval time (UTC): ${retrievedAtUtc}. This is not the weather model run time.`} className={staleLiveResponse ? "text-amber-300" : "text-slate-500"}>
      {label} {formatAge(ageSeconds)} ago
      {staleLiveResponse && " · stale; automatic refresh is enabled"}
    </span>
  );
}
