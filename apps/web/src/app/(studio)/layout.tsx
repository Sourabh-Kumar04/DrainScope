"use client";

import { Suspense, useRef } from "react";
import { usePathname } from "next/navigation";
import WorkspaceNav from "@/components/WorkspaceNav";
import ScrollToTop from "@/components/ScrollToTop";
import { LegacyRedirectBanner } from "@/components/LegacyRedirectBanner";

export default function StudioLayout({ children }: { children: React.ReactNode }) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const pathname = usePathname();
  const isMapWorkspace = pathname === "/map" || pathname.startsWith("/map/");

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#04070D] text-[#E6EDF5]">
      <WorkspaceNav />
      <Suspense fallback={null}>
        <LegacyRedirectBanner />
      </Suspense>
      <div
        ref={scrollRef}
        className={`relative flex-1 ${isMapWorkspace ? "overflow-hidden" : "bg-stage-3d overflow-y-auto scroll-smooth"}`}
      >
        {children}
        {!isMapWorkspace && <ScrollToTop containerRef={scrollRef} />}
      </div>
    </div>
  );
}
