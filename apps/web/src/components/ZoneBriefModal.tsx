"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, Loader2, Printer, X } from "lucide-react";
import type { ProjectionYear, ZoneProperties } from "@/lib/types";
import { getApiAuthHeaders } from "@/lib/api-auth";
import { useCatchment } from "@/lib/catchment-context";

interface ZoneBriefData {
  catchment_slug: string;
  zone_id: string;
  hotspot_id: string | null;
  risk_tier: string;
  headline: string;
  executive_summary: string;
  scenario_label: string;
  est_ponding_cm: number;
  runoff_volume_kl: number;
  rain_to_flood_mm: number;
  impervious_pct: number;
  nearest_drain_name: string;
  nearest_drain_m: number;
  park_name: string;
  park_capacity_kl: number;
  field_checklist: string[];
  nearby_incidents: { name: string; source: string; distance_m: number }[];
  historical_summary: string;
  cause_assessment: string[];
  documented_temporary_fixes: string;
  responsible_authority: string;
  prevention_actions: string[];
  high_risk_area_ha: number | null;
  baseline_high_risk_area_ha: number | null;
  high_risk_area_change_pct: number | null;
  gemini_web_research_text?: string | null;
  gemini_search_suggestions_html?: string | null;
  web_research_sources: {
    supports: string;
    source_name: string;
    url?: string | null;
  }[];
  citations: {
    supports: string;
    source_name: string;
    url?: string | null;
    note?: string;
    source_file?: string | null;
    source_sha256?: string | null;
    product_year?: number | null;
    retrieved_at_utc?: string | null;
    source_timestamp_utc?: string | null;
  }[];
  provenance_disclaimer: string;
  synthesis_mode: string;
}

interface ZoneBriefModalProps {
  catchmentSlug?: string;
  zone: ZoneProperties;
  rainfallMmHr: number;
  projectionYears: ProjectionYear;
  nbsPct: number;
  parkDetention: boolean;
  onClose: () => void;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const citationHref = (url?: string | null): string | undefined => {
  if (!url) return undefined;
  if (url.startsWith("/v1/")) return `${API_BASE}${url}`;
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? url : undefined;
  } catch {
    return undefined;
  }
};

