"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { fetchMethodology, fetchValidation } from "@/lib/api";
import type { MethodologyReport, ValidationReport } from "@/lib/types";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { getApiAuthHeaders } from "@/lib/api-auth";
import { useOidcSession } from "@/lib/oidc-context";
import { useCatchment } from "@/lib/catchment-context";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Slider } from "@/components/ui/Slider";
import { SpotlightCard } from "@/components/ui/MotionPrimitives";

type AboutTab = "accuracy" | "calibrate" | "report" | "sources";

interface AblationRowItem {
  removed_factor: string;
  nominal_weight: string;
  ablated_roc_auc: number;
  delta_roc_auc: number;
  ablated_lift_10_pct: number;
}

interface SpatialBlockItem {
  quadrant: string;
  cell_count: number;
  positive_cells: number;
  roc_auc: number;
  lift_top_10_pct: number;
}

interface AblationReportData {
  baseline_roc_auc: number;
  baseline_pr_auc: number;
  baseline_lift_10_pct: number;
  incident_count: number;
  total_cells: number;
  ablations: AblationRowItem[];
  spatial_blocks: SpatialBlockItem[];
}

interface CalibrateResult {
  calibrated_roc_auc: number;
  delta_roc_auc: number;
  calibrated_pr_auc: number;
  calibrated_lift_10_pct: number;
  hit_rate_top_20_pct: number;
}

interface FieldIncidentReport {
  id: string;
  location: string;
  lat: number;
  lng: number;
  observed_depth_cm: number;
  driver_tag: string;
  reporter_note: string;
  reported_at_utc: string;
  source_type: "field_observation" | "official_record" | "media_report" | "other";
  source_reference: string;
  image_url: string;
  image_credit: string;
  observed_at_utc: string | null;
  consent_to_calibration: boolean;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL || "").replace(/\/$/, "");
