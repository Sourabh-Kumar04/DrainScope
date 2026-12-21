"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "motion/react";
import { ArrowLeft, ClipboardList, CloudRain, GitCompareArrows } from "lucide-react";

const TOOL_TABS = [
  { href: "/compare", label: "Compare", icon: GitCompareArrows },
  { href: "/incidents", label: "Incidents", icon: ClipboardList },
  { href: "/alerts", label: "Alerts", icon: CloudRain },
];

export function StudioRouteTabs() {
  const pathname = usePathname();

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <Link
        href="/map"
        className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#070C14]/85 px-3 py-1.5 text-xs font-medium text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl transition hover:border-sky-400/45 hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5 text-sky-400" /> Model Map
      </Link>

      <nav
        aria-label="Studio tools"
        className="inline-flex items-center gap-1 rounded-xl border border-white/[0.08] bg-[#070C14]/85 p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] backdrop-blur-xl"
      >
        {TOOL_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`relative inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                active ? "text-sky-100" : "text-slate-400 hover:text-slate-100"
              }`}
            >
              {active && (
                <motion.span
                  layoutId="studio-subtool-pill"
                  transition={{ type: "spring", stiffness: 460, damping: 36 }}
                  className="absolute inset-0 rounded-lg border border-sky-400/40 bg-sky-500/15 shadow-sm"
                />
              )}
              <Icon className={`relative z-10 h-3.5 w-3.5 ${active ? "text-sky-400" : "text-slate-400"}`} />
              <span className="relative z-10">{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
