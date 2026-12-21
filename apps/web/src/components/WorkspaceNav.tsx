"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  ClipboardList,
  CloudRain,
  Crosshair,
  GitCompareArrows,
  Keyboard,
  Map as MapIcon,
  Search,
  Table2,
} from "lucide-react";
import { motion } from "motion/react";
import { useOidcSession } from "@/lib/oidc-context";
import { useCatchment } from "@/lib/catchment-context";
import { PulseDot } from "@/components/ui/MotionPrimitives";
import { BrandMark } from "@/components/BrandMark";
import { CommandPalette } from "@/components/CommandPalette";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";

const NAV_ITEMS = [
  { href: "/map", label: "Model Map", key: "1", icon: MapIcon, keepQuery: true },
  { href: "/hotspots", label: "Hotspots", key: "2", icon: Table2, keepQuery: true },
  { href: "/screener", label: "Site Check", key: "3", icon: Crosshair, keepQuery: true },
  { href: "/impact", label: "Park Impact", key: "4", icon: BarChart3, keepQuery: true },
  { href: "/about", label: "Accuracy", key: "5", icon: BookOpen, keepQuery: true },
];

const MORE_ITEMS = [
  { href: "/compare", label: "Compare", key: "6", icon: GitCompareArrows },
  { href: "/incidents", label: "Incidents", key: "7", icon: ClipboardList },
  { href: "/alerts", label: "Alerts", key: "8", icon: CloudRain },
];