const DECIMAL_COORDINATE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function parseCoordinate(value: string): number | null {
  const trimmed = value.trim();
  if (!DECIMAL_COORDINATE.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export default function AboutDataPage() {
  const { slug, activeCatchment } = useCatchment();
  const { workspaceId } = useOidcSession();
  const activeWorkspaceRef = useRef(workspaceId);
  activeWorkspaceRef.current = workspaceId;
  const [tab, setTab] = useState<AboutTab>("accuracy");
  const [validation, setValidation] = useState<ValidationReport | null>(null);
  const [methodology, setMethodology] = useState<MethodologyReport | null>(null);
  const [ablation, setAblation] = useState<AblationReportData | null>(null);
  const [dataError, setDataError] = useState<string | null>(null);
  const [calibrationError, setCalibrationError] = useState<string | null>(null);
  const [calibrating, setCalibrating] = useState(false);
  const [calibrationRefresh, setCalibrationRefresh] = useState(0);

  const [wTerrain, setWTerrain] = useState(0.10);
  const [wImpervious, setWImpervious] = useState(0.45);
  const [wDrainGap, setWDrainGap] = useState(0.10);
  const [wUnderpass, setWUnderpass] = useState(0.35);
  const [calResult, setCalResult] = useState<CalibrateResult | null>(null);
  const calibrationWeights = useDebouncedValue(
    `${wTerrain},${wImpervious},${wDrainGap},${wUnderpass}`,
    250,
  );

  const [repLocation, setRepLocation] = useState("");
  const [repLat, setRepLat] = useState("");
  const [repLng, setRepLng] = useState("");
  const [coordSlug, setCoordSlug] = useState<string | null>(null);
  if (activeCatchment && coordSlug !== activeCatchment.slug) {
    setCoordSlug(activeCatchment.slug);
    setRepLat(activeCatchment.center_wgs84[1].toFixed(4));
    setRepLng(activeCatchment.center_wgs84[0].toFixed(4));
  }
  const driverTags = activeCatchment?.ui?.incident_driver_tags ?? [
    "Silted Roadside Grate",
    "Underpass Sump Overflow",
    "Main Drain Backwater",
    "Road Dip Pooling",
  ];
  const calPresets = activeCatchment?.ui?.calibration_presets ?? [
    { label: "Equal Weights", w_terrain: 0.35, w_impervious: 0.25, w_drain_gap: 0.25, w_underpass: 0.15 },
    { label: "Impervious + Underpass Focus", w_terrain: 0.10, w_impervious: 0.45, w_drain_gap: 0.10, w_underpass: 0.35 },
  ];
  const [repDepth, setRepDepth] = useState(activeCatchment?.ui?.default_incident_depth_cm ?? 35);
  const [repDriver, setRepDriver] = useState(driverTags[0]);
  const [repSourceType, setRepSourceType] = useState<FieldIncidentReport["source_type"]>("field_observation");
  const [repSourceReference, setRepSourceReference] = useState("");
  const [repImageUrl, setRepImageUrl] = useState("");
  const [repImageCredit, setRepImageCredit] = useState("");
  const [repObservedAt, setRepObservedAt] = useState("");
  const [repCalibrationConsent, setRepCalibrationConsent] = useState(false);
  const [repStatus, setRepStatus] = useState<string | null>(null);
  const [repSubmitting, setRepSubmitting] = useState(false);
  const [pendingReports, setPendingReports] = useState<FieldIncidentReport[]>([]);
  const [reviewAccess, setReviewAccess] = useState<boolean | null>(null);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewRefresh, setReviewRefresh] = useState(0);
  const [reviewingReportId, setReviewingReportId] = useState<string | null>(null);

  useEffect(() => {
    setRepStatus(null);
    setRepSubmitting(false);
    setReviewingReportId(null);
  }, [slug, workspaceId]);

  useEffect(() => {
    if (!slug) return;
    const ctrl = new AbortController();
    setDataError(null);
    setAblation(null);
    const reportError = (err: unknown) => {
      if (!ctrl.signal.aborted && !(err instanceof DOMException && err.name === "AbortError")) {
        setDataError(err instanceof Error ? err.message : "Could not load validation data.");
      }
    };
    fetchValidation(slug, ctrl.signal)
      .then((data) => { if (!ctrl.signal.aborted) setValidation(data); })
      .catch(reportError);
    fetchMethodology(slug, ctrl.signal)
      .then((data) => { if (!ctrl.signal.aborted) setMethodology(data); })
      .catch(reportError);
    if (workspaceId) {
      getApiAuthHeaders()
        .then((headers) => fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/ablation`, {
          signal: ctrl.signal,
          headers,
        }))
        .then((r) => { if (!r.ok) throw new Error(`Ablation request failed (HTTP ${r.status})`); return r.json(); })
        .then((d: AblationReportData) => { if (!ctrl.signal.aborted) setAblation(d); })
        .catch(reportError);
    }
    return () => ctrl.abort();
  }, [slug, workspaceId]);

  useEffect(() => {
    const ctrl = new AbortController();
    setCalResult(null);
    setCalibrating(Boolean(workspaceId));
    setCalibrationError(workspaceId ? null : "Sign in to a workspace to view calibration metrics.");
    if (!workspaceId) return () => ctrl.abort();
    getApiAuthHeaders()
      .then((headers) => fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/calibrate`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(Object.fromEntries(
          ["w_terrain", "w_impervious", "w_drain_gap", "w_underpass"].map((key, index) => [
            key,
            Number(calibrationWeights.split(",")[index]),
          ]),
        )),
        signal: ctrl.signal,
      }))
      .then(async (r) => {
        if (!r.ok) throw new Error(`Calibration request failed (HTTP ${r.status})`);
        return r.json() as Promise<CalibrateResult>;
      })
      .then((result) => { if (!ctrl.signal.aborted) setCalResult(result); })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted && !(err instanceof DOMException && err.name === "AbortError")) {
          setCalibrationError(err instanceof Error ? err.message : "Could not calculate calibration metrics.");
        }
      })
      .finally(() => { if (!ctrl.signal.aborted) setCalibrating(false); });
    return () => ctrl.abort();
  }, [slug, calibrationWeights, calibrationRefresh, workspaceId]);

  useEffect(() => {
    if (tab !== "report") return;
    const ctrl = new AbortController();
    setPendingReports([]);
    setReviewAccess(null);
    setReviewLoading(Boolean(workspaceId));
    setReviewError(workspaceId ? null : "Sign in to a workspace to view field reports.");
    if (!workspaceId) {
      setReviewAccess(false);
      return () => ctrl.abort();
    }
    getApiAuthHeaders()
      .then((headers) => fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/incidents/reports`, {
        signal: ctrl.signal,
        headers,
      }))
      .then(async (res) => {
        if (res.status === 403) {
          if (!ctrl.signal.aborted) {
            setReviewAccess(false);
            setPendingReports([]);
          }
          return;
        }
        if (!res.ok) throw new Error(`Review queue request failed (HTTP ${res.status})`);
        const reports = await res.json() as FieldIncidentReport[];
        if (!ctrl.signal.aborted) {
          setPendingReports(reports);
          setReviewAccess(true);
        }
      })
      .catch((err: unknown) => {
        if (!ctrl.signal.aborted && !(err instanceof DOMException && err.name === "AbortError")) {
          setReviewError(err instanceof Error ? err.message : "Could not load review queue.");
        }
      })
      .finally(() => { if (!ctrl.signal.aborted) setReviewLoading(false); });
    return () => ctrl.abort();
  }, [slug, tab, reviewRefresh, workspaceId]);

  const submitFieldIncident = async () => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) {
      setRepStatus("Error: Sign in to a workspace before submitting a field report.");
      return;
    }
    if (!repLocation.trim()) {
      setRepStatus("Error: Enter a location or junction name.");
      return;
    }
    const lat = parseCoordinate(repLat);
    const lng = parseCoordinate(repLng);
    if (lat === null || lng === null) {
      setRepStatus("Error: Enter numeric latitude and longitude values.");
      return;
    }
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      setRepStatus("Error: Latitude must be between −90 and 90; longitude must be between −180 and 180.");
      return;
    }
    if (!Number.isInteger(repDepth) || repDepth < 5 || repDepth > 250) {
      setRepStatus("Error: Observed depth must be a whole number from 5 to 250 cm.");
      return;
    }
    if (repCalibrationConsent && !repObservedAt) {
      setRepStatus("Error: Record the observation date and time before granting calibration consent.");
      return;
    }
    const observedAt = repObservedAt ? new Date(repObservedAt) : null;
    if (observedAt && Number.isNaN(observedAt.getTime())) {
      setRepStatus("Error: Enter a valid observation date and time.");
      return;
    }
    if (["official_record", "media_report"].includes(repSourceType) && !/^https?:\/\/[^\s]+$/i.test(repSourceReference.trim())) {
      setRepStatus("Error: Official records and media reports need a valid HTTP(S) source URL.");
      return;
    }
    if (repImageUrl.trim() && !/^https:\/\/[^\s]+$/i.test(repImageUrl.trim())) {
      setRepStatus("Error: Photo evidence must use a direct HTTPS image link.");
      return;
    }
    if (repImageUrl.trim() && !repImageCredit.trim()) {
      setRepStatus("Error: Enter the photographer or image source for this photo.");
      return;
    }
    setRepSubmitting(true);
    setRepStatus(null);
    try {
      const headers = await getApiAuthHeaders();
      if (activeWorkspaceRef.current !== requestWorkspace) return;
      const res = await fetch(`${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/incidents/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          location: repLocation.trim(),
          lat,
          lng,
          observed_depth_cm: repDepth,
          driver_tag: repDriver,
          reporter_note: "Logged via DrainScope Field Console",
          source_type: repSourceType,
          source_reference: repSourceReference.trim(),
          image_url: repImageUrl.trim(),
          image_credit: repImageCredit.trim(),
          observed_at_utc: observedAt?.toISOString() ?? null,
          consent_to_calibration: repCalibrationConsent,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(typeof body.detail === "string" ? body.detail : `Report submission failed (HTTP ${res.status}).`);
      }
      const saved = await res.json();
      if (activeWorkspaceRef.current !== requestWorkspace) return;
      setRepStatus(`Submitted ${saved.id} (${saved.location}); pending reviewer approval.`);
      setRepLocation("");
      setRepSourceType("field_observation");
      setRepSourceReference("");
      setRepImageUrl("");
      setRepImageCredit("");
      setRepObservedAt("");
      setRepCalibrationConsent(false);
      if (reviewAccess) setReviewRefresh((value) => value + 1);
    } catch (err) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        setRepStatus(`Error: ${err instanceof Error ? err.message : "Failed to save"}`);
      }
    } finally {
      if (activeWorkspaceRef.current === requestWorkspace) setRepSubmitting(false);
    }
  };

  const reviewFieldIncident = async (reportId: string, review_status: "approved" | "rejected") => {
    const requestWorkspace = workspaceId;
    if (!requestWorkspace) return;
    setReviewingReportId(reportId);
    setReviewError(null);
    try {
      const headers = await getApiAuthHeaders();
      if (activeWorkspaceRef.current !== requestWorkspace) return;
      const res = await fetch(
        `${API_BASE}/v1/catchments/${encodeURIComponent(slug)}/incidents/${encodeURIComponent(reportId)}/review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({ review_status }),
        },
      );
      if (!res.ok) throw new Error(`Could not ${review_status} report (HTTP ${res.status})`);
      if (activeWorkspaceRef.current !== requestWorkspace) return;
      setReviewRefresh((value) => value + 1);
      setCalibrationRefresh((value) => value + 1);
    } catch (err) {
      if (activeWorkspaceRef.current === requestWorkspace) {
        setReviewError(err instanceof Error ? err.message : "Could not update report review status.");
      }
    } finally {
      if (activeWorkspaceRef.current === requestWorkspace) setReviewingReportId(null);
    }
  };

  const TABS: Array<{ id: AboutTab; label: string }> = [
    { id: "accuracy", label: "Accuracy & Ablation" },
    { id: "calibrate", label: "Weight Calibration" },
    { id: "report", label: "Log Incident" },
    { id: "sources", label: "Sources & Limits" },
  ];

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 text-[#E6EDF5] sm:px-10">
      {dataError && <p role="alert" className="mb-4 rounded-xl border border-rose-400/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">Validation data could not be loaded: {dataError}</p>}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-6">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-sky-400">Validation &amp; Provenance</p>
          <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white">Model Accuracy &amp; Data Sources</h1>
        </div>
        <Link href="/map" className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3.5 py-1.5 font-mono text-xs font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white">
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Map
        </Link>
      </div>

      {validation?.roc_auc != null && (
        <dl className="mt-5 grid grid-cols-2 gap-3 font-mono sm:grid-cols-5">
          {[
            [validation.validated ? "Holdout AUC" : "In-Sample AUC", calResult ? `${calResult.calibrated_roc_auc.toFixed(3)}*` : String(validation.roc_auc), "text-[#5BB4F8]"],
            ["Top-10% Lift", `${calResult ? calResult.calibrated_lift_10_pct.toFixed(2) : validation.lift_top_10_pct}×`, "text-emerald-400"],
            ["Top-20% Hit Rate", `${calResult ? calResult.hit_rate_top_20_pct : validation.hit_rate_top_20_pct}%`, "text-white"],
            ["Incident Points", String(validation.incident_points_in_aoi), "text-amber-300"],
            ["Total Cells", validation.total_cells.toLocaleString(), "text-slate-300"],
          ].map(([lbl, val, cls]) => (
            <SpotlightCard key={lbl} tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
              <dt className="font-sans text-[11px] text-slate-400">{lbl}</dt>
              <dd className={`mt-1 text-xl font-semibold tabular-nums ${cls}`}>{val}</dd>
            </SpotlightCard>
          ))}
        </dl>
      )}
      {validation?.source_name && (
        <p className="mt-2 text-[11px] text-slate-500">Source: {validation.source_name}</p>
      )}

      <div className="mt-5 pb-3">
        <SegmentedControl
          value={tab}
          onChange={setTab}
          layoutId="about-tabs-pill"
          ariaLabel="Validation and methodology sections"
          options={TABS.map((t) => ({ value: t.id, label: t.label }))}
        />
      </div>

      {tab === "accuracy" && ablation && (
        <div className="mt-6 space-y-6">
          <SpotlightCard className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-5 backdrop-blur-xl">
            <h2 className="text-sm font-semibold text-white">Factor Ablation</h2>
            <p className="mt-0.5 text-xs text-slate-400">Change in ROC-AUC and top-10% lift when removing each input signal.</p>
            <div className="mt-4 divide-y divide-white/[0.07]">
              {ablation.ablations.map((r) => (
                <div key={r.removed_factor} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-xs">
                  <span className="text-slate-200">{r.removed_factor}</span>
                  <span className={`font-mono tabular-nums ${r.delta_roc_auc < 0 ? "text-rose-400" : "text-slate-400"}`}>
                    {r.delta_roc_auc >= 0 ? `+${r.delta_roc_auc.toFixed(3)}` : r.delta_roc_auc.toFixed(3)} AUC · {r.ablated_lift_10_pct.toFixed(2)}× lift
                  </span>
                </div>
              ))}
            </div>
          </SpotlightCard>

          <div className="grid gap-3 sm:grid-cols-2">
            {ablation.spatial_blocks.map((blk) => (
              <SpotlightCard key={blk.quadrant} tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 text-xs backdrop-blur-xl">
                <div className="flex items-center justify-between">
                  <p className="font-semibold text-white">{blk.quadrant}</p>
                  <span className="font-mono text-[11px] text-emerald-400">{blk.lift_top_10_pct.toFixed(2)}× lift</span>
                </div>
                <p className="mt-1 font-mono text-[11px] tabular-nums text-slate-400">
                  {blk.cell_count.toLocaleString()} cells · {blk.positive_cells} {blk.positive_cells === 1 ? "positive" : "positives"} · AUC <span className="text-sky-400">{blk.roc_auc.toFixed(3)}</span>
                </p>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                  <div className="h-full rounded-full bg-gradient-to-r from-sky-400 to-emerald-400" style={{ width: `${Math.min(100, Math.round(blk.roc_auc * 100))}%` }} />
                </div>
              </SpotlightCard>
            ))}
          </div>
        </div>
      )}

      {tab === "calibrate" && (
        <div className="mt-6 rounded-xl border border-[#223042] bg-[#101722] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#223042] pb-4">
            <div>
              <h2 className="text-sm font-semibold text-white">Weight Calibration</h2>
              <p className="mt-0.5 text-xs text-slate-400">Evaluate custom factor weights against recorded catchment incidents.</p>
            </div>
            <div className="flex flex-wrap gap-2 font-mono text-[11px]">
              {calPresets.map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setWTerrain(preset.w_terrain);
                    setWImpervious(preset.w_impervious);
                    setWDrainGap(preset.w_drain_gap);
                    setWUnderpass(preset.w_underpass);
                  }}
                  className={idx === 1
                    ? "rounded-lg border border-sky-400/50 bg-sky-500/18 px-3 py-1 font-semibold text-sky-200 transition hover:bg-sky-500/28"
                    : "rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1 font-medium text-slate-200 transition hover:border-sky-400/40 hover:text-white"}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-4 grid gap-4 font-mono text-xs sm:grid-cols-4">
            {[
              ["Impervious", wImpervious, setWImpervious],
              ["Underpass", wUnderpass, setWUnderpass],
              ["Elevation", wTerrain, setWTerrain],
              ["Drain Gap", wDrainGap, setWDrainGap],
            ].map(([lbl, val, setter]) => (
              <div key={lbl as string} className="rounded-lg border border-white/[0.07] bg-[#0B1017] p-3">
                <div className="flex justify-between text-[11px]">
                  <span className="font-sans text-slate-300">{lbl as string}</span>
                  <span className="text-sky-400">{(val as number).toFixed(2)}</span>
                </div>
                <Slider
                  min={0}
                  max={1}
                  step={0.05}
                  value={val as number}
                  onValueChange={(nv) => (setter as (v: number) => void)(nv)}
                  ariaLabel={`${lbl as string} weight`}
                  className="mt-2"
                />
              </div>
            ))}
          </div>

          {calResult && (
            <dl className="mt-5 grid grid-cols-2 divide-x divide-y divide-[#223042] border-t border-[#223042] pt-4 font-mono sm:grid-cols-4 sm:divide-y-0">
              <div className="pr-3">
                <dt className="font-sans text-[10px] text-slate-400">ROC-AUC</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-white">{calResult.calibrated_roc_auc.toFixed(3)}</dd>
              </div>
              <div className="px-3">
                <dt className="font-sans text-[10px] text-slate-400">PR-AUC</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-[#5BB4F8]">{calResult.calibrated_pr_auc.toFixed(3)}</dd>
              </div>
              <div className="px-3">
                <dt className="font-sans text-[10px] text-slate-400">Top-10% Lift</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-emerald-400">{calResult.calibrated_lift_10_pct.toFixed(2)}×</dd>
              </div>
              <div className="pl-3">
                <dt className="font-sans text-[10px] text-slate-400">Top-20% Hit Rate</dt>
                <dd className="mt-1 text-base font-semibold tabular-nums text-white">{calResult.hit_rate_top_20_pct}%</dd>
              </div>
            </dl>
          )}
          {calibrating && <p role="status" className="mt-3 text-xs text-slate-400">Updating calibration metrics…</p>}
          {calibrationError && <p role="alert" className="mt-3 text-xs text-rose-300">Calibration unavailable: {calibrationError}</p>}
        </div>
      )}

      {tab === "report" && (
        <div className="mt-6 space-y-4">
          <div className="rounded-xl border border-[#223042] bg-[#101722] p-5">
          <h2 className="text-sm font-semibold text-white">Log Field Incident</h2>
          <p className="mt-0.5 text-xs text-slate-400">{activeCatchment?.bbox_wgs84 ? `Bounds: ${activeCatchment.bbox_wgs84[1].toFixed(3)}–${activeCatchment.bbox_wgs84[3].toFixed(3)}°N, ${activeCatchment.bbox_wgs84[0].toFixed(3)}–${activeCatchment.bbox_wgs84[2].toFixed(3)}°E.` : "Active catchment bounds."}</p>

          <div className="mt-4 grid gap-2.5 text-xs sm:grid-cols-5">
            <input type="text" value={repLocation} onChange={(e) => setRepLocation(e.target.value)} placeholder="Location / junction" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8] sm:col-span-2" />
            <input type="text" inputMode="decimal" value={repLat} onChange={(e) => { setRepLat(e.target.value); setRepStatus(null); }} placeholder="Lat" aria-label="Latitude" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 font-mono text-white outline-none focus:border-[#5BB4F8]" />
            <input type="text" inputMode="decimal" value={repLng} onChange={(e) => { setRepLng(e.target.value); setRepStatus(null); }} placeholder="Lng" aria-label="Longitude" className="rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 font-mono text-white outline-none focus:border-[#5BB4F8]" />
            <button type="button" onClick={() => void submitFieldIncident()} disabled={repSubmitting || !repLocation.trim()} className="rounded-xl bg-gradient-to-r from-sky-400 to-cyan-300 px-4 py-2 font-bold text-slate-950 shadow-[0_0_20px_rgba(56,189,248,0.25)] transition hover:brightness-110 disabled:opacity-50">
              {repSubmitting ? "Saving…" : "Submit"}
            </button>
          </div>

          <div className="mt-3 grid gap-2.5 sm:grid-cols-[minmax(160px,1fr)_3fr]">
          <label className="block text-xs text-slate-400">
            Source type
            <select
              value={repSourceType}
              onChange={(event) => setRepSourceType(event.target.value as FieldIncidentReport["source_type"])}
              className="mt-1 w-full rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white outline-none focus:border-[#5BB4F8]"
            >
              <option value="field_observation">Field observation</option>
              <option value="official_record">Official record</option>
              <option value="media_report">Media report</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label className="block text-xs text-slate-400">
            Source reference {repSourceType === "official_record" || repSourceType === "media_report" ? "(required URL)" : "(optional)"}
            <input
              type={repSourceType === "official_record" || repSourceType === "media_report" ? "url" : "text"}
              value={repSourceReference}
              onChange={(event) => setRepSourceReference(event.target.value)}
              maxLength={500}
              required={repSourceType === "official_record" || repSourceType === "media_report"}
              placeholder={repSourceType === "official_record" || repSourceType === "media_report" ? "https://source.example/report" : "Optional report, article, or field-log reference"}
              className="mt-1 w-full rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8]"
            />
          </label>
          <label className="block text-xs text-slate-400">
            Direct flood-photo link (optional; HTTPS)
            <input
              type="url"
              value={repImageUrl}
              onChange={(event) => setRepImageUrl(event.target.value)}
              maxLength={1000}
              placeholder="https://source.example/flood-photo.jpg"
              className="mt-1 w-full rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8]"
            />
          </label>
          <label className="block text-xs text-slate-400">
            Photo attribution {repImageUrl.trim() ? "(required)" : "(optional)"}
            <input
              type="text"
              value={repImageCredit}
              onChange={(event) => setRepImageCredit(event.target.value)}
              maxLength={160}
              placeholder="Photographer, publisher, or licence"
              className="mt-1 w-full rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white placeholder-slate-500 outline-none focus:border-[#5BB4F8]"
            />
          </label>
          </div>
          <label className="mt-3 block text-xs text-slate-400">
            Observed at (optional; local time)
            <input
              type="datetime-local"
              value={repObservedAt}
              onChange={(event) => { setRepObservedAt(event.target.value); setRepStatus(null); }}
              className="mt-1 block rounded-md border border-[#223042] bg-[#0B1017] px-3 py-2 text-white outline-none focus:border-[#5BB4F8]"
            />
          </label>
          <label className="mt-3 flex items-start gap-2 text-xs text-slate-300">
            <input
              type="checkbox"
              checked={repCalibrationConsent}
              onChange={(event) => setRepCalibrationConsent(event.target.checked)}
              className="mt-0.5 accent-[#5BB4F8]"
            />
            <span>Include in calibration (requires observed time)</span>
          </label>

          <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <label className="flex items-center gap-1.5 font-mono text-[11px]">
              <span>Depth (cm):</span>
              <input type="number" min={5} max={250} step={1} value={repDepth} onChange={(e) => { setRepDepth(Number(e.target.value)); setRepStatus(null); }} className="w-16 rounded border border-[#223042] bg-[#0B1017] px-2 py-1 text-white" />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {driverTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  aria-pressed={repDriver === tag}
                  onClick={() => setRepDriver(tag)}
                  className={`rounded border px-2.5 py-1 text-[11px] ${
                    repDriver === tag ? "border-[#5BB4F8]/40 bg-[#5BB4F8]/10 text-[#7DD3FC]" : "border-[#223042] text-slate-400 hover:text-white"
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
            {repStatus && <span className={`inline-flex items-center gap-1 font-mono text-[11px] ${repStatus.startsWith("Error:") ? "text-rose-300" : "text-emerald-400"}`}>{!repStatus.startsWith("Error:") && <CheckCircle2 className="h-3.5 w-3.5" />}{repStatus}</span>}
          </div>
          </div>
          {reviewLoading && <p role="status" className="text-xs text-slate-400">Loading pending field reports…</p>}
          {reviewError && <p role="alert" className="text-xs text-rose-300">Review queue: {reviewError}</p>}
          {reviewAccess && (
            <section aria-labelledby="incident-review-heading" className="rounded-xl border border-[#223042] bg-[#101722] p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 id="incident-review-heading" className="text-sm font-semibold text-white">Pending Field Report Review</h2>
                <span className="font-mono text-[11px] text-slate-400">{pendingReports.length} pending</span>
              </div>
              {pendingReports.length === 0 ? (
                <p className="mt-3 text-xs text-slate-400">No reports are waiting for review.</p>
              ) : (
                <ul className="mt-3 divide-y divide-[#223042]">
                  {pendingReports.map((report) => (
                    <li key={report.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-xs">
                      <div className="min-w-[220px] flex-1">
                        <p className="font-semibold text-white">{report.location} · {report.observed_depth_cm} cm</p>
                        <p className="mt-0.5 text-slate-400">
                          {report.driver_tag} · {report.lat.toFixed(5)}, {report.lng.toFixed(5)} · {new Date(report.reported_at_utc).toLocaleString()}
                        </p>
                        {report.reporter_note && <p className="mt-1 text-slate-300">{report.reporter_note}</p>}
                        <p className="mt-1 text-slate-400">Source: {report.source_type.replaceAll("_", " ")}{report.source_reference ? ` · ${report.source_reference}` : " · no reference supplied"}</p>
                        <p className="text-slate-400">Observed: {report.observed_at_utc ? new Date(report.observed_at_utc).toLocaleString() : "time not recorded"}</p>
                        {report.image_url && <div className="mt-2 max-w-xs">
                          <a href={report.image_url} target="_blank" rel="noreferrer" className="text-[#7DD3FC] underline">Open flood photo</a>
                          <Image src={report.image_url} alt={`Flood evidence at ${report.location}`} referrerPolicy="no-referrer" width={320} height={160} className="mt-1 max-h-40 w-full rounded border border-[#223042] object-cover" unoptimized />
                          <p className="text-[10px] text-slate-500">Photo: {report.image_credit}</p>
                        </div>}
                        <p className="text-slate-400">Calibration consent: {report.consent_to_calibration ? "granted" : "not granted"}</p>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={reviewingReportId !== null}
                          onClick={() => void reviewFieldIncident(report.id, "approved")}
                          className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-emerald-300 disabled:opacity-50"
                        >
                          {reviewingReportId === report.id ? "Saving…" : "Approve"}
                        </button>
                        <button
                          type="button"
                          disabled={reviewingReportId !== null}
                          onClick={() => void reviewFieldIncident(report.id, "rejected")}
                          className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-rose-300 disabled:opacity-50"
                        >
                          Reject
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}

      {tab === "sources" && methodology && (
        <div className="mt-6 space-y-6">
          <div className="grid divide-y divide-[#223042] rounded-xl border border-[#223042] bg-[#101722] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {[
              ["01", "Elevation & Land", `${methodology.dem_source_name}, ESA 10m WorldCover, OSM drains & parks.`],
              ["02", "Spatial & CV Prep", `${activeCatchment?.hex_count ?? 0} screening cells plus street-level inlet detection pins.`],
              ["03", "API & Synthesis", "FastAPI simulation engine, Open-Meteo 72h rain & Gemini briefs."],
              ["04", "3D Flow Studio", "MapLibre GL map + Three.js diffusive Manning solver."],
            ].map(([n, t, d]) => (
              <div key={n} className="p-4">
                <p className="font-mono text-[10px] text-slate-500">{n}</p>
                <p className="mt-1 text-xs font-semibold text-white">{t}</p>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{d}</p>
              </div>
            ))}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ["30m Elevation", `${methodology.dem_source_name} · ±30m tolerance`, "Screening ponding and local depression metrics reflect 30m satellite elevation rather than survey-grade LiDAR."],
              ["10m Land Cover", "ESA WorldCover 2021 (CC BY 4.0)", "Separates built-up impervious surfaces from vegetated and permeable land cover."],
              ["Drainage & Parks", "OpenStreetMap (ODbL 1.0)", `Maps trunk drains, road dips, and ${activeCatchment?.park_count ?? 0} public parks; minor lateral grates require field inspection.`],
              ["Runoff Scope Cap", `Zones ≤${methodology.rational_method_max_area_ha} ha`, "Peak flow (L/s) is calculated only for sub-catchment zones within the area cap and is not summed basin-wide. Above the cap the inspector shows 'Suppressed >50 ha' instead of a synthesised rate."],
            ].map(([title, meta, desc]) => (
              <div key={title} className="rounded-xl border border-[#223042] bg-[#101722] p-5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-white">{title}</h3>
                  <span className="font-mono text-[10px] text-slate-400">{meta}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