export default function ZoneBriefModal({
  catchmentSlug,
  zone,
  rainfallMmHr,
  projectionYears,
  nbsPct,
  parkDetention,
  onClose,
}: ZoneBriefModalProps) {
  const { slug: ctxSlug } = useCatchment();
  const activeSlug = catchmentSlug || ctxSlug;
  const [brief, setBrief] = useState<ZoneBriefData | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<"screening" | "web">("screening");

  const handleDownloadPdf = async () => {
    if (!brief) return;
    setDownloadingPdf(true);
    try {
      const res = await fetch(
        `${API_BASE}/v1/catchments/${encodeURIComponent(activeSlug)}/zones/${encodeURIComponent(zone.zone_id)}/brief/pdf`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
          body: JSON.stringify({
            ...brief,
            gemini_web_research_text: null,
            gemini_search_suggestions_html: null,
            web_research_sources: [],
          }),
        }
      );
      if (!res.ok) throw new Error(`PDF export failed (HTTP ${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `DrainScope_${zone.zone_id}_Brief.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download PDF");
    } finally {
      setDownloadingPdf(false);
    }
  };

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const response = await fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(activeSlug)}/zones/${encodeURIComponent(zone.zone_id)}/brief`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
          signal: controller.signal,
          body: JSON.stringify({
            rainfall_mm_hr: rainfallMmHr,
            projection_years: projectionYears,
            nbs_impervious_reduction_pct: nbsPct,
            park_detention_enabled: parkDetention,
          }),
        });
        if (!response.ok) throw new Error(`Brief endpoint returned HTTP ${response.status}`);
        setBrief(await response.json());
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Brief request failed.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [activeSlug, zone.zone_id, rainfallMmHr, projectionYears, nbsPct, parkDetention]);

  return (
    <div className="ds-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm print:static print:block print:bg-white print:p-0">
      <div className="ds-print-sheet relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-white/[0.12] bg-[#0F1622] p-6 text-[#E6EDF5] shadow-2xl print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:bg-white print:p-0 print:text-black print:shadow-none">
        <div className="mb-5 flex items-center justify-between border-b border-[#263445] pb-4 print:hidden">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[#22C5E5]" />
            <span className="text-xs font-semibold uppercase tracking-wider text-[#22C5E5]">
              Hotspot Evidence & Intervention Brief
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              disabled={!brief || downloadingPdf}
              className="flex items-center gap-1.5 rounded-md bg-[#22C5E5] px-3 py-1.5 text-xs font-semibold text-[#0B1018] transition hover:brightness-110 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {downloadingPdf ? "Generating PDF…" : "Download PDF"}
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={!brief}
              className="flex items-center gap-1.5 rounded-md border border-[#263445] bg-[#151D29] px-2.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition hover:border-[#22C5E5] disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[#263445] p-1.5 text-[#94A3B8] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loading && (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-[#94A3B8]">
            <Loader2 className="h-4 w-4 animate-spin text-[#22C5E5]" />
            Loading hotspot evidence and Gemini research...
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        {brief && (
          <>
          <div role="tablist" aria-label="Hotspot brief views" className="mb-4 flex gap-2 print:hidden">
            <button type="button" role="tab" aria-selected={view === "screening"} onClick={() => setView("screening")}
              className={`rounded border px-3 py-1.5 text-xs ${view === "screening" ? "border-[#22C5E5] text-[#7DD3FC]" : "border-[#263445] text-[#94A3B8]"}`}>
              Hotspot analysis
            </button>
            {brief.gemini_web_research_text ? <button type="button" role="tab" aria-selected={view === "web"} onClick={() => setView("web")}
              className={`rounded border px-3 py-1.5 text-xs ${view === "web" ? "border-[#22C5E5] text-[#7DD3FC]" : "border-[#263445] text-[#94A3B8]"}`}>
              Gemini web research
            </button> : <span className="self-center text-[10px] text-[#64748B]">Web research unavailable</span>}
          </div>

          {view === "web" && brief.gemini_web_research_text ? (
            <section aria-label="Gemini Google Search results" className="space-y-3 rounded border border-[#263445] bg-[#151D29] p-4">
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-[#E6EDF5]">
                {brief.gemini_web_research_text}
              </pre>
              {brief.gemini_search_suggestions_html && <iframe
                title="Google Search suggestions"
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                srcDoc={brief.gemini_search_suggestions_html}
                className="min-h-12 w-full border-0"
              />}
              {brief.web_research_sources.length > 0 && <ul className="space-y-1 border-t border-[#263445] pt-2 text-xs">
                {brief.web_research_sources.map((source, i) => <li key={`${source.source_name}-${i}`}>
                  {citationHref(source.url) ? <a href={citationHref(source.url)} target="_blank" rel="noreferrer" className="text-[#7DD3FC] hover:underline">{source.source_name}</a> : source.source_name}
                </li>)}
              </ul>}
            </section>
          ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between border-b border-[#263445] pb-3 print:border-slate-300">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-[#94A3B8] print:text-slate-600">
                  DrainScope · {brief.catchment_slug} screening area
                </p>
                <h2 className="mt-1 font-mono text-xl font-bold text-white print:text-black">
                  {brief.zone_id} — {brief.risk_tier} Flood Risk
                </h2>
                <p className="mt-0.5 font-mono text-[10px] text-[#7DD3FC] print:text-sky-700">
                  Hotspot group {brief.hotspot_id ?? "unavailable"}
                </p>
                <p className="mt-0.5 text-xs font-medium text-[#22C5E5] print:text-sky-700">
                  {brief.headline} · Scenario: {brief.scenario_label}
                </p>
              </div>
              <span className="rounded border border-[#263445] bg-[#151D29] px-2.5 py-1 font-mono text-[10px] text-[#94A3B8] print:border-slate-400 print:bg-slate-100 print:text-slate-800">
                {brief.synthesis_mode.toUpperCase()}
              </span>
            </div>

            <p className="text-xs leading-relaxed text-[#CBD5E1] print:text-slate-800">
              {brief.executive_summary}
            </p>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono tabular-nums">
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Est. Ponding</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">~{brief.est_ponding_cm} cm</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">1-Hr Runoff</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">{brief.runoff_volume_kl.toLocaleString()} KL</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Est. High-Risk Threshold</p>
                <p className="mt-1 text-base font-bold text-[#22C5E5] print:text-sky-700">&ge;{brief.rain_to_flood_mm} mm/hr</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Impervious Cover</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">{brief.impervious_pct}%</p>
              </div>
            </div>

            <p className="text-[10px] leading-relaxed text-amber-200 print:text-amber-800">
              Model crossing estimate only (10–150 mm/hr model range); it is not a guaranteed safe limit or official warning level.
            </p>

            <section className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Modeled High / Critical Screening Area</h3>
                <span className="font-mono text-xs text-white print:text-black">{brief.high_risk_area_ha === null ? "Unavailable" : `${brief.high_risk_area_ha.toFixed(2)} ha`}</span>
              </div>
              <p className="mt-1 text-[10px] text-[#94A3B8] print:text-slate-600">
                {brief.high_risk_area_ha === null || brief.baseline_high_risk_area_ha === null
                  ? "Area comparison unavailable until exclusive hotspot geometry is built."
                  : `Compared with ${brief.baseline_high_risk_area_ha.toFixed(2)} ha at 60 mm/hr under the same scenario assumptions${brief.high_risk_area_change_pct === null ? ". Change unavailable." : ` · ${brief.high_risk_area_change_pct > 0 ? "+" : ""}${brief.high_risk_area_change_pct}%`}. `}
                These are screening-zone footprints, not measured flooded area.
              </p>
            </section>

            <section className="grid gap-3 sm:grid-cols-2">
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Waterlogging History</h3>
                <p className="text-xs text-[#CBD5E1] print:text-slate-800">{brief.historical_summary}</p>
                {brief.nearby_incidents.length > 0 && <ul className="mt-2 space-y-1 text-[11px] text-[#CBD5E1] print:text-slate-800">
                  {brief.nearby_incidents.map((incident, i) => <li key={`${incident.name}-${i}`}>
                    <strong>{incident.name}</strong> · {incident.distance_m} m · {incident.source}
                  </li>)}
                </ul>}
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Possible Contributing Factors</h3>
                <ul className="list-disc space-y-1 pl-4 text-xs text-[#CBD5E1] print:text-slate-800">
                  {brief.cause_assessment.map((cause, i) => <li key={i}>{cause}</li>)}
                </ul>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Temporary Repairs & Responsibility</h3>
                <p className="text-xs text-[#CBD5E1] print:text-slate-800"><strong>Repairs:</strong> {brief.documented_temporary_fixes}</p>
                <p className="mt-1 text-xs text-[#CBD5E1] print:text-slate-800"><strong>Responsible authority:</strong> {brief.responsible_authority}</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Prevention Options</h3>
                <ul className="list-disc space-y-1 pl-4 text-xs text-[#CBD5E1] print:text-slate-800">
                  {brief.prevention_actions.map((action, i) => <li key={i}>{action}</li>)}
                </ul>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] print:text-slate-600">
                  Nearest Mapped Trunk Outfall
                </p>
                <p className="mt-1 font-semibold text-white print:text-black">{brief.nearest_drain_name}</p>
                <p className="font-mono text-[11px] text-[#22C5E5] print:text-sky-700">{brief.nearest_drain_m} m distance</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] print:text-slate-600">
                  Nearby NbS Detention Candidate
                </p>
                <p className="mt-1 font-semibold text-white print:text-black">{brief.park_name}</p>
                <p className="font-mono text-[11px] text-emerald-400 print:text-emerald-700">
                  {brief.park_capacity_kl > 0 ? `~${brief.park_capacity_kl.toLocaleString()} KL storage` : "No >=0.25 ha park mapped <=350m"}
                </p>
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">
                Pre-Monsoon Field Verification Checklist
              </h3>
              <ul className="space-y-2 text-xs text-[#CBD5E1] print:text-slate-800">
                {brief.field_checklist.map((item, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#22C5E5] print:text-sky-700" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-[#94A3B8] print:text-slate-700">
              <span className="font-semibold uppercase tracking-wider text-[#CBD5E1] print:text-black">Sources:</span>
              {brief.citations.map((citation, idx) => (
                <span key={`${citation.source_name}-${citation.supports}`}>
                  {idx > 0 && <span className="mr-2 text-slate-600">·</span>}
                  {citationHref(citation.url) ? (
                    <a href={citationHref(citation.url)} target="_blank" rel="noreferrer" className="text-[#7DD3FC] hover:underline print:text-sky-800">{citation.source_name}</a>
                  ) : (
                    <span>{citation.source_name}</span>
                  )}
                </span>
              ))}
            </div>
          </div>
          )}
          </>
        )}
      </div>
    </div>
  );
}
