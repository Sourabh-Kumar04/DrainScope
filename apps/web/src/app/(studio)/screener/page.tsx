"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Crosshair, Download, ExternalLink, Play } from "lucide-react";
import { screenPortfolioSites } from "@/lib/api";
import { useScenarioParams } from "@/lib/useScenarioParams";
import { useCatchment } from "@/lib/catchment-context";
import { downloadFile, toCsv } from "@/lib/export";
import type { PortfolioScreenResponse, RiskTier, ScreenSiteInput } from "@/lib/types";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Slider } from "@/components/ui/Slider";
import { SpotlightCard } from "@/components/ui/MotionPrimitives";
import { PageHeader } from "@/components/PageHeader";
import Portfolio3DChart from "@/components/Portfolio3DChart";

const MAX_CSV_CHARACTERS = 50_000;

const TIER_PILL: Record<RiskTier, string> = {
  Critical: "border-rose-400/50 bg-rose-500/20 text-rose-300",
  High: "border-orange-400/50 bg-orange-500/20 text-orange-300",
  Moderate: "border-cyan-400/50 bg-cyan-500/20 text-cyan-200",
  Low: "border-emerald-400/50 bg-emerald-500/20 text-emerald-300",
};

interface ParseResult {
  valid: ScreenSiteInput[];
  errors: string[];
  truncatedCount: number;
  rowCount: number;
}

function parseSitesCsv(text: string): ParseResult {
  text = text.replace(/^\uFEFF/, "");
  const valid: ScreenSiteInput[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  const records: Array<{ fields: string[]; line: number; malformed: boolean }> = [];
  let fields: string[] = [];
  let field = "";
  let quoted = false;
  let closedQuote = false;
  let malformed = false;
  let line = 1;
  let recordLine = 1;

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (char === '"') {
        quoted = false;
        closedQuote = true;
      } else if (char === "\r") {
        field += char;
        if (text[i + 1] === "\n") {
          field += "\n";
          i += 1;
        }
        line += 1;
      } else {
        field += char;
        if (char === "\n") line += 1;
      }
      continue;
    }

    if (char === '"' && field.length === 0 && !closedQuote) {
      quoted = true;
    } else if (char === ",") {
      fields.push(field.trim());
      field = "";
      closedQuote = false;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[i + 1] === "\n") i += 1;
      fields.push(field.trim());
      if (fields.some(Boolean) || malformed) records.push({ fields, line: recordLine, malformed });
      fields = [];
      field = "";
      closedQuote = false;
      malformed = false;
      line += 1;
      recordLine = line;
    } else if (char === '"') {
      malformed = true;
    } else if (closedQuote && !/[\t ]/.test(char)) {
      malformed = true;
    } else {
      if (!closedQuote) field += char;
    }
  }
  if (quoted) malformed = true;
  fields.push(field.trim());
  if (fields.some(Boolean) || malformed) records.push({ fields, line: recordLine, malformed });
  const firstRecord = records[0]?.fields.map((value) => value.trim().toLowerCase());
  const dataRecords = firstRecord?.length === 3
    && firstRecord[0] === "name"
    && firstRecord[1] === "lat"
    && firstRecord[2] === "lng"
    ? records.slice(1)
    : records;

  dataRecords.forEach(({ fields: parts, line: sourceLine, malformed: recordMalformed }) => {
    if (recordMalformed) {
      errors.push(`Line ${sourceLine}: malformed CSV quoting`);
      return;
    }
    if (parts[0]?.startsWith("#")) return;
    if (parts.length !== 3 || !parts[0]) {
      errors.push(`Line ${sourceLine}: expected "Name,lat,lng"`);
      return;
    }
    const decimalCoordinate = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
    if (!decimalCoordinate.test(parts[1]) || !decimalCoordinate.test(parts[2])) {
      errors.push(`Line ${sourceLine} (${parts[0]}): latitude and longitude must be numeric coordinates`);
      return;
    }
    const lat = Number(parts[1]);
    const lng = Number(parts[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      errors.push(`Line ${sourceLine} (${parts[0]}): invalid latitude/longitude range`);
      return;
    }
    const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
    if (seen.has(key)) {
      errors.push(`Line ${sourceLine} (${parts[0]}): duplicate coordinate skipped`);
      return;
    }
    seen.add(key);
    valid.push({ name: parts[0], lat, lng });
  });

  const truncatedCount = Math.max(0, valid.length - 100);
  const rowCount = dataRecords.filter(({ fields: parts }) => !parts[0]?.startsWith("#")).length;
  return { valid: valid.slice(0, 100), errors, truncatedCount, rowCount };
}

