"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { BarChart3, BookOpen, Crosshair, Keyboard, Map as MapIcon, Table2 } from "lucide-react";
import { motion } from "motion/react";
import { useOidcSession } from "@/lib/oidc-context";
import { useCatchment } from "@/lib/catchment-context";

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
  for (const k of ["catchment", "rain", "yr", "nbs", "park"]) {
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
  const { catchments, slug, setCatchmentSlug } = useCatchment();

  const scenarioQuery = (() => {
    const params = new URLSearchParams();
    for (const k of ["catchment", "rain", "yr", "nbs", "park"]) {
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

  return (
    <header className="relative z-40 flex h-12 shrink-0 items-center justify-between border-b border-[#223042] bg-[#0B1017] px-4">
      <div className="flex min-w-0 items-center gap-3">
        <Link href={`/${scenarioQuery}`} className="flex shrink-0 items-center gap-2.5 transition hover:opacity-90">
          <span className="flex h-6 w-6 items-center justify-center rounded border border-[#5BB4F8]/40 bg-[#101722] text-[#5BB4F8]">
            <Crosshair className="h-3.5 w-3.5" />
          </span>
          <span className="font-mono text-xs font-bold tracking-[0.16em] text-white">DRAINSCOPE</span>
        </Link>

        {catchments.length > 0 && (
          slug === "delhi-ncr" || catchments.length === 1 ? (
            <span className="rounded border border-[#223042] bg-[#101722] px-2.5 py-1 font-mono text-[11px] text-[#7DD3FC]">
              {(catchments.find((c) => c.slug === slug) ?? catchments[0]).display_name} ·{" "}
              {Math.round((catchments.find((c) => c.slug === slug) ?? catchments[0]).area_km2).toLocaleString()} km²
            </span>
          ) : (
            <select
              aria-label="Select catchment area"
              value={slug}
              onChange={(e) => setCatchmentSlug(e.target.value)}
              className="rounded border border-[#223042] bg-[#101722] px-2 py-1 font-mono text-[11px] text-[#7DD3FC] outline-none transition hover:border-[#5BB4F8] focus:border-[#5BB4F8]"
            >
              {catchments.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.display_name} ({c.area_km2} km²)
                </option>
              ))}
            </select>
          )
        )}
      </div>

      <nav className="flex h-full items-center gap-1">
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
              className={`relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-3 text-xs font-medium transition ${
                active ? "text-white" : "text-[#8BA0B8] hover:text-white"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="studio-tab-pill"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className="absolute inset-x-1 bottom-1.5 top-1.5 rounded-md border border-[#5BB4F8]/45 bg-[#17263A]"
                />
              )}
              <Icon className={`relative z-10 h-3.5 w-3.5 shrink-0 ${active ? "text-[#5BB4F8]" : "text-[#647B94]"}`} />
              <span className="relative z-10 hidden whitespace-nowrap md:inline">{item.label}</span>
            </Link>
          );
        })}

        <div className="mx-1.5 h-4 w-px bg-[#223042]" />

        <button
          type="button"
          onClick={() => setShortcutsOpen((v) => !v)}
          title="Keyboard Shortcuts (?)"
          aria-label="Keyboard Shortcuts"
          className={`rounded border p-1.5 transition ${
            shortcutsOpen
              ? "border-[#5BB4F8]/60 bg-[#142030] text-[#5BB4F8]"
              : "border-transparent text-[#8BA0B8] hover:border-[#223042] hover:bg-[#101722] hover:text-white"
          }`}
        >
          <Keyboard className="h-3.5 w-3.5" />
        </button>
        {configured && (
          <button
            type="button"
            onClick={() => void (user ? logout() : login())}
            disabled={authLoading}
            className="ml-1 rounded border border-[#223042] px-2 py-1 font-mono text-[10px] text-[#8BA0B8] transition hover:bg-[#101722] hover:text-white disabled:opacity-50"
          >
            {authLoading ? "Checking…" : user ? "Sign out" : "Sign in"}
          </button>
        )}
      </nav>

      {shortcutsOpen && (
        <div className="absolute right-4 top-12 z-50 w-64 rounded-md border border-[#223042] bg-[#101722] p-3.5 text-xs shadow-2xl">
          <div className="mb-2 flex items-center justify-between border-b border-[#223042] pb-2">
            <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-300">
              Keyboard Shortcuts
            </span>
            <button onClick={() => setShortcutsOpen(false)} className="font-mono text-[10px] text-slate-400 hover:text-white">
              Esc
            </button>
          </div>
          <dl className="space-y-1.5 text-[11px]">
            {NAV_ITEMS.map((i) => (
              <div key={i.key} className="flex items-center justify-between">
                <dt className="text-slate-400">{i.label}</dt>
                <dd className="rounded border border-[#223042] bg-[#0B1017] px-1.5 py-0.5 font-mono text-[10px] text-[#5BB4F8]">
                  {i.key}
                </dd>
              </div>
            ))}
            <div className="flex items-center justify-between border-t border-[#223042] pt-1.5">
              <dt className="text-slate-400">Focus search</dt>
              <dd className="rounded border border-[#223042] bg-[#0B1017] px-1.5 py-0.5 font-mono text-[10px] text-[#5BB4F8]">/</dd>
            </div>
            <div className="flex items-center justify-between">
              <dt className="text-slate-400">Close modal / panel</dt>
              <dd className="rounded border border-[#223042] bg-[#0B1017] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">Esc</dd>
            </div>
          </dl>
        </div>
      )}
    </header>
  );
}

export default function WorkspaceNav() {
  return (
    <Suspense fallback={<header className="z-40 h-12 shrink-0 border-b border-[#223042] bg-[#0B1017]" />}>
      <WorkspaceNavInner />
    </Suspense>
  );
}
