"use client";

import { useRef } from "react";
import WorkspaceNav from "@/components/WorkspaceNav";
import ScrollToTop from "@/components/ScrollToTop";

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#06090F] text-slate-100">
      <WorkspaceNav />
      <div ref={scrollRef} className="relative flex-1 overflow-y-auto scroll-smooth">
        {children}
        <ScrollToTop containerRef={scrollRef} />
      </div>
    </div>
  );
}
