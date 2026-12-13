"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Download, FileText, Loader2, Printer, ShieldAlert, X } from "lucide-react";
import type { ProjectionYear, ZoneProperties } from "@/lib/types";
import { getApiAuthHeaders } from "@/lib/api-auth";

interface ZoneBriefData {
  catchment_slug: string;
  zone_id: string;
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
  zone,
  rainfallMmHr,
  projectionYears,
  nbsPct,
  parkDetention,
  onClose,
}: ZoneBriefModalProps) {
  const [brief, setBrief] = useState<ZoneBriefData | null>(null);
  const [loading, setLoading] = useState(true);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const res = await fetch(
        `${API_BASE}/v1/catchments/barapullah/zones/${encodeURIComponent(zone.zone_id)}/brief/pdf`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await getApiAuthHeaders()) },
          body: JSON.stringify({
            rainfall_mm_hr: rainfallMmHr,
            projection_years: projectionYears,
            nbs_impervious_reduction_pct: nbsPct,
            park_detention_enabled: parkDetention,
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
        const response = await fetch(`${API_BASE}/v1/catchments/barapullah/zones/${encodeURIComponent(zone.zone_id)}/brief`, {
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
  }, [zone.zone_id, rainfallMmHr, projectionYears, nbsPct, parkDetention]);

  return (
    <div className="ds-print-overlay fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm print:static print:block print:bg-white print:p-0">
      <div className="ds-print-sheet relative max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-white/[0.12] bg-[#0F1622] p-6 text-[#E6EDF5] shadow-2xl print:max-h-none print:max-w-none print:overflow-visible print:rounded-none print:border-0 print:bg-white print:p-0 print:text-black print:shadow-none">
        <div className="mb-5 flex items-center justify-between border-b border-[#263445] pb-4 print:hidden">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 text-[#22C5E5]" />
            <span className="text-xs font-semibold uppercase tracking-wider text-[#22C5E5]">
              1-Page Field Verification Zone Brief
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
            Generating grounded zone verification brief...
          </div>
        )}

        {error && (
          <div className="rounded-md border border-rose-500/40 bg-rose-950/40 p-4 text-xs text-rose-200">
            {error}
          </div>
        )}

        {brief && (
          <div className="space-y-4">
            <div className="flex items-start justify-between border-b border-[#263445] pb-3 print:border-slate-300">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-widest text-[#94A3B8] print:text-slate-600">
                  DrainScope · Barapullah pilot extent · South Delhi
                </p>
                <h2 className="mt-1 font-mono text-xl font-bold text-white print:text-black">
                  {brief.zone_id} — {brief.risk_tier} Flood Risk
                </h2>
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
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Flood Onset</p>
                <p className="mt-1 text-base font-bold text-[#22C5E5] print:text-sky-700">&ge;{brief.rain_to_flood_mm} mm/hr</p>
              </div>
              <div className="rounded border border-[#263445] bg-[#151D29] p-3 print:border-slate-300 print:bg-slate-50">
                <p className="font-sans text-[10px] text-[#94A3B8] print:text-slate-600">Impervious Cover</p>
                <p className="mt-1 text-base font-bold text-white print:text-black">{brief.impervious_pct}%</p>
              </div>
            </div>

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

            <section aria-label="Sources supporting this brief" className="rounded border border-[#263445] bg-[#0B1018] p-3 print:border-slate-300 print:bg-slate-100">
              <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB] print:text-black">Sources &amp; claim context</h3>
              <ul className="space-y-2">
                {brief.citations.map((citation) => (
                  <li key={`${citation.source_name}-${citation.supports}`} className="text-[10px] leading-relaxed text-[#94A3B8] print:text-slate-700">
                    <span className="font-semibold text-[#CBD5E1] print:text-slate-900">{citation.supports}: </span>
                    {citationHref(citation.url) ? <a href={citationHref(citation.url)} target="_blank" rel="noreferrer" className="text-[#7DD3FC] underline print:text-sky-800">{citation.source_name}</a> : <span>{citation.source_name}</span>}
                    {citation.source_file && <span className="block break-all font-mono text-[9px]">Input: {citation.source_file}</span>}
                    {citation.source_sha256 && <span className="block break-all font-mono text-[9px]">SHA-256: {citation.source_sha256}</span>}
                    {citation.product_year && <span className="block">Product year: {citation.product_year}</span>}
                    {citation.retrieved_at_utc && <span className="block">Retrieved: {new Date(citation.retrieved_at_utc).toLocaleDateString(undefined, { timeZone: "UTC" })} UTC</span>}
                    {citation.source_timestamp_utc && <span className="block">Source snapshot: {new Date(citation.source_timestamp_utc).toLocaleDateString(undefined, { timeZone: "UTC" })} UTC</span>}
                    {citation.note && <span> — {citation.note}</span>}
                  </li>
                ))}
              </ul>
            </section>

            <div className="flex items-start gap-2 rounded border border-[#263445] bg-[#0B1018] p-3 text-[10px] leading-relaxed text-[#94A3B8] print:border-slate-300 print:bg-slate-100 print:text-slate-700">
              <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#22C5E5] print:text-sky-700" />
              <span>{brief.provenance_disclaimer}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
