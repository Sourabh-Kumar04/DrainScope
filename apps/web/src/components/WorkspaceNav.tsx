"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, BookOpen, Crosshair, Keyboard, Map as MapIcon, Table2 } from "lucide-react";
import { motion } from "motion/react";
import { useOidcSession } from "@/lib/oidc-context";
import { useCatchment } from "@/lib/catchment-context";
import { PulseDot } from "@/components/ui/MotionPrimitives";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";

const NAV_ITEMS = [
  { href: "/map", label: "Model Map", key: "1", icon: MapIcon, keepQuery: true },
  { href: "/hotspots", label: "Hotspots", key: "2", icon: Table2, keepQuery: true },
  { href: "/screener", label: "Site Check", key: "3", icon: Crosshair, keepQuery: true },
  { href: "/impact", label: "Park Impact", key: "4", icon: BarChart3, keepQuery: true },
  { href: "/about", label: "Accuracy", key: "5", icon: BookOpen, keepQuery: true },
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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setShortcutsOpen(false);
        return;
      }
      const hit = NAV_ITEMS.find((item) => item.key === e.key);
      if (hit) router.push(hit.keepQuery ? `${hit.href}${getLiveScenarioQuery()}` : hit.href);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);

  const extentLabel = activeCatchment
    ? `${activeCatchment.display_name} · ${Math.round(activeCatchment.area_km2).toLocaleString()} km²`
    : "Delhi NCR · 3,600 km²";

  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#06090F]/95 px-3 backdrop-blur-xl sm:px-4">
      <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
        <Link href={`/${scenarioQuery}`} className="group flex shrink-0 items-center gap-2 transition hover:opacity-95">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-500/10 text-sky-400 shadow-inner transition group-hover:border-sky-400">
            <Crosshair className="h-3.5 w-3.5" />
          </span>
          <span className="font-mono text-xs font-bold tracking-[0.18em] text-slate-100">DRAINSCOPE</span>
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
              <Icon className={`relative z-10 h-3.5 w-3.5 shrink-0 ${active ? "text-sky-400" : "text-slate-500"}`} />
              <span className="relative z-10 hidden whitespace-nowrap md:inline">{item.label}</span>
            </Link>
          );
        })}

        <div className="mx-1.5 hidden h-4 w-px bg-slate-800 sm:block" />

        <Popover open={shortcutsOpen} onOpenChange={setShortcutsOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 ${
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
              {NAV_ITEMS.map((i) => (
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
