"use client";

import { useEffect, useState, type RefObject } from "react";
import { usePathname } from "next/navigation";
import { ArrowUp } from "lucide-react";

interface ScrollToTopProps {
  containerRef?: RefObject<HTMLElement | null>;
}

export default function ScrollToTop({ containerRef }: ScrollToTopProps) {
  const pathname = usePathname();
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = containerRef?.current;
    if (el) el.scrollTo({ top: 0, behavior: "auto" });
    else window.scrollTo({ top: 0, behavior: "auto" });
    setVisible(false);
  }, [pathname, containerRef]);

  useEffect(() => {
    const el = containerRef?.current;
    const target: HTMLElement | Window = el ?? window;
    const onScroll = () => {
      const y = el ? el.scrollTop : window.scrollY;
      setVisible(y > 260);
    };
    onScroll();
    target.addEventListener("scroll", onScroll, { passive: true });
    return () => target.removeEventListener("scroll", onScroll);
  }, [containerRef]);

  if (!visible) return null;

  const scrollUp = () => {
    const el = containerRef?.current;
    if (el) el.scrollTo({ top: 0, behavior: "smooth" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <button
      type="button"
      onClick={scrollUp}
      aria-label="Scroll back to top"
      title="Back to top"
      className="fixed bottom-5 right-5 z-40 flex h-9 w-9 items-center justify-center rounded-full border border-white/[0.14] bg-[#070C15]/90 text-sky-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_12px_30px_rgba(0,0,0,0.6)] backdrop-blur-2xl transition hover:-translate-y-0.5 hover:border-sky-400/60 hover:bg-[#0D1625] hover:text-white"
    >
      <ArrowUp className="h-4 w-4" />
    </button>
  );
}
