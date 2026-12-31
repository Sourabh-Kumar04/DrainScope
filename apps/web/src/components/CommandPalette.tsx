"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  ClipboardList,
  CloudRain,
  Compass,
  Crosshair,
  GitCompareArrows,
  Loader2,
  Map as MapIcon,
  MapPin,
  Search,
  Table2,
  X,
} from "lucide-react";
import { searchCatchmentFeatures } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { SearchResultItem } from "@/lib/types";

interface PaletteCommand {
  id: string;
  label: string;
  hint: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
}

const COMMANDS: PaletteCommand[] = [
  { id: "map", label: "Model Map (3D Workspace)", hint: "Shortcut 1", href: "/map", icon: MapIcon },
  { id: "hotspots", label: "Hotspots Register", hint: "Shortcut 2", href: "/hotspots", icon: Table2 },
  { id: "screener", label: "Portfolio Site Check", hint: "Shortcut 3", href: "/screener", icon: Crosshair },
  { id: "impact", label: "Park Impact & NbS ROI", hint: "Shortcut 4", href: "/impact", icon: BarChart3 },
  { id: "about", label: "Accuracy & Methodology", hint: "Shortcut 5", href: "/about", icon: BookOpen },
  { id: "compare", label: "Compare Scenarios", hint: "Shortcut 6", href: "/compare", icon: GitCompareArrows },
  { id: "incidents", label: "Field Incidents Queue", hint: "Shortcut 7", href: "/incidents", icon: ClipboardList },
  { id: "alerts", label: "Live Rainfall Alerts", hint: "Shortcut 8", href: "/alerts", icon: CloudRain },
  { id: "zone", label: "Zone Engineering Dossier", hint: "Dossier", href: "/zone", icon: BookOpen },
  { id: "storm-100", label: "Simulate 100 mm/hr Severe Storm", hint: "Preset", href: "/map?rain=100", icon: Compass },
  { id: "storm-140", label: "Simulate 140 mm/hr Cloudburst", hint: "Preset", href: "/map?rain=140&yr=5", icon: Compass },
];

const featureHref = (item: SearchResultItem) =>
  item.layer === "zone"
    ? `/map?zone=${encodeURIComponent(item.id)}`
    : `/map?lat=${item.lat}&lng=${item.lng}&zoom=14.5&label=${encodeURIComponent(item.name)}`;

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
}) {
  const router = useRouter();
  const { slug } = useCatchment();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [geoResults, setGeoResults] = useState<SearchResultItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(!open);
      } else if (e.key === "Escape" && open) {
        onOpenChange(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onOpenChange]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setGeoResults([]);
      setSearching(false);
      setActiveIndex(0);
      return;
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setGeoResults([]);
      setSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setSearching(true);
      searchCatchmentFeatures(slug, q, 8, controller.signal)
        .then((res) => {
          if (!controller.signal.aborted) setGeoResults(res.results);
        })
        .catch(() => {
          if (!controller.signal.aborted) setGeoResults([]);
        })
        .finally(() => {
          if (!controller.signal.aborted) setSearching(false);
        });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setSearching(false);
    };
  }, [open, slug, query]);

  const filteredCommands = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return COMMANDS;
    return COMMANDS.filter(
      (c) => c.label.toLowerCase().includes(q) || c.hint.toLowerCase().includes(q),
    );
  }, [query]);

  const allTargets = useMemo(
    () => [
      ...filteredCommands.map((c) => c.href),
      ...geoResults.map(featureHref),
    ],
    [filteredCommands, geoResults],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [query, allTargets.length]);

  if (!open) return null;

  const go = (href: string) => {
    onOpenChange(false);
    if (
      typeof window !== "undefined" &&
      window.location.pathname === "/map" &&
      (href.startsWith("/map?zone=") || href.startsWith("/map?lat="))
    ) {
      window.dispatchEvent(new CustomEvent("drainscope:map-nav", { detail: href }));
      return;
    }
    router.push(href);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (allTargets.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % allTargets.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((idx) => (idx - 1 + allTargets.length) % allTargets.length);
    } else if (e.key === "Enter") {
      const target = allTargets[activeIndex];
      if (target) {
        e.preventDefault();
        go(target);
      }
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 px-4 pt-20 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Quick command palette"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.12] bg-[#070C15]/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_24px_64px_rgba(0,0,0,0.8)] backdrop-blur-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-sky-400/40 to-transparent"
        />
        <div className="flex items-center gap-2.5 border-b border-white/[0.08] px-3.5 py-3">
          <Search className="h-4 w-4 shrink-0 text-sky-400" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder="Jump to page, storm preset, or search underpass / drain..."
            className="w-full bg-transparent text-xs text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {searching && <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />}
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            aria-label="Close command palette"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto p-2">
          {filteredCommands.length > 0 && (
            <div className="mb-2">
              <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Navigation &amp; Presets
              </div>
              {filteredCommands.map((cmd, idx) => {
                const Icon = cmd.icon;
                const isSelected = activeIndex === idx;
                return (
                  <button
                    key={cmd.id}
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => go(cmd.href)}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      isSelected
                        ? "bg-sky-500/18 text-white ring-1 ring-sky-400/35"
                        : "text-slate-200 hover:bg-sky-500/12 hover:text-white"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-3.5 w-3.5 text-sky-400" />
                      <span>{cmd.label}</span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">{cmd.hint}</span>
                  </button>
                );
              })}
            </div>
          )}

          {geoResults.length > 0 && (
            <div>
              <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
                Catchment Features
              </div>
              {geoResults.map((item, idx) => {
                const globalIdx = filteredCommands.length + idx;
                const isSelected = activeIndex === globalIdx;
                return (
                  <button
                    key={`${item.layer}-${item.id}`}
                    type="button"
                    onMouseEnter={() => setActiveIndex(globalIdx)}
                    onClick={() => go(featureHref(item))}
                    className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-xs transition ${
                      isSelected
                        ? "bg-sky-500/18 text-white ring-1 ring-sky-400/35"
                        : "text-slate-200 hover:bg-sky-500/12 hover:text-white"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                      <span className="truncate">{item.name}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] capitalize text-slate-400">
                      {item.layer}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {filteredCommands.length === 0 && geoResults.length === 0 && !searching && (
            <div className="px-3 py-6 text-center text-xs text-slate-400">
              No matching pages or catchment features.
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.06] bg-black/30 px-3.5 py-2 font-mono text-[10px] text-slate-400">
          <span>↑↓ Navigate · ↵ Open</span>
          <span>Esc Close</span>
        </div>
      </div>
    </div>
  );
}