function SiteScreenerPage() {
  const { slug, activeCatchment } = useCatchment();
  const sampleCsv = useMemo(() => {
    const lms = activeCatchment?.landmarks ?? [];
    if (lms.length > 0) {
      return lms.slice(0, 6).map((l) => `${l.label.replace(/,/g, " ")},${l.lat.toFixed(4)},${l.lng.toFixed(4)}`).join("\n");
    }
    if (activeCatchment) {
      return `${activeCatchment.display_name} Center,${activeCatchment.center_wgs84[1].toFixed(4)},${activeCatchment.center_wgs84[0].toFixed(4)}`;
    }
    return "";
  }, [activeCatchment]);
  const [csvText, setCsvText] = useState("");
  const [seededSlug, setSeededSlug] = useState<string | null>(null);
  if (activeCatchment && seededSlug !== activeCatchment.slug && sampleCsv) {
    setSeededSlug(activeCatchment.slug);
    setCsvText(sampleCsv);
  }
  const [csvInputError, setCsvInputError] = useState<string | null>(null);
  const { rain, setRain, yr, setYr, nbsPct, setNbsPct } = useScenarioParams();
  const [result, setResult] = useState<PortfolioScreenResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [runSeq, setRunSeq] = useState(0);
  const runAbortRef = useRef<AbortController | null>(null);
  const parsedCsv = useMemo(() => parseSitesCsv(csvText), [csvText]);

  useEffect(() => () => {
    runAbortRef.current?.abort();
  }, []);

  const handleRun = async () => {
    if (csvInputError) {
      setError(csvInputError);
      return;
    }
    const parsed = parsedCsv;
    const warnings = [...parsed.errors];
    if (parsed.truncatedCount > 0) {
      warnings.push(`${parsed.truncatedCount} extra row(s) exceeded the 100-site limit and were not sent.`);
    }
    setParseWarnings(warnings);
    const sites = parsed.valid;
    if (sites.length === 0) {
      setResult(null);
      setError("No valid rows found. Use format: Site Name,lat,lng.");
      return;
    }
    runAbortRef.current?.abort();
    const controller = new AbortController();
    runAbortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const res = await screenPortfolioSites(
        slug,
        {
          sites,
          rainfall_mm_hr: rain,
          projection_years: yr,
          nbs_impervious_reduction_pct: nbsPct,
          park_detention_enabled: nbsPct > 0,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setResult({ ...res, sites: res.sites.map((item) => ({ ...item })) });
      setRunSeq((n) => n + 1);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === "AbortError")) return;
      setResult(null);
      setError(err instanceof Error ? err.message : "Screening failed");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const handleExport = () => {
    if (!result) return;
    const rows = result.sites.map((s) => ({
      name: s.name,
      lat: s.lat,
      lng: s.lng,
      in_catchment: s.in_catchment,
      boundary_source: result.boundary_source,
      match_type: s.match_type,
      assessment_note: s.assessment_note,
      screening_score_100: s.screening_score_100,
      risk_tier: s.risk_tier,
      est_ponding_cm: s.est_ponding_cm,
      rain_to_flood_mm_hr: s.rain_to_flood_mm ?? "",
      matched_zone_id: s.matched_zone_id ?? "",
      nearest_osm_drain: s.nearest_drain_name ?? "",
      nearest_drain_m: s.nearest_drain_m ?? "",
      nearest_nbs_park: s.park_name ?? "",
      top_driver: s.top_driver,
    }));
    try {
      downloadFile(`drainscope_${slug}_screen_${rain}mm.csv`, toCsv(rows, result.data_attribution), "text/csv;charset=utf-8");
      setExportMessage("CSV export started.");
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : "Browser could not create the download."}`);
    }
  };

  const DEFAULT_LANDMARKS: Array<[string, string]> = [
    ["Minto Bridge", "Minto Bridge Underpass,28.6341,77.2248"],
    ["ITO Crossing", "ITO Crossing,28.6289,77.2410"],
    ["Pul Prahladpur", "Pul Prahladpur Underpass,28.5008,77.2896"],
    ["Zakhira", "Zakhira Underpass,28.6657,77.1591"],
  ];
  const QUICK_LANDMARKS: Array<[string, string]> =
    (activeCatchment?.landmarks?.length ?? 0) > 0
      ? (activeCatchment?.landmarks ?? []).slice(0, 6).map((l) => [
          l.label.replace(/\s*\/\s*/g, " ").split(" ").slice(0, 2).join(" "),
          `${l.label.replace(/,/g, " ")},${l.lat.toFixed(4)},${l.lng.toFixed(4)}`,
        ])
      : DEFAULT_LANDMARKS;

  const liveRowCount = parsedCsv.rowCount;

  const addLandmarkRow = (row: string) => {
    const label = row.split(",")[0].toLowerCase();
    if (csvText.toLowerCase().includes(label)) return;
    setCsvText((prev) => (prev.trim() ? `${prev.trim()}\n${row}` : row));
    setCsvInputError(null);
    setError(null);
    setParseWarnings([]);
  };

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 sm:px-10">
      <PageHeader
        badge="Portfolio Screening"
        title="Site Flood Check"
        actions={
          result ? (
            <button type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-4 py-2 font-mono text-xs font-semibold text-emerald-200 transition hover:border-emerald-300 hover:bg-emerald-500/25 hover:text-white"
            >
              <Download className="h-3.5 w-3.5" />
              Export Screened CSV
            </button>
          ) : undefined
        }
      />
      {exportMessage && <p role={exportMessage.startsWith("Export failed:") ? "alert" : "status"} className={`mt-2 text-xs ${exportMessage.startsWith("Export failed:") ? "text-rose-300" : "text-emerald-300"}`}>{exportMessage}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-5 backdrop-blur-xl lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-white">
              <Crosshair className="h-3.5 w-3.5 text-[#5BB4F8]" />
              <span>Coordinates (Name, lat, lng)</span>
              <span className="font-mono text-[11px] font-normal text-slate-400">· {liveRowCount} rows</span>
            </label>
            <div className="flex items-center gap-2 text-[11px]">
              <button
                type="button"
                onClick={() => { setCsvText(""); setCsvInputError(null); setError(null); setParseWarnings([]); }}
                className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-medium text-slate-300 transition hover:border-rose-400/40 hover:bg-rose-500/12 hover:text-rose-200"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => { setCsvText(sampleCsv); setCsvInputError(null); setError(null); setParseWarnings([]); }}
                className="rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-medium text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white"
              >
                Load Sample Sites
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={csvText}
            placeholder="Site Name,lat,lng"
            onChange={(e) => {
              if (e.target.value.length > MAX_CSV_CHARACTERS) {
                setCsvInputError(`CSV input is limited to ${MAX_CSV_CHARACTERS.toLocaleString()} characters. Reduce it to at most 100 sites and try again.`);
                return;
              }
              setCsvText(e.target.value);
              setCsvInputError(null);
              setError(null);
              setParseWarnings([]);
            }}
            className="w-full rounded-xl border border-white/[0.1] bg-[#060A12] p-3 font-mono text-xs leading-relaxed text-slate-200 placeholder:text-slate-500 outline-none focus:border-sky-400"
          />
          {csvInputError && <p role="alert" className="mt-2 text-xs text-rose-300">{csvInputError}</p>}

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">Presets:</span>
            {QUICK_LANDMARKS.map(([label, row]) => {
              const added = csvText.toLowerCase().includes(label.toLowerCase());
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => addLandmarkRow(row)}
                  className={`rounded-lg border px-2.5 py-1 font-medium text-[10px] transition ${
                    added
                      ? "border-emerald-400/50 bg-emerald-500/18 text-emerald-200"
                      : "border-white/[0.1] bg-white/[0.04] text-slate-300 hover:border-sky-400/45 hover:bg-sky-500/12 hover:text-white"
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {error && <p className="mt-2.5 text-xs text-rose-400">{error}</p>}
          {parseWarnings.length > 0 && (
            <div className="mt-3 rounded-lg border border-amber-400/30 bg-amber-950/25 p-3 text-[11px] text-amber-200">
              <p className="font-semibold">Notices ({parseWarnings.length}):</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {parseWarnings.slice(0, 6).map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          )}
        </SpotlightCard>

        <SpotlightCard tilt3d className="flex flex-col justify-between rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-5 backdrop-blur-xl">
          <div className="space-y-4">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate-400">Scenario Parameters</h2>

            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-400">Rainfall Intensity</span>
                <span className="font-mono font-semibold text-sky-400">{rain} mm/hr</span>
              </div>
              <Slider min={10} max={150} step={5} value={rain} onValueChange={setRain} ariaLabel="Rainfall intensity mm per hour" />
            </div>

            <div>
              <span className="mb-1.5 block text-xs text-slate-400">Projection Horizon</span>
              <SegmentedControl
                value={yr}
                onChange={setYr}
                layoutId="screener-yr-pill"
                ariaLabel="Projection horizon"
                className="grid w-full grid-cols-4"
                options={([0, 2, 5, 10] as const).map((y) => ({ value: y, label: y === 0 ? "Now" : `+${y}Y` }))}
              />
            </div>

            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-400">Impervious Reduction</span>
                <span className="font-mono text-emerald-400">-{nbsPct}%</span>
              </div>
              <Slider min={0} max={40} step={5} tone="emerald" value={nbsPct} onValueChange={setNbsPct} ariaLabel="Impervious reduction percent" />
            </div>
          </div>

          <button type="button"
            onClick={handleRun}
            disabled={loading || Boolean(csvInputError)}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-400 via-cyan-400 to-teal-300 py-2.5 text-xs font-bold text-slate-950 shadow-[0_0_24px_rgba(56,189,248,0.28)] transition hover:brightness-110 active:scale-[0.98] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {loading ? "Screening…" : "Run Portfolio Screen"}
          </button>
        </SpotlightCard>
      </div>

      {result && (
        <div className="mt-6 space-y-5">
          <dl className="grid grid-cols-2 gap-3 font-mono sm:grid-cols-4">
            <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
              <dt className="font-sans text-[11px] text-slate-400">Mean Score</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-[#5BB4F8]">{result.mean_score_100} / 100</dd>
            </SpotlightCard>
            <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
              <dt className="font-sans text-[11px] text-slate-400">Critical</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-rose-400">{result.critical_count}</dd>
            </SpotlightCard>
            <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
              <dt className="font-sans text-[11px] text-slate-400">High</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-amber-300">{result.high_count}</dd>
            </SpotlightCard>
            <SpotlightCard tilt3d className="rounded-2xl border border-white/[0.08] bg-[#070B12]/90 p-4 backdrop-blur-xl">
              <dt className="font-sans text-[11px] text-slate-400">In AOI</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{result.in_catchment_count} / {result.total_sites}</dd>
            </SpotlightCard>
          </dl>

          <Portfolio3DChart sites={result.sites} />

          <div className="relative overflow-x-auto rounded-2xl border border-white/[0.08] bg-[#070B12]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_20px_48px_-16px_rgba(0,0,0,0.65)] backdrop-blur-xl">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-white/[0.08] bg-[#090F1A]/95 text-[10px] font-medium uppercase tracking-wider text-slate-400 backdrop-blur-md">
                <tr>
                  <th className="px-4 py-3">Site</th>
                  <th className="px-3 py-3">Score</th>
                  <th className="px-3 py-3">Tier</th>
                  <th className="px-3 py-3">Depth</th>
                  <th className="px-3 py-3">Onset</th>
                  <th className="px-3 py-3">Top Driver</th>
                  <th className="px-3 py-3">Nearest Drain</th>
                  <th className="px-4 py-3 text-right">Map</th>
                </tr>
              </thead>
              <tbody key={`${runSeq}-${rain}-${yr}-${nbsPct}`} className="divide-y divide-[#1A2535]">
                {result.sites.map((s, idx) => (
                  <tr key={`${s.name}-${idx}`} className="transition hover:bg-white/[0.025]">
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{s.name}</p>
                      <p className="font-mono text-[10px] text-slate-400">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</p>
                    </td>
                    <td className="px-3 py-3 font-mono text-sm font-semibold tabular-nums text-white">
                      <div>{s.screening_score_100}</div>
                      <div className="mt-1 h-1 w-12 overflow-hidden rounded-full bg-white/[0.07]">
                        <div className="h-full rounded-full bg-cyan-400/80" style={{ width: `${Math.min(100, s.screening_score_100)}%` }} />
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${TIER_PILL[s.risk_tier]}`}>
                        {s.risk_tier}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-rose-300">
                      {s.est_ponding_cm > 0 ? `~${s.est_ponding_cm} cm` : "0 cm"}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-[#5BB4F8]">
                      {s.rain_to_flood_mm === null || s.rain_to_flood_mm === undefined
                        ? "—"
                        : s.rain_to_flood_mm >= 150
                          ? ">150 mm/hr"
                          : `>=${s.rain_to_flood_mm} mm/hr`}
                    </td>
                    <td className="px-3 py-3 text-slate-300">{s.top_driver}</td>
                    <td className="px-3 py-3 text-slate-300">
                      {s.nearest_drain_name
                        ? `${s.nearest_drain_name} (${
                            s.nearest_drain_m !== null && s.nearest_drain_m !== undefined && s.nearest_drain_m >= 2000
                              ? `${(s.nearest_drain_m / 1000).toFixed(1)} km distant`
                              : `${s.nearest_drain_m ?? "—"} m`
                          })`
                        : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {s.matched_zone_id ? (
                        <Link
                          href={`/map?zone=${encodeURIComponent(s.matched_zone_id)}&rain=${rain}&yr=${yr}`}
                          className="inline-flex items-center gap-1 rounded-lg border border-sky-400/40 bg-sky-500/15 px-2.5 py-1 font-mono text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white"
                        >
                          {s.matched_zone_id}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-[11px] text-slate-400">Outside pockets</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default function SiteScreenerPageWithSuspense() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen w-full items-center justify-center bg-[#04070D] font-mono text-xs text-slate-400">
          Loading Site Screener…
        </div>
      }
    >
      <SiteScreenerPage />
    </Suspense>
  );
}
