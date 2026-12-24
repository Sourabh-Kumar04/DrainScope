"use client";

import { CloudLightning, Pause, Play, Waves } from "lucide-react";
import { Slider } from "@/components/ui/Slider";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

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
  rainfallPresets?: number[];
  rainMin?: number;
  rainMax?: number;
  rainStep?: number;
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
  rainfallPresets = [25, 60, 100, 140],
  rainMin = 10,
  rainMax = 150,
  rainStep = 5,
  onRainfallChange,
  forecast,
}: BottomControlDeckProps) {
  const mmLabel = String(Math.round(stormMinute)).padStart(2, "0");
  const moisturePct = Math.min(100, Math.max(8, Math.round(((forecast?.antecedent_72h_mm ?? 18) / 80) * 100)));

  return (
    <footer className="relative grid shrink-0 grid-cols-1 gap-3 border-t border-white/[0.08] bg-[#060A11]/92 px-4 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-2xl lg:grid-cols-12 lg:items-center">
      {/* 0-60 min storm playback timeline */}
      <div className="flex items-center gap-2.5 lg:col-span-5">
        <button
          type="button"
          onClick={onTogglePlay}
          title={isPlaying ? "Pause storm playback" : "Play 0–60 min storm rise"}
          aria-label={isPlaying ? "Pause storm playback" : "Play storm playback"}
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition ${
            isPlaying
              ? "border-amber-400/60 bg-amber-500/20 text-amber-200 shadow-[0_0_14px_rgba(245,158,11,0.25)] hover:bg-amber-500/30"
              : "border-sky-400/55 bg-gradient-to-br from-sky-400/25 to-cyan-500/20 text-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.22)] hover:from-sky-400 hover:to-cyan-300 hover:text-slate-950"
          }`}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
        </button>

        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
            <span className="text-slate-300">STORM TIMELINE (00:{mmLabel} / 01:00)</span>
            {stormMinute > 0 ? (
              <button
                type="button"
                onClick={() => onMinuteChange(0)}
                className="rounded border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.2 font-semibold text-sky-200 transition hover:bg-sky-500/25"
              >
                T+{Math.round(stormMinute)}M · Peak Reset
              </button>
            ) : (
              <span className="text-sky-300">1-HR PEAK</span>
            )}
          </div>
          <Slider
            value={Math.round(stormMinute)}
            onValueChange={onMinuteChange}
            min={0}
            max={60}
            step={1}
            ariaLabel="Storm playback minute"
          />
        </div>

        <button
          type="button"
          onClick={onToggleFlow}
          className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[10px] font-semibold transition ${
            showFlow
              ? "border-emerald-400/55 bg-emerald-500/20 text-emerald-200 shadow-[0_0_12px_rgba(16,185,129,0.2)]"
              : "border-white/[0.12] bg-white/[0.04] text-slate-300 hover:border-sky-400/45 hover:text-white"
          }`}
        >
          <Waves className="h-3 w-3" /> Flow Paths
        </button>
      </div>

      {/* Rainfall intensity presets + fine slider */}
      <div className="flex items-center gap-3 border-slate-800/80 lg:col-span-4 lg:border-l lg:pl-4">
        <div className="min-w-0 flex-1">
          <div className="mb-1 flex items-center justify-between font-mono text-[10px]">
            <span className="text-slate-400">RAINFALL INTENSITY</span>
            <span className="font-semibold text-sky-400">{rainfallMmHr} mm/hr</span>
          </div>
          <div className="flex items-center gap-2.5">
            <SegmentedControl
              value={rainfallMmHr}
              onChange={onRainfallChange}
              size="xs"
              layoutId="deck-rain-presets"
              ariaLabel="Rainfall presets"
              options={rainfallPresets.map((v) => ({ value: v, label: `${v}` }))}
            />
            <Slider
              value={rainfallMmHr}
              onValueChange={onRainfallChange}
              min={rainMin}
              max={rainMax}
              step={rainStep}
              ariaLabel="Rainfall intensity mm per hour"
              className="min-w-[80px] flex-1"
            />
          </div>
        </div>
      </div>

      {/* Open-Meteo 72h antecedent + forecast */}
      <div className="flex items-center justify-between gap-3 border-slate-800/80 lg:col-span-3 lg:border-l lg:pl-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between font-mono text-[10px]">
            <span className="flex items-center gap-1 text-slate-400">
              <CloudLightning className="h-3 w-3 text-sky-400" />
              OPEN-METEO 72H
            </span>
            <span className="truncate font-semibold text-slate-200">
              {forecast ? `${forecast.antecedent_72h_mm} mm past · ${forecast.forecast_72h_total_mm} mm next` : "Syncing…"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
            <div className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-300 transition-all" style={{ width: `${moisturePct}%` }} />
          </div>
        </div>
        {forecast && (
          <button
            type="button"
            onClick={() => onRainfallChange(forecast.recommended_sim_rain_mm_hr)}
            title="Apply Open-Meteo 72h storm rate (25 mm/hr minimum floor on dry days)"
            className="shrink-0 rounded-lg border border-amber-400/50 bg-amber-500/16 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/28 hover:text-white"
          >
            Live {forecast.recommended_sim_rain_mm_hr}mm
            {forecast.recommended_sim_rain_mm_hr <= 25 ? " (floor)" : ""}
          </button>
        )}
      </div>
    </footer>
  );
}