function getLiveScenarioQuery(): string {
  const current = new URLSearchParams(window.location.search);
  const params = new URLSearchParams();
  for (const k of ["rain", "yr", "nbs", "park"]) {
    const v = current.get(k);
    if (v) params.set(k, v);
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}

function WorkspaceNavInner() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const { configured, loading: authLoading, user, login, logout } = useOidcSession();
  const { activeCatchment } = useCatchment();

  const scenarioQuery = (() => {
    const params = new URLSearchParams();
    for (const k of ["rain", "yr", "nbs", "park"]) {
      const v = searchParams.get(k);
      if (v) params.set(k, v);
    }
    const qs = params.toString();
    return qs ? `?${qs}` : "";
  })();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target?.isContentEditable || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setShortcutsOpen(false);
        setMoreOpen(false);
        setPaletteOpen(false);
        return;
      }
      if (paletteOpen || shortcutsOpen || moreOpen) return;
      const hit = [...NAV_ITEMS, ...MORE_ITEMS].find((item) => item.key === e.key);
      if (hit) router.push(`${hit.href}${getLiveScenarioQuery()}`);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, paletteOpen, shortcutsOpen, moreOpen]);

  const extentLabel = activeCatchment
    ? `${activeCatchment.display_name} · ${Math.round(activeCatchment.area_km2).toLocaleString()} km²`
    : "Delhi NCR · 3,600 km²";

  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#05080F]/82 px-3 shadow-[0_1px_0_rgba(255,255,255,0.03)] backdrop-blur-2xl sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <Link href={`/${scenarioQuery}`} className="group flex shrink-0 items-center transition hover:opacity-95">
          <BrandMark size="sm" />
        </Link>

        <span className="hidden items-center gap-1.5 rounded-full border border-slate-800 bg-slate-900/90 px-2.5 py-0.5 font-mono text-[10px] text-sky-300 sm:inline-flex">
          <PulseDot tone="cyan" />
          <span className="truncate">{extentLabel}</span>
        </span>
      </div>

      <nav aria-label="Primary studio workspace" className="flex h-full items-center gap-0.5 sm:gap-1">
        {NAV_ITEMS.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.keepQuery ? `${item.href}${scenarioQuery}` : item.href}
              onClick={(e) => {
                if (!item.keepQuery) return;
                e.preventDefault();
                router.push(`${item.href}${getLiveScenarioQuery()}`);
              }}
              title={`${item.label} (${item.key})`}
              aria-current={active ? "page" : undefined}
              className={`relative flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 sm:px-3 ${
                active ? "text-slate-50" : "text-slate-400 hover:text-slate-100"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="studio-tab-pill"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg border border-sky-500/35 bg-sky-500/12 shadow-sm"
                />
              )}
              <Icon className={`relative z-10 h-3.5 w-3.5 shrink-0 ${active ? "text-sky-400" : "text-slate-400"}`} />
              <span className="relative z-10 hidden whitespace-nowrap md:inline">{item.label}</span>
            </Link>
          );
        })}

        <Popover open={moreOpen} onOpenChange={setMoreOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="More tools"
              className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
                moreOpen || MORE_ITEMS.some((m) => pathname === m.href || pathname.startsWith(`${m.href}/`))
                  ? "border-sky-500/40 bg-sky-500/12 text-sky-200"
                  : "border-transparent text-slate-400 hover:border-slate-800 hover:bg-slate-900 hover:text-slate-100"
              }`}
            >
              <span className="hidden sm:inline">More</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-48 p-1.5">
            {MORE_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              return (
                <Link
                  key={item.href}
                  href={`${item.href}${scenarioQuery}`}
                  aria-current={active ? "page" : undefined}
                  onClick={() => setMoreOpen(false)}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
                    active ? "bg-sky-500/15 text-sky-200" : "text-slate-300 hover:bg-slate-800/70 hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <Icon className={`h-3.5 w-3.5 ${active ? "text-sky-400" : "text-slate-400"}`} />
                    {item.label}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">{item.key}</span>
                </Link>
              );
            })}
          </PopoverContent>
        </Popover>

        <div className="mx-1.5 hidden h-4 w-px bg-slate-800 sm:block" />

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          title="Quick command palette (Ctrl+K)"
          aria-label="Open quick search and command palette"
          className="hidden h-8 items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2.5 text-[11px] text-slate-400 transition hover:border-sky-400/45 hover:bg-white/[0.06] hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 lg:inline-flex"
        >
          <Search className="h-3 w-3 text-sky-400" />
          <span className="hidden xl:inline">Search…</span>
          <kbd className="rounded border border-white/[0.1] bg-slate-950/80 px-1 py-0.5 font-mono text-[9px] text-slate-300">
            ⌘K
          </kbd>
        </button>

        <Popover open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
              className={`hidden h-8 w-8 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 sm:inline-flex ${
                shortcutsOpen
                  ? "border-sky-500/50 bg-sky-500/15 text-sky-300"
                  : "border-transparent text-slate-400 hover:border-slate-800 hover:bg-slate-900 hover:text-slate-100"
              }`}
            >
              <Keyboard className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 p-3.5">
            <div className="mb-2.5 flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
                Keyboard Shortcuts
              </span>
              <span className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                ?
              </span>
            </div>
            <dl className="space-y-1.5 text-[11px]">
              {[...NAV_ITEMS, ...MORE_ITEMS].map((i) => (
                <div key={i.key} className="flex items-center justify-between">
                  <dt className="text-slate-400">{i.label}</dt>
                  <dd className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                    {i.key}
                  </dd>
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-slate-800 pt-1.5">
                <dt className="text-slate-400">Focus zone / corridor jump</dt>
                <dd className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-sky-400">
                  /
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-400">Close modal / drawer</dt>
                <dd className="rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  Esc
                </dd>
              </div>
            </dl>
          </PopoverContent>
        </Popover>

        {configured && (
          <button
            type="button"
            onClick={() => void (user ? logout() : login())}
            disabled={authLoading}
            className="ml-1 rounded-lg border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[10px] text-slate-300 transition hover:border-slate-700 hover:text-white disabled:opacity-50"
          >
            {authLoading ? "Checking…" : user ? "Sign out" : "Sign in"}
          </button>
        )}
      </nav>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </header>
  );
}

export default function WorkspaceNav() {
  return (
    <Suspense fallback={<header className="z-40 h-12 shrink-0 border-b border-slate-800/80 bg-[#06090F]" />}>
      <WorkspaceNavInner />
    </Suspense>
  );
}
