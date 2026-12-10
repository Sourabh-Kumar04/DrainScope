"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, BookOpen, ChevronLeft, ChevronRight, Crosshair, Home, Keyboard, Map as MapIcon, Table2, Waves } from "lucide-react";

const NAV_ITEMS = [
  { href: "/map", label: "Flood Map", key: "1", icon: MapIcon, keepQuery: true },
  { href: "/hotspots", label: "Hotspots", key: "2", icon: Table2, keepQuery: true },
  { href: "/screener", label: "Site Check", key: "3", icon: Crosshair, keepQuery: true },
  { href: "/impact", label: "Park Impact", key: "4", icon: BarChart3, keepQuery: true },
  { href: "/about", label: "Data & Accuracy", key: "5", icon: BookOpen, keepQuery: false },
];

function WorkspaceNavInner() {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [expanded, setExpanded] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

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
        setShortcutsOpen((v) => !v);
        return;
      }
      if (e.key === "Escape") {
        setShortcutsOpen(false);
        return;
      }
      const hit = NAV_ITEMS.find((item) => item.key === e.key);
      if (hit) {
        router.push(hit.keepQuery ? `${hit.href}${scenarioQuery}` : hit.href);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, scenarioQuery]);

  return (
    <aside className={`relative z-30 flex h-screen shrink-0 flex-col justify-between border-r border-white/[0.08] bg-[#06090F] py-3 transition-[width] duration-200 ${expanded ? "w-[196px] px-3" : "w-[54px] items-center"}`}>
      <div className={`flex flex-col gap-3 ${expanded ? "w-full" : "items-center"}`}>
        <Link href="/" title="DrainScope Home" className={`flex items-center gap-2.5 text-[#22D3EE] transition hover:opacity-90 ${expanded ? "px-1" : "justify-center"}`}>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-[#0E1520]">
            <Waves className="h-4 w-4 text-[#22D3EE]" />
          </div>
          {expanded && <span className="text-xs font-bold tracking-[0.16em] text-white">DRAINSCOPE</span>}
        </Link>

        <div className="h-px w-full bg-white/[0.07]" />

        <nav className={`flex flex-col gap-1 ${expanded ? "w-full" : "items-center"}`}>
          {NAV_ITEMS.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.keepQuery ? `${item.href}${scenarioQuery}` : item.href}
                title={`${item.label} (${item.key})`}
                className={`group relative flex items-center rounded-lg transition ${expanded ? "justify-between px-2.5 py-2 text-xs font-medium" : "h-9 w-9 justify-center"} ${
                  active ? "bg-[#22D3EE]/12 text-[#22D3EE] ring-1 ring-inset ring-[#22D3EE]/30" : "text-slate-400 hover:bg-white/[0.05] hover:text-white"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  {expanded && <span className="truncate">{item.label}</span>}
                </span>
                {expanded ? (
                  <kbd className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-slate-400">{item.key}</kbd>
                ) : (
                  <span className="pointer-events-none absolute left-12 z-50 whitespace-nowrap rounded-md border border-white/10 bg-[#0D131D] px-2.5 py-1 text-[11px] font-medium text-white opacity-0 shadow-xl transition group-hover:opacity-100">
                    {item.label} <span className="ml-1 font-mono text-[10px] text-slate-400">[{item.key}]</span>
                  </span>
                )}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className={`flex flex-col gap-1 ${expanded ? "w-full" : "items-center"}`}>
        <button
          onClick={() => setShortcutsOpen((v) => !v)}
          title="Keyboard Shortcuts (?)"
          className={`flex items-center rounded-lg text-slate-400 transition hover:bg-white/[0.05] hover:text-white ${expanded ? "gap-2.5 px-2.5 py-2 text-xs" : "h-9 w-9 justify-center"}`}
        >
          <Keyboard className="h-4 w-4 shrink-0" />
          {expanded && <span>Shortcuts (?)</span>}
        </button>
        <button
          onClick={() => setExpanded((v) => !v)}
          title={expanded ? "Collapse" : "Expand"}
          className={`flex items-center rounded-lg text-slate-400 transition hover:bg-white/[0.05] hover:text-white ${expanded ? "gap-2.5 px-2.5 py-2 text-xs" : "h-9 w-9 justify-center"}`}
        >
          {expanded ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {expanded && <span>Collapse</span>}
        </button>
        <Link
          href="/"
          title="Home"
          className={`flex items-center rounded-lg text-slate-400 transition hover:bg-white/[0.05] hover:text-white ${expanded ? "gap-2.5 px-2.5 py-2 text-xs" : "h-9 w-9 justify-center"}`}
        >
          <Home className="h-4 w-4 shrink-0" />
          {expanded && <span>Home</span>}
        </Link>
      </div>

      {shortcutsOpen && (
        <div className="fixed bottom-16 left-16 z-50 w-64 rounded-2xl border border-white/15 bg-[#0B111B]/95 p-4 text-xs shadow-2xl backdrop-blur-xl">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-bold text-white">Keyboard Shortcuts</span>
            <button onClick={() => setShortcutsOpen(false)} className="text-[11px] text-slate-400 hover:text-white">Esc</button>
          </div>
          <div className="space-y-1.5 text-[11px] text-slate-300">
            {NAV_ITEMS.map((i) => (
              <div key={i.key} className="flex justify-between">
                <span>{i.label}</span>
                <kbd className="rounded border border-white/10 bg-white/[0.05] px-1.5 font-mono text-[10px] text-[#22D3EE]">{i.key}</kbd>
              </div>
            ))}
            <div className="flex justify-between border-t border-white/10 pt-1.5">
              <span>Close panel / modal</span>
              <kbd className="rounded border border-white/10 bg-white/[0.05] px-1.5 font-mono text-[10px] text-slate-400">Esc</kbd>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

export default function WorkspaceNav() {
  return (
    <Suspense fallback={<aside className="z-30 h-screen w-[54px] shrink-0 border-r border-white/[0.08] bg-[#06090F]" />}>
      <WorkspaceNavInner />
    </Suspense>
  );
}
