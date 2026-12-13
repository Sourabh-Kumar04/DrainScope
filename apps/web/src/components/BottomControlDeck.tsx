"use client";

import { CloudLightning, Pause, Play, RotateCcw, Waves } from "lucide-react";
import ForecastFreshness from "@/components/ForecastFreshness";

export interface CatchmentForecastInfo {
  source: "open_meteo_live" | "fallback_monsoon_reference";
  retrieved_at_utc: string;
  cache_age_seconds: number;
  antecedent_72h_mm: number;
  moisture_regime: "Dry" | "Moderate" | "Saturated";
  forecast_72h_total_mm: number;
  peak_1h_mm_hr: number;
  recommended_sim_rain_mm_hr: number;
}

interface BottomControlDeckProps {
  stormMinute: number;
  onMinuteChange: (m: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  showFlow: boolean;
  onToggleFlow: () => void;
  rainfallMmHr: number;
  onRainfallChange: (mm: number) => void;
  forecast: CatchmentForecastInfo | null;
}

export default function BottomControlDeck({
  stormMinute,
  onMinuteChange,
  isPlaying,
  onTogglePlay,
  showFlow,
  onToggleFlow,
  rainfallMmHr,
  onRainfallChange,
  forecast,
}: BottomControlDeckProps) {
  const mmLabel = String(Math.round(stormMinute)).padStart(2, "0");
  const moisturePct = Math.min(100, Math.max(8, Math.round(((forecast?.antecedent_72h_mm ?? 18) / 80) * 100)));

  return (
    <footer className="grid shrink-0 grid-cols-1 gap-3 border-t border-[#223042] bg-[#0F1622] px-4 py-2.5 lg:grid-cols-12 lg:items-center">
      <div className="flex items-center gap-3 lg:col-span-5">
        <button
          type="button"
          onClick={onTogglePlay}
          title={isPlaying ? "Pause storm playback" : "Play 0–60 min storm rise"}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#5BB4F8]/60 bg-[#17263A] text-[#5BB4F8] transition hover:bg-[#5BB4F8] hover:text-[#071018]"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
        </button>

        <div className="flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
            <span className="text-[#CBD5E1]">STORM TIMELINE (00:{mmLabel} / 01:00)</span>
            <span className="text-[#7D92AA]">{stormMinute <= 0 ? "1-HR PEAK VIEW" : `T+${Math.round(stormMinute)} MIN`}</span>
          </div>
          <input
            type="range"
            min={0}
            max={60}
            step={1}
            value={Math.round(stormMinute)}
            onChange={(e) => onMinuteChange(Number(e.target.value))}
            className="w-full cursor-pointer"
          />
        </div>

        <button
          type="button"
          onClick={() => onMinuteChange(0)}
          title="Reset storm timeline"
          className="rounded border border-[#223042] bg-[#0B1017] p-1.5 text-slate-400 hover:text-white"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={onToggleFlow}
          className={`inline-flex shrink-0 items-center gap-1 rounded border px-2.5 py-1 font-mono text-[10px] font-medium transition ${
            showFlow
              ? "border-[#5BB4F8]/60 bg-[#17263A] text-[#5BB4F8]"
              : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
          }`}
        >
          <Waves className="h-3 w-3" /> Flow
        </button>
      </div>

      <div className="flex items-center gap-3 border-[#223042] lg:col-span-4 lg:border-l lg:pl-4">
        <div className="flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
            <span className="text-[#7D92AA]">RAINFALL INTENSITY</span>
            <span className="font-semibold text-[#5BB4F8]">{rainfallMmHr} mm/hr</span>
          </div>
          <div className="flex items-center gap-2">
            <div className="grid grid-cols-4 gap-1 font-mono text-[10px]">
              {[25, 60, 100, 140].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => onRainfallChange(v)}
                  className={`rounded border px-1.5 py-0.5 transition ${
                    rainfallMmHr === v
                      ? "border-[#5BB4F8]/60 bg-[#17263A] font-semibold text-[#5BB4F8]"
                      : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            <input
              type="range"
              min={10}
              max={150}
              step={5}
              value={rainfallMmHr}
              onChange={(e) => onRainfallChange(Number(e.target.value))}
              className="flex-1 cursor-pointer"
            />
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-[#223042] lg:col-span-3 lg:border-l lg:pl-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between font-mono text-[10px]">
            <span className="flex items-center gap-1 text-[#7D92AA]">
              <CloudLightning className="h-3 w-3 text-[#5BB4F8]" />
              RAINFALL · ANTECEDENT &amp; NEXT 72H
            </span>
            <span className="font-semibold text-white">
              {forecast ? `${forecast.antecedent_72h_mm} mm antecedent · ${forecast.forecast_72h_total_mm} mm forecast` : "Syncing…"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#0B1017]">
            <div className="h-full rounded-full bg-[#5BB4F8]" style={{ width: `${moisturePct}%` }} />
          </div>
          {forecast && <p className="mt-1 text-[9px] text-slate-500"><ForecastFreshness source={forecast.source} retrievedAtUtc={forecast.retrieved_at_utc} cacheAgeSeconds={forecast.cache_age_seconds} /></p>}
        </div>
        {forecast && (
          <button
            type="button"
            onClick={() => onRainfallChange(forecast.recommended_sim_rain_mm_hr)}
            title="Apply Open-Meteo recommended storm rate"
            className="shrink-0 rounded border border-[#5BB4F8]/45 bg-[#17263A] px-2.5 py-1.5 font-mono text-[10px] font-semibold text-[#7DD3FC] transition hover:border-[#5BB4F8] hover:text-white"
          >
            Live {forecast.recommended_sim_rain_mm_hr}mm
          </button>
        )}
      </div>
    </footer>
  );
}
