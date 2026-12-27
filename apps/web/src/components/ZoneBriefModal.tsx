"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, Loader2, Printer, X } from "lucide-react";
import { motion } from "motion/react";
import type { BriefSynthesisProvider, ProjectionYear, ZoneBriefResponse, ZoneProperties } from "@/lib/types";
import { downloadZoneBriefPdf, fetchZoneBrief, resolveApiUrl } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import { SegmentedControl } from "@/components/ui/SegmentedControl";

const PROVIDER_LABELS: Record<BriefSynthesisProvider, string> = {
  gemini_grounded: "Gemini grounded",
  gemini_structured: "Gemini (structured JSON)",
  nvidia_serpapi_grounded: "NVIDIA NIM + SerpAPI",
  nvidia_grounded: "NVIDIA NIM",
  cached: "Cached research",
  deterministic_local: "Local telemetry (no live LLM)",
};

const BRIEF_UNAVAILABLE_MESSAGE = "Brief is not available due to server-side error";

type ZoneBriefData = ZoneBriefResponse;

function briefProvider(brief: ZoneBriefData): BriefSynthesisProvider {
  return brief.synthesis_provider ?? brief.synthesis_mode ?? "gemini_grounded";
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

const citationHref = (url?: string | null): string | undefined => {
  if (!url) return undefined;
  if (url.startsWith("/v1/")) return resolveApiUrl(url);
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
  const [retryNonce, setRetryNonce] = useState(0);

  const handleDownloadPdf = async () => {
    if (!brief) return;
    setDownloadingPdf(true);
    try {
      const blob = await downloadZoneBriefPdf(activeSlug, zone.zone_id, brief);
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
        const data = await fetchZoneBrief(
          activeSlug,
          zone.zone_id,
          {
            rainfall_mm_hr: rainfallMmHr,
            projection_years: projectionYears,
            nbs_impervious_reduction_pct: nbsPct,
            park_detention_enabled: parkDetention,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) setBrief(data);
      } catch (err) {
        if (!controller.signal.aborted) {
          // The provider chain fails loud: surface the API sentence verbatim and never
          // Backend falls back to an honest deterministic_local brief when no LLM provider responds.
          setError(err instanceof Error ? err.message : BRIEF_UNAVAILABLE_MESSAGE);
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [activeSlug, zone.zone_id, rainfallMmHr, projectionYears, nbsPct, parkDetention, retryNonce]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Hotspot brief for ${zone.zone_id}`}
      className="ds-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm print:static print:block print:bg-white print:p-0"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="ds-print-sheet relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#080E18]/96 p-6 text-[#E6EDF5] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_28px_70px_rgba(0,0,0,0.85)] backdrop-blur-2xl print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:bg-white print:p-0 print:text-black print:shadow-none"
      >
        <div className="mb-5 flex items-center justify-between border-b border-white/[0.08] pb-4 print:hidden">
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
              className="flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium text-[#E5E7EB] transition hover:border-sky-400/50 hover:text-white disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close brief modal"
              className="rounded-lg border border-white/[0.1] bg-white/[0.04] p-1.5 text-slate-400 transition hover:border-sky-400/50 hover:text-white"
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
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setRetryNonce((n) => n + 1)}
              className="rounded-lg border border-rose-400/50 bg-rose-500/20 px-2.5 py-1 font-mono text-[10px] font-semibold text-rose-100 transition hover:bg-rose-500/30"
            >
              Retry AI Brief
            </button>
          </div>
        )}

        {brief && (
          <>
          <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
            <SegmentedControl
              value={view}
              onChange={setView}
              size="sm"
              layoutId="brief-view-tabs"
              ariaLabel="Hotspot brief views"
              options={[
                { value: "screening", label: "Hotspot analysis" },
                ...(brief.gemini_web_research_text
                  ? [{ value: "web" as const, label: "Gemini web research" }]
                  : []),
              ]}
            />
            {!brief.gemini_web_research_text && (
              <span className="text-[10px] text-slate-400">Web research unavailable</span>
            )}
            {brief.synthesis_mode === "deterministic_local" && (
              <button
                type="button"
                disabled={loading}
                onClick={() => setRetryNonce((n) => n + 1)}
                className="rounded-lg border border-amber-400/45 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/25 disabled:opacity-50"
              >
                Retry AI Brief
              </button>
            )}
          </div>

          {view === "web" && brief.gemini_web_research_text ? (
            <section aria-label="Gemini Google Search results" className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.03] p-4">
              <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-[#E6EDF5]">
                {brief.gemini_web_research_text}
              </pre>
              {brief.gemini_search_suggestions_html && <iframe
                title="Google Search suggestions"
                sandbox="allow-popups allow-popups-to-escape-sandbox"
                srcDoc={brief.gemini_search_suggestions_html}
                className="min-h-12 w-full border-0"
              />}
              {brief.web_research_sources.length > 0 && <ul className="space-y-1 border-t border-white/[0.08] pt-2 text-xs">
                {brief.web_research_sources.map((source, i) => <li key={`${source.source_name}-${i}`}>
                  {citationHref(source.url) ? <a href={citationHref(source.url)} target="_blank" rel="noreferrer" className="text-[#7DD3FC] hover:underline">{source.source_name}</a> : source.source_name}
                </li>)}
              </ul>}
            </section>
          ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between border-b border-white/[0.08] pb-3 print:border-slate-300">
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
              <div className="flex flex-col items-end gap-1">
                <span className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[10px] text-[#94A3B8] print:border-slate-400 print:bg-slate-100 print:text-slate-800">
                  {brief.synthesis_mode.toUpperCase()}
                </span>
                {(() => {
                  const provider = briefProvider(brief);
                  return (
                    <>
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-cyan-900/60 text-cyan-300">
                        {PROVIDER_LABELS[provider] ?? provider}
                      </span>
                      {brief.web_research_cached === true && (
                        <span className="rounded px-1 py-0.5 text-[9px] bg-slate-700 text-slate-400">Cached</span>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>

            <p className="text-xs leading-relaxed text-[#CBD5E1] print:text-slate-800">
              {brief.executive_summary}
            </p>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono tabular-nums">
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Est. Ponding</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">~{brief.est_ponding_cm} cm</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">1-Hr Runoff</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">{brief.runoff_volume_kl.toLocaleString()} KL</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Est. High-Risk Threshold</p>
                <p className="mt-1 text-base font-bold text-[#22C5E5] print:text-sky-700">
                  {brief.rain_to_flood_mm >= 150 ? ">150 mm/hr" : `≥${brief.rain_to_flood_mm} mm/hr`}
                </p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Impervious Cover</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">{brief.impervious_pct}%</p>
              </div>
            </div>

            <section className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Modeled High / Critical Screening Area</h3>
                <span className="font-mono text-xs text-white print:text-black">{brief.high_risk_area_ha === null ? "Unavailable" : `${brief.high_risk_area_ha.toFixed(2)} ha`}</span>
              </div>

            </section>

            <section className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Waterlogging History</h3>
                <p className="text-xs text-[#CBD5E1] print:text-slate-800">{brief.historical_summary}</p>
                {brief.nearby_incidents.length > 0 && <ul className="mt-2 space-y-1 text-[11px] text-[#CBD5E1] print:text-slate-800">
                  {brief.nearby_incidents.map((incident, i) => <li key={`${incident.name}-${i}`}>
                    <strong>{incident.name}</strong> · {incident.distance_m} m · {incident.source}
                  </li>)}
                </ul>}
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Possible Contributing Factors</h3>
                <ul className="list-disc space-y-1 pl-4 text-xs text-[#CBD5E1] print:text-slate-800">
                  {brief.cause_assessment.map((cause, i) => <li key={i}>{cause}</li>)}
                </ul>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Temporary Repairs & Responsibility</h3>
                <p className="text-xs text-[#CBD5E1] print:text-slate-800"><strong>Repairs:</strong> {brief.documented_temporary_fixes}</p>
                <p className="mt-1 text-xs text-[#CBD5E1] print:text-slate-800"><strong>Responsible authority:</strong> {brief.responsible_authority}</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Prevention Options</h3>
                <ul className="list-disc space-y-1 pl-4 text-xs text-[#CBD5E1] print:text-slate-800">
                  {brief.prevention_actions.map((action, i) => <li key={i}>{action}</li>)}
                </ul>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 text-xs">
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] print:text-slate-600">
                  Nearest Mapped Trunk Outfall
                </p>
                <p className="mt-1 font-semibold text-white print:text-black">{brief.nearest_drain_name}</p>
                <p className="font-mono text-[11px] text-[#22C5E5] print:text-sky-700">{brief.nearest_drain_m} m distance</p>
              </div>
              <div className="rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8] print:text-slate-600">
                  Nearby NbS Detention Candidate
                </p>
                <p className="mt-1 font-semibold text-white print:text-black">
                  {brief.park_name === "water=pond" ? "Retention Pond" : brief.park_name}
                </p>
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
                  {idx > 0 && <span className="mr-2 text-slate-400">·</span>}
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
      </motion.div>
    </div>
  );
}
