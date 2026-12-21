"use client";

import { Pause, Play, RotateCcw, Waves } from "lucide-react";

interface StormPlaybackBarProps {
  stormMinute: number;
  onMinuteChange: (m: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  showFlow: boolean;
  onToggleFlow: () => void;
  is3D: boolean;
  rainfallMmHr: number;
}

export default function StormPlaybackBar({
  stormMinute,
  onMinuteChange,
  isPlaying,
  onTogglePlay,
  showFlow,
  onToggleFlow,
  is3D,
  rainfallMmHr,
}: StormPlaybackBarProps) {
  return (
    <div className="absolute bottom-[82px] left-4 z-10 flex items-center gap-2.5 rounded-xl border border-white/[0.1] bg-[#060B13]/92 px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_12px_32px_rgba(0,0,0,0.6)] backdrop-blur-2xl xl:bottom-4 xl:left-1/2 xl:z-20 xl:-translate-x-1/2 xl:gap-3 xl:px-3.5">
      <button
        type="button"
        onClick={onTogglePlay}
        title={isPlaying ? "Pause storm playback" : "Play 0–60 min storm rise"}
        aria-label={isPlaying ? "Pause storm playback" : "Play 0–60 min storm rise"}
        className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-400 text-slate-950 transition hover:brightness-110"
      >
        {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="ml-0.5 h-3.5 w-3.5" />}
      </button>

      <div className="flex w-[132px] xl:w-[190px] flex-col">
        <div className="mb-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
          <span className="font-semibold text-[#E5E7EB]">T+{Math.round(stormMinute)} min</span>
          <span className="text-slate-400">
            {is3D ? "3D" : "2D"} · {rainfallMmHr} mm/hr
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={60}
          step={1}
          aria-label="Storm timeline minutes"
          value={Math.round(stormMinute)}
          onChange={(e) => onMinuteChange(Number(e.target.value))}
          className="w-full cursor-pointer"
        />
      </div>

      <button
        type="button"
        onClick={() => onMinuteChange(0)}
        title="Reset storm clock to T+0 min"
        aria-label="Reset storm clock to T+0 min"
        className="rounded-lg p-1 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
      >
        <RotateCcw className="h-3.5 w-3.5" />
      </button>

      <div className="h-4 w-px bg-white/[0.1]" />

      <button
        type="button"
        onClick={onToggleFlow}
        aria-pressed={showFlow}
        className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
          showFlow
            ? "border-sky-400/55 bg-sky-400/15 text-sky-200"
            : "border-white/[0.1] bg-white/[0.04] text-slate-300 hover:border-sky-400/40 hover:text-white"
        }`}
      >
        <Waves className="h-3.5 w-3.5" />
        Flow
      </button>
    </div>
  );
}
