"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, ClipboardList, Loader2, MapPin, Send, X } from "lucide-react";
import {
  createFieldIncidentReport,
  listFieldIncidentReports,
  reviewFieldIncidentReport,
} from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { FieldIncidentRecord, IncidentReviewStatus } from "@/lib/types";
import { SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";
import { StudioRouteTabs } from "@/components/StudioRouteTabs";

const DRIVER_TAGS = [
  "Silted Roadside Grate",
  "Underpass Sump Failure",
  "Backflow from Outfall Drain",
  "Low-lying Road Depression",
  "Encroached Culvert",
];

const HOTSPOT_PRESETS = [
  { name: "Minto Bridge Underpass", lat: "28.6341", lng: "77.2248" },
  { name: "ITO Crossing", lat: "28.6289", lng: "77.2410" },
  { name: "Pul Prahladpur", lat: "28.5008", lng: "77.2896" },
  { name: "Zakhira Underpass", lat: "28.6657", lng: "77.1591" },
];

function depthColor(cm: number): string {
  if (cm >= 90) return "bg-rose-500";
  if (cm >= 45) return "bg-amber-400";
  return "bg-sky-400";
}

export default function IncidentsPage() {
  const { slug } = useCatchment();
  const [statusFilter, setStatusFilter] = useState<IncidentReviewStatus>("pending");
  const [reports, setReports] = useState<FieldIncidentRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [queueNote, setQueueNote] = useState<string | null>(null);
  const listAbortRef = useRef<AbortController | null>(null);

  const [location, setLocation] = useState("");
  const [lat, setLat] = useState("28.6341");
  const [lng, setLng] = useState("77.2248");
  const [depthCm, setDepthCm] = useState("45");
  const [driverTag, setDriverTag] = useState(DRIVER_TAGS[0]);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formMsg, setFormMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const loadReports = useCallback(async () => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;
    setLoading(true);
    setQueueNote(null);
    try {
      const rows = await listFieldIncidentReports(slug, statusFilter, controller.signal);
      if (!controller.signal.aborted) setReports(rows);
    } catch (err) {
      if (!controller.signal.aborted) {
        setReports([]);
        setQueueNote(err instanceof Error ? err.message : "Reviewer queue unavailable.");
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, [slug, statusFilter]);

  useEffect(() => {
    void loadReports();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadReports]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedLoc = location.trim();
    const latNum = Number(lat);
    const lngNum = Number(lng);
    const depthNum = Number(depthCm);

    if (trimmedLoc.length < 2) {
      setFormMsg({ kind: "err", text: "Location name must be at least 2 characters." });
      return;
    }
    if (!Number.isFinite(latNum) || latNum < -90 || latNum > 90) {
      setFormMsg({ kind: "err", text: "Latitude must be between -90 and 90." });
      return;
    }
    if (!Number.isFinite(lngNum) || lngNum < -180 || lngNum > 180) {
      setFormMsg({ kind: "err", text: "Longitude must be between -180 and 180." });
      return;
    }
    if (!Number.isFinite(depthNum) || depthNum < 5 || depthNum > 250) {
      setFormMsg({ kind: "err", text: "Observed depth must be between 5 and 250 cm." });
      return;
    }

    setSubmitting(true);
    setFormMsg(null);
    try {
      await createFieldIncidentReport(slug, {
        location: trimmedLoc,
        lat: latNum,
        lng: lngNum,
        observed_depth_cm: Math.round(depthNum),
        driver_tag: driverTag,
        reporter_note: note.trim(),
        source_type: "field_observation",
      });
      setFormMsg({ kind: "ok", text: "Report submitted to review queue." });
      setLocation("");
      setNote("");
      void loadReports();
    } catch (err) {
      setFormMsg({ kind: "err", text: err instanceof Error ? err.message : "Submission failed." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (id: string, decision: "approved" | "rejected") => {
    setReviewingId(id);
    setQueueNote(null);
    try {
      await reviewFieldIncidentReport(slug, id, decision);
      void loadReports();
    } catch (err) {
      setQueueNote(err instanceof Error ? err.message : "Review action failed.");
    } finally {
      setReviewingId(null);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <StudioRouteTabs />

      <PageHeader
        badgeTone="amber"
        badge={
          <>
            <ClipboardList className="h-3 w-3" /> Field Ground-Truth
          </>
        }
        title="Field Incidents"
        description="Log verified street waterlogging observations and review pending submissions before publishing them to the live map."
      />

      <div className="grid gap-6 lg:grid-cols-12">
        <SpotlightCard
          spotlightColor="rgba(251, 191, 36, 0.12)"
          className="border-amber-500/20 bg-[#070C14]/90 p-5 lg:col-span-5"
        >
          <h2 className="font-display mb-3 text-base font-semibold text-white">Report Waterlogging</h2>
          <div className="mb-4 flex flex-wrap gap-1.5">
            {HOTSPOT_PRESETS.map((preset) => {
              const selected = location === preset.name;
              return (
                <button
                  key={preset.name}
                  type="button"
                  onClick={() => {
                    setLocation(preset.name);
                    setLat(preset.lat);
                    setLng(preset.lng);
                  }}
                  className={`rounded-md border px-2 py-1 text-[10px] transition ${
                    selected
                      ? "border-amber-400/60 bg-amber-500/20 text-amber-200"
                      : "border-slate-800 bg-slate-950/80 text-slate-300 hover:border-amber-400/50 hover:text-amber-200"
                  }`}
                >
                  {preset.name.split(" ")[0]}
                </button>
              );
            })}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3 text-xs">
            <label className="block">
              <span className="mb-1 block text-slate-400">Location Name</span>
              <input
                required
                minLength={2}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Minto Bridge Underpass"
                className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-slate-400">Latitude</span>
                <input
                  required
                  type="number"
                  step="any"
                  min={-90}
                  max={90}
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-slate-400">Longitude</span>
                <input
                  required
                  type="number"
                  step="any"
                  min={-180}
                  max={180}
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-slate-400">Depth (cm)</span>
                <input
                  required
                  type="number"
                  min={5}
                  max={250}
                  value={depthCm}
                  onChange={(e) => setDepthCm(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 font-mono text-slate-100 outline-none focus:border-amber-400"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-slate-400">Likely Driver</span>
                <select
                  value={driverTag}
                  onChange={(e) => setDriverTag(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-2 text-slate-100 outline-none focus:border-amber-400"
                >
                  {DRIVER_TAGS.map((tag) => (
                    <option key={tag} value={tag}>
                      {tag}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-slate-400">Note (optional)</span>
              <textarea
                rows={2}
                maxLength={280}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Traffic impact or blocked inlet details..."
                className="w-full rounded-lg border border-slate-800 bg-slate-950/80 px-3 py-2 text-slate-100 outline-none focus:border-amber-400"
              />
            </label>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-amber-400 to-amber-300 px-4 py-2.5 text-xs font-semibold text-slate-950 shadow-lg shadow-amber-500/15 transition hover:brightness-105 disabled:opacity-60"
            >
              {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              Submit Incident Report
            </button>
            {formMsg && (
              <p
                role={formMsg.kind === "err" ? "alert" : "status"}
                aria-live="polite"
                className={formMsg.kind === "ok" ? "text-emerald-400" : "text-rose-400"}
              >
                {formMsg.text}
              </p>
            )}
          </form>
        </SpotlightCard>

        <SpotlightCard className="border-white/[0.08] bg-[#070C14]/90 p-5 lg:col-span-7">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
            <h2 className="font-display text-base font-semibold text-white">Review Queue</h2>
            <div className="flex gap-1.5">
              {(["pending", "approved", "rejected"] as IncidentReviewStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  aria-pressed={statusFilter === st}
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-lg px-2.5 py-1 font-mono text-[11px] capitalize transition ${
                    statusFilter === st
                      ? "border border-sky-400/50 bg-sky-500/20 text-sky-200"
                      : "border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-slate-200"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {loading && (
            <div className="space-y-2.5 py-2">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="h-20 animate-pulse rounded-xl border border-white/[0.06] bg-slate-900/60" />
              ))}
            </div>
          )}
          {!loading && queueNote && (
            <div
              role="alert"
              className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400"
            >
              {queueNote}
            </div>
          )}
          {!loading && !queueNote && reports.length === 0 && (
            <div className="rounded-xl border border-dashed border-white/[0.1] bg-slate-950/40 p-8 text-center text-xs text-slate-400">
              No {statusFilter} incident reports yet. Submit a field observation to populate this queue.
            </div>
          )}
          {!loading && reports.length > 0 && (
            <div className="space-y-3">
              {reports.map((r) => {
                const isBusy = reviewingId === r.id;
                const depthPct = Math.min(100, (r.observed_depth_cm / 150) * 100);
                return (
                  <div
                    key={r.id}
                    className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-3.5 text-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-slate-100">
                          <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span className="truncate">{r.location}</span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400">
                          <span className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-slate-200">
                            {r.observed_depth_cm} cm
                          </span>
                          <span>{r.driver_tag}</span>
                          <span>
                            {r.lat.toFixed(4)}, {r.lng.toFixed(4)}
                          </span>
                          <span>· {new Date(r.reported_at_utc).toLocaleDateString()}</span>
                        </div>
                        {r.reporter_note && <p className="mt-1.5 text-[11px] text-slate-400">{r.reporter_note}</p>}
                      </div>
                      {statusFilter === "pending" && (
                        <div className="flex shrink-0 gap-1.5">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReview(r.id, "approved")}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                          >
                            {isBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleReview(r.id, "rejected")}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
                          >
                            <X className="h-3 w-3" /> Reject
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                      <div
                        className={`h-full rounded-full ${depthColor(r.observed_depth_cm)}`}
                        style={{ width: `${depthPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </SpotlightCard>
      </div>
    </main>
  );
}
