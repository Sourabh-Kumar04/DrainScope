"use client";

import { Suspense, useMemo, useState } from "react";
import Link from "next/link";
import { Crosshair, Download, ExternalLink, Play } from "lucide-react";
import { screenPortfolioSites } from "@/lib/api";
import { useScenarioParams } from "@/lib/useScenarioParams";
import { downloadFile, toCsv } from "@/lib/export";
import type { PortfolioScreenResponse, RiskTier, ScreenSiteInput } from "@/lib/types";

const SAMPLE_CSV = `Moolchand Crossing,28.5644,77.2342
Defence Colony Market,28.5714,77.2330
Lajpat Nagar Central,28.5677,77.2432
Chirag Delhi Junction,28.5389,77.2323
AIIMS Flyover South,28.5703,77.2098
Nehru Place District,28.5493,77.2530
Saket Select Citywalk,28.5285,77.2190`;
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
  const [csvText, setCsvText] = useState(SAMPLE_CSV);
  const [csvInputError, setCsvInputError] = useState<string | null>(null);
  const { rain, setRain, yr, setYr, nbsPct, setNbsPct } = useScenarioParams();
  const [result, setResult] = useState<PortfolioScreenResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [runSeq, setRunSeq] = useState(0);
  const parsedCsv = useMemo(() => parseSitesCsv(csvText), [csvText]);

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
      setError("No valid rows found. Use format: Site Name,lat,lng (e.g., Moolchand,28.5644,77.2342).");
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await screenPortfolioSites("barapullah", {
        sites,
        rainfall_mm_hr: rain,
        projection_years: yr,
        nbs_impervious_reduction_pct: nbsPct,
        park_detention_enabled: nbsPct > 0,
      });
      setResult({ ...res, sites: res.sites.map((item) => ({ ...item })) });
      setRunSeq((n) => n + 1);
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : "Screening failed");
    } finally {
      setLoading(false);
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
      downloadFile(`drainscope_portfolio_screen_${rain}mm.csv`, toCsv(rows, result.data_attribution), "text/csv;charset=utf-8");
      setExportMessage("CSV export started.");
    } catch (err) {
      setExportMessage(`Export failed: ${err instanceof Error ? err.message : "Browser could not create the download."}`);
    }
  };

  const QUICK_LANDMARKS: Array<[string, string]> = [
    ["Moolchand", "Moolchand Crossing,28.5644,77.2342"],
    ["AIIMS Flyover", "AIIMS Flyover South,28.5703,77.2098"],
    ["Nehru Place", "Nehru Place District,28.5493,77.2530"],
    ["Lajpat Nagar", "Lajpat Nagar Central,28.5677,77.2432"],
    ["Defence Colony", "Defence Colony Market,28.5714,77.2330"],
    ["Chirag Delhi", "Chirag Delhi Junction,28.5389,77.2323"],
    ["Saket", "Saket Select Citywalk,28.5285,77.2190"],
  ];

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
    <div className="mx-auto max-w-6xl px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#223042] pb-6">
        <div>
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#5BB4F8]">
            Portfolio Screening
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white">Site Flood Check</h1>
          <p className="mt-1 text-xs text-slate-400">
            Evaluate up to 100 coordinates for 0–100 flood susceptibility, onset rainfall, and nearest drainage or park relief.
          </p>
        </div>

        {result && (
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-[#101722] px-3.5 py-2 font-mono text-xs text-slate-200 transition hover:border-white/25 hover:text-white"
          >
            <Download className="h-3.5 w-3.5 text-[#5BB4F8]" />
            Export Screened CSV
          </button>
        )}
      </div>
      {exportMessage && <p role={exportMessage.startsWith("Export failed:") ? "alert" : "status"} className={`mt-2 text-xs ${exportMessage.startsWith("Export failed:") ? "text-rose-300" : "text-emerald-300"}`}>{exportMessage}</p>}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-[#223042] bg-[#101722] p-5 lg:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-white">
              <Crosshair className="h-3.5 w-3.5 text-[#5BB4F8]" />
              <span>Coordinates (Name, lat, lng)</span>
              <span className="font-mono text-[11px] font-normal text-slate-400">· {liveRowCount} rows</span>
            </label>
            <div className="flex items-center gap-3 text-[11px]">
              <button
                type="button"
                onClick={() => { setCsvText(""); setCsvInputError(null); setError(null); setParseWarnings([]); }}
                className="text-slate-400 hover:text-white"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => { setCsvText(SAMPLE_CSV); setCsvInputError(null); setError(null); setParseWarnings([]); }}
                className="font-medium text-[#5BB4F8] hover:underline"
              >
                Load 7 South Delhi Samples
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={csvText}
            placeholder="Moolchand Crossing,28.5644,77.2342"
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
            className="w-full rounded-lg border border-[#223042] bg-[#0B1017] p-3 font-mono text-xs leading-relaxed text-slate-200 placeholder-slate-600 outline-none focus:border-[#5BB4F8]"
          />
          {csvInputError && <p role="alert" className="mt-2 text-xs text-rose-300">{csvInputError}</p>}
          <p className="mt-2 text-[10px] leading-relaxed text-slate-500">
            Optional header: <code>name,lat,lng</code>. Quote names that contain commas, for example <code>&quot;Hospital, East&quot;,28.56,77.23</code>. Limit: {MAX_CSV_CHARACTERS.toLocaleString()} characters.
          </p>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-slate-500">Presets:</span>
            {QUICK_LANDMARKS.map(([label, row]) => {
              const added = csvText.toLowerCase().includes(label.toLowerCase());
              return (
                <button
                  key={label}
                  type="button"
                  onClick={() => addLandmarkRow(row)}
                  className={`rounded border px-2 py-0.5 text-[10px] transition ${
                    added
                      ? "border-[#5BB4F8]/35 bg-[#5BB4F8]/10 text-[#7DD3FC]"
                      : "border-[#223042] bg-[#0B1017] text-slate-400 hover:text-white"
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
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-[#223042] bg-[#101722] p-5">
          <div className="space-y-4">
            <h2 className="font-mono text-[11px] uppercase tracking-[0.16em] text-slate-400">Scenario Parameters</h2>

            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-400">Rainfall Intensity</span>
                <span className="font-mono font-semibold text-[#5BB4F8]">{rain} mm/hr</span>
              </div>
              <input
                type="range" min={10} max={150} step={5} value={rain}
                onChange={(e) => setRain(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <span className="mb-1.5 block text-xs text-slate-400">Projection Horizon</span>
              <div className="grid grid-cols-4 gap-1 rounded-lg border border-white/[0.07] bg-[#0B1017] p-1 font-mono text-[11px]">
                {([0, 2, 5, 10] as const).map((y) => (
                  <button
                    key={y}
                    type="button"
                    onClick={() => setYr(y)}
                    className={`rounded py-1 transition ${
                      yr === y ? "bg-[#192436] font-semibold text-[#5BB4F8]" : "text-slate-400 hover:text-white"
                    }`}
                  >
                    {y === 0 ? "Now" : `+${y}Y`}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="mb-1.5 flex justify-between text-xs">
                <span className="text-slate-400">Impervious Reduction</span>
                <span className="font-mono text-emerald-400">-{nbsPct}%</span>
              </div>
              <input
                type="range" min={0} max={40} step={5} value={nbsPct}
                onChange={(e) => setNbsPct(Number(e.target.value))}
                className="w-full cursor-pointer"
              />
            </div>
          </div>

          <button
            onClick={handleRun}
            disabled={loading || Boolean(csvInputError)}
            className="mt-5 flex w-full items-center justify-center gap-2 rounded-md bg-[#5BB4F8] py-2.5 text-xs font-semibold text-[#071018] transition hover:bg-[#7DD3FC] disabled:opacity-50"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {loading ? "Screening…" : "Run Portfolio Screen"}
          </button>
        </div>
      </div>

      {result && (
        <div className="mt-6 space-y-5">
          <p role="note" className="rounded-lg border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 text-xs leading-relaxed text-amber-100/80">
            {result.assessment_note}
          </p>
          <dl className="grid grid-cols-2 divide-x divide-y divide-[#223042] rounded-xl border border-[#223042] bg-[#101722] font-mono sm:grid-cols-4 sm:divide-y-0">
            <div className="p-4">
              <dt className="font-sans text-[11px] text-slate-400">Mean Score</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-[#5BB4F8]">{result.mean_score_100} / 100</dd>
            </div>
            <div className="p-4">
              <dt className="font-sans text-[11px] text-slate-400">Critical</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-rose-400">{result.critical_count}</dd>
            </div>
            <div className="p-4">
              <dt className="font-sans text-[11px] text-slate-400">High</dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-amber-300">{result.high_count}</dd>
            </div>
            <div className="p-4">
              <dt className="font-sans text-[11px] text-slate-400">
                {result.boundary_source === "configured_polygon" ? "Inside Pilot Polygon" : "Inside Configured BBox"}
              </dt>
              <dd className="mt-1 text-xl font-semibold tabular-nums text-white">{result.in_catchment_count} / {result.total_sites}</dd>
            </div>
          </dl>

          <div className="overflow-x-auto rounded-xl border border-[#223042] bg-[#101722]">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#223042] text-[10px] font-medium uppercase tracking-wider text-slate-400">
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
                      <p className="font-mono text-[10px] text-slate-500">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</p>
                      <p title={s.assessment_note} className="mt-1 text-[10px] text-slate-500">
                        {s.match_type.replaceAll("_", " ")}
                      </p>
                    </td>
                    <td className="px-3 py-3 font-mono text-sm font-semibold tabular-nums text-white">{s.screening_score_100}</td>
                    <td className="px-3 py-3">
                      <span className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${TIER_PILL[s.risk_tier]}`}>
                        {s.risk_tier}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-rose-300">
                      {s.est_ponding_cm > 0 ? `~${s.est_ponding_cm} cm` : "0 cm"}
                    </td>
                    <td className="px-3 py-3 font-mono tabular-nums text-[#5BB4F8]">
                      {s.rain_to_flood_mm ? `>=${s.rain_to_flood_mm} mm/hr` : "—"}
                    </td>
                    <td className="px-3 py-3 text-slate-300">{s.top_driver}</td>
                    <td className="px-3 py-3 text-slate-300">
                      {s.nearest_drain_name ? `${s.nearest_drain_name} (${s.nearest_drain_m}m)` : "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {s.matched_zone_id ? (
                        <Link
                          href={`/map?zone=${encodeURIComponent(s.matched_zone_id)}&rain=${rain}&yr=${yr}`}
                          className="inline-flex items-center gap-1 font-mono text-[11px] text-[#7DD3FC] hover:text-white"
                        >
                          {s.matched_zone_id}
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : (
                        <span className="text-[11px] text-slate-500">Outside pockets</span>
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
        <div className="flex h-screen w-full items-center justify-center bg-[#0B1017] font-mono text-xs text-slate-400">
          Loading Site Screener…
        </div>
      }
    >
      <SiteScreenerPage />
    </Suspense>
  );
}
