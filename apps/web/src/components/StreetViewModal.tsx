"use client";

import { useEffect, useRef, useState } from "react";
import { Viewer } from "mapillary-js";
import "mapillary-js/dist/mapillary.css";
import { CloudRain, Columns2, Compass, ExternalLink, Eye, KeyRound, Loader2, MapPin, Pause, Play, Sparkles, Trees, X } from "lucide-react";
import { motion } from "motion/react";
import { fetchStreetDepthFlood, resolveApiUrl } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { StreetDepthResponse, ZoneProperties } from "@/lib/types";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Slider } from "@/components/ui/Slider";

interface StreetViewModalProps {
  zone: ZoneProperties;
  initialRainfallMmHr?: number;
  onClose: () => void;
}

type ViewTab = "live_flood" | "split_nbs" | "explore_360";

interface MapillaryCandidate {
  id: string;
  is_pano?: boolean;
  captured_at?: number;
  geometry?: { coordinates?: [number, number] };
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function findNearestMapillaryImage(lat: number, lng: number, token: string, signal: AbortSignal, catchmentSlug: string) {
  const fetchWithTimeout = async (url: string, ms: number) => {
    const inner = new AbortController();
    const onAbort = () => inner.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => inner.abort(), ms);
    try {
      return await fetch(url, { signal: inner.signal });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  };

  try {
    const r = 0.0055;
    const bbox = `${(lng - r).toFixed(6)},${(lat - r).toFixed(6)},${(lng + r).toFixed(6)},${(lat + r).toFixed(6)}`;
    const [graphRes, fallbackRes] = await Promise.allSettled([
      fetchWithTimeout(
        `https://graph.mapillary.com/images?access_token=${encodeURIComponent(token)}&fields=id,is_pano,captured_at,geometry&bbox=${bbox}&limit=50`,
        1200,
      ),
      fetchWithTimeout(
        resolveApiUrl(`/v1/catchments/${encodeURIComponent(catchmentSlug)}/micro`),
        1200,
      ),
    ]);

    if (graphRes.status === "fulfilled") {
      const res = graphRes.value;
      if (res.status === 401 || res.status === 403) {
        throw new Error("Mapillary token rejected (401/403). Check NEXT_PUBLIC_MAPILLARY_TOKEN.");
      }
      if (res.ok) {
        const items = ((await res.json()) as { data?: MapillaryCandidate[] }).data ?? [];
        const scored = items
          .map((item) => ({
            item,
            distM: item.geometry?.coordinates ? haversineMeters(lat, lng, item.geometry.coordinates[1], item.geometry.coordinates[0]) : 9999,
          }))
          .sort((a, b) => {
            const panoDiff = Number(Boolean(b.item.is_pano)) - Number(Boolean(a.item.is_pano));
            return panoDiff !== 0 && Math.abs(a.distM - b.distM) < 200 ? panoDiff : a.distM - b.distM;
          });
        if (scored[0]) {
          return {
            id: scored[0].item.id,
            isPano: Boolean(scored[0].item.is_pano),
            distM: Math.round(scored[0].distM),
            capturedDate: scored[0].item.captured_at ? new Date(scored[0].item.captured_at).toISOString().slice(0, 10) : null,
          };
        }
      }
    }

    if (fallbackRes.status === "fulfilled" && fallbackRes.value.ok) {
      const fc = (await fallbackRes.value.json()) as {
        features?: Array<{
          geometry?: { coordinates?: [number, number] };
          properties?: { image_id?: string; captured_date?: string };
        }>;
      };
      const best = (fc.features ?? [])
        .filter((f) => f.properties?.image_id && f.geometry?.coordinates)
        .map((f) => ({
          id: String(f.properties!.image_id),
          capturedDate: f.properties?.captured_date ?? null,
          distM: Math.round(haversineMeters(lat, lng, f.geometry!.coordinates![1], f.geometry!.coordinates![0])),
        }))
        .sort((a, b) => a.distM - b.distM)[0];
      if (best) return { id: best.id, isPano: false, distM: best.distM, capturedDate: best.capturedDate };
    }
  } catch (err) {
    if (signal.aborted) throw err;
    if (err instanceof Error && err.message.includes("401/403")) throw err;
  }
  return null;
}

const VERT_SRC = `attribute vec2 a_pos; varying vec2 v_uv; void main(){ v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5); gl_Position = vec4(a_pos, 0.0, 1.0); }`;
const FRAG_SRC = `
precision highp float;
varying vec2 v_uv;
uniform sampler2D u_photo;
uniform sampler2D u_ground;
uniform float u_time, u_waterLeft, u_waterRight, u_splitX, u_rain;
float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main(){
  vec2 uv = v_uv;
  vec3 orig = texture2D(u_photo, uv).rgb;
  float groundH = texture2D(u_ground, uv).r;
  float waterLevel = uv.x > u_splitX ? u_waterRight : u_waterLeft;
  float persp = 1.0 / max(0.08, (uv.y - 0.44));
  vec2 flowUV = vec2((uv.x - 0.5) * persp * 2.2, persp * 0.85);
  float t = u_time * (0.8 + u_rain * 1.1);
  float w1 = noise(flowUV * 3.5 + vec2(t * 0.55, -t * 1.35));
  float w2 = noise(flowUV * 8.0 + vec2(-t * 0.35, -t * 2.1));
  float w3 = sin(flowUV.y * 14.0 - t * 4.2 + w1 * 3.0) * 0.5 + 0.5;
  float ripple = (w1 * 0.45 + w2 * 0.35 + w3 * 0.20) - 0.5;
  float submergence = waterLevel - groundH;
  float waterMask = smoothstep(-0.025, 0.045, submergence);
  float wetCollar = smoothstep(-0.09, -0.01, submergence) * (1.0 - waterMask);
  vec3 col = mix(orig, orig * vec3(0.88, 0.92, 0.97), 0.25 * u_rain) * (1.0 - wetCollar * 0.32);
  if (waterMask > 0.001) {
    float reflY = clamp(uv.y - max(0.06, (uv.y - 0.48) * 1.35) + ripple * 0.032, 0.02, 0.98);
    float reflX = clamp(uv.x + ripple * 0.018 * (1.0 / max(1.0, persp * 0.35)), 0.01, 0.99);
    vec3 reflCol = texture2D(u_photo, vec2(reflX, reflY)).rgb;
    float depthFactor = clamp(submergence * 3.0, 0.0, 1.0);
    vec3 murkyWater = mix(vec3(0.18, 0.21, 0.19), vec3(0.09, 0.14, 0.16), depthFactor);
    float fresnel = clamp(0.28 + (1.0 - uv.y) * 0.55, 0.25, 0.72);
    vec3 waterCol = mix(murkyWater, reflCol * vec3(0.78, 0.85, 0.90), fresnel);
    waterCol += vec3(0.75, 0.86, 0.92) * smoothstep(0.22, 0.46, ripple) * (0.28 + 0.25 * u_rain);
    float edgeFoam = smoothstep(0.0, 0.03, submergence) * (1.0 - smoothstep(0.03, 0.08, submergence));
    waterCol = mix(waterCol, vec3(0.72, 0.78, 0.80), edgeFoam * 0.28);
    col = mix(col, waterCol, waterMask * clamp(0.62 + depthFactor * 0.32, 0.0, 0.94));
  }
  if (u_rain > 0.05) {
    float streak = smoothstep(0.94, 0.995, noise(vec2(uv.x * 95.0 + uv.y * 14.0, uv.y * 18.0 - u_time * (5.5 + u_rain * 4.5))));
    col += vec3(0.72, 0.84, 0.92) * streak * (0.12 + 0.22 * u_rain);
  }
  if (u_splitX < 1.02 && abs(uv.x - u_splitX) < 0.0025) col = vec3(0.78, 1.0, 0.0);
  gl_FragColor = vec4(col, 1.0);
}`;

function buildClientGroundMaskDataUrl(w = 640, h = 360): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const img = ctx.createImageData(w, h);
  const d = img.data;
  for (let y = 0; y < h; y++) {
    const ny = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const nx = x / (w - 1);
      let hVal = 1.0;
      if (ny > 0.46) {
        const t = (ny - 0.46) / 0.54;
        const centerDist = Math.abs(nx - 0.5) * 2.0;
        const curbRise = Math.pow(Math.max(0, centerDist - 0.52) / 0.48, 1.8) * 0.42;
        const micro = (Math.sin(nx * 23.0 + ny * 11.0) * 0.5 + Math.cos(nx * 41.0 - ny * 19.0) * 0.5) * 0.025;
        hVal = Math.max(0.03, Math.min(1.0, (1.0 - Math.pow(t, 0.85)) * 0.64 + curbRise + micro));
      }
      const v = Math.round(hVal * 255);
      const idx = (y * w + x) * 4;
      d[idx] = v;
      d[idx + 1] = v;
      d[idx + 2] = v;
      d[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c.toDataURL("image/png");
}

function buildSyntheticStreetPhotoDataUrl(w = 640, h = 360): string {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) return "";
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.5);
  sky.addColorStop(0, "#172030");
  sky.addColorStop(1, "#2a394f");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h * 0.5);
  const road = ctx.createLinearGradient(0, h * 0.48, 0, h);
  road.addColorStop(0, "#242c37");
  road.addColorStop(1, "#181f28");
  ctx.fillStyle = road;
  ctx.fillRect(0, h * 0.48, w, h * 0.52);
  ctx.fillStyle = "#111722";
  ctx.fillRect(0, h * 0.18, w * 0.22, h * 0.34);
  ctx.fillRect(w * 0.78, h * 0.14, w * 0.22, h * 0.38);
  return c.toDataURL("image/jpeg", 0.9);
}

async function buildClientStreetDepthFallback(
  imageId: string,
  token: string,
  signal: AbortSignal,
): Promise<StreetDepthResponse> {
  let w = 640;
  let h = 360;
  let imageB64 = "";
  try {
    const metaCtrl = new AbortController();
    const onAbort = () => metaCtrl.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => metaCtrl.abort(), 3500);
    try {
      const res = await fetch(
        `https://graph.mapillary.com/${encodeURIComponent(imageId)}?access_token=${encodeURIComponent(token)}&fields=thumb_1024_url,thumb_2048_url`,
        { signal: metaCtrl.signal },
      );
      if (res.ok) {
        const meta = (await res.json()) as { thumb_1024_url?: string; thumb_2048_url?: string };
        const url = meta.thumb_1024_url || meta.thumb_2048_url;
        if (url) {
          const photo = await loadImageElement(url);
          w = Math.min(1024, photo.naturalWidth || 640);
          h = Math.min(576, photo.naturalHeight || 360);
          const c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          const ctx = c.getContext("2d");
          if (ctx) {
            ctx.drawImage(photo, 0, 0, w, h);
            imageB64 = c.toDataURL("image/jpeg", 0.88);
          }
        }
      }
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  } catch (err) {
    // Fall back to synthetic street scene when external Mapillary photo fetch fails.
    if (process.env.NODE_ENV !== "production") {
      console.warn("Mapillary fallback photo fetch failed:", err);
    }
  }
  if (!imageB64) imageB64 = buildSyntheticStreetPhotoDataUrl(w, h);
  const groundMaskB64 = buildClientGroundMaskDataUrl(w, h);
  return {
    image_id: imageId,
    width: w,
    height: h,
    model_used: "Client Road-Plane Fallback",
    image_b64: imageB64,
    ground_mask_b64: groundMaskB64,
  };
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode texture image"));
    img.src = src;
  });
}

export default function StreetViewModal({ zone, initialRainfallMmHr = 60, onClose }: StreetViewModalProps) {
  const { slug } = useCatchment();
  const viewerMountRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const token = (process.env.NEXT_PUBLIC_MAPILLARY_TOKEN || "").trim();

  const [activeTab, setActiveTab] = useState<ViewTab>("live_flood");
  const [rainfallMmHr, setRainfallMmHr] = useState(initialRainfallMmHr);
  const [nbsEnabled, setNbsEnabled] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [splitX, setSplitX] = useState(0.5);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "empty" | "error">(token ? "loading" : "idle");
  const [depthLoading, setDepthLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [imageMeta, setImageMeta] = useState<{ id: string; isPano: boolean; distM: number; capturedDate: string | null } | null>(null);
  const [activeImageId, setActiveImageId] = useState<string | null>(null);
  const [depthAssets, setDepthAssets] = useState<StreetDepthResponse | null>(null);

  const baseDepthCm = Math.max(12, zone.est_ponding_cm);
  const floodedDepthCm = Math.min(125, Math.max(6, Math.round(baseDepthCm * (rainfallMmHr / Math.max(10, initialRainfallMmHr)))));
  const nbsDepthCm = Math.min(125, Math.max(4, Math.round(floodedDepthCm * 0.52)));
  const currentDepthCm = nbsEnabled ? nbsDepthCm : floodedDepthCm;
  const cmToShader = (cm: number) => Math.min(0.60, Math.max(0.10, 0.12 + (cm / 125) * 0.46));

  const stateRef = useRef({ waterLeft: cmToShader(currentDepthCm), waterRight: cmToShader(nbsDepthCm), splitX: 1.1, rain: rainfallMmHr / 150, playing: isPlaying });
  stateRef.current = {
    waterLeft: activeTab === "split_nbs" ? cmToShader(floodedDepthCm) : cmToShader(currentDepthCm),
    waterRight: cmToShader(nbsDepthCm),
    splitX: activeTab === "split_nbs" ? splitX : 1.1,
    rain: rainfallMmHr / 150,
    playing: isPlaying,
  };

  const severityLabel = currentDepthCm >= 60 ? "Engine Stall / Impassable" : currentDepthCm >= 30 ? "Wheel-Hub Deep · Traffic Crawling" : "Ankle-Deep · Kerbside Ponding";
  const googleStreetViewUrl = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${zone.centroid_lat},${zone.centroid_lng}`;

  useEffect(() => {
    if (!token) return;
    const ctrl = new AbortController();
    setStatus("loading"); setErrorMsg(null); setDepthAssets(null);
    findNearestMapillaryImage(zone.centroid_lat, zone.centroid_lng, token, ctrl.signal, slug)
      .then((found) => {
        if (ctrl.signal.aborted) return;
        if (!found) return setStatus("empty");
        setImageMeta(found); setActiveImageId(found.id); setStatus("ready");
      })
      .catch((err: Error) => { if (err.name !== "AbortError") { setErrorMsg(err.message); setStatus("error"); } });
    return () => ctrl.abort();
  }, [zone.centroid_lat, zone.centroid_lng, token, slug]);

  useEffect(() => {
    if (!token || !activeImageId) return;
    const ctrl = new AbortController();
    setDepthLoading(true);
    const raceWithTimeout = async (): Promise<StreetDepthResponse> => {
      const inner = new AbortController();
      const onAbort = () => inner.abort();
      ctrl.signal.addEventListener("abort", onAbort, { once: true });
      const timer = setTimeout(() => inner.abort(), 2400);
      try {
        return await fetchStreetDepthFlood(activeImageId, token, inner.signal);
      } catch (err) {
        if (ctrl.signal.aborted) throw err;
        return await buildClientStreetDepthFallback(activeImageId, token, ctrl.signal);
      } finally {
        clearTimeout(timer);
        ctrl.signal.removeEventListener("abort", onAbort);
      }
    };
    raceWithTimeout()
      .then((assets) => { if (!ctrl.signal.aborted) { setDepthAssets(assets); setErrorMsg(null); } })
      .catch((err: Error) => { if (err.name !== "AbortError" && !ctrl.signal.aborted) setErrorMsg(err.message); })
      .finally(() => { if (!ctrl.signal.aborted) setDepthLoading(false); });
    return () => ctrl.abort();
  }, [activeImageId, token]);

  useEffect(() => {
    if (activeTab !== "explore_360" || !token || !activeImageId || !viewerMountRef.current) return;
    const viewer = new Viewer({
      accessToken: token, container: viewerMountRef.current, imageId: activeImageId,
      component: { cover: false, attribution: true, direction: true, sequence: true, zoom: true },
    });
    viewer.on("image", (evt) => { if (evt.image?.id) setActiveImageId(evt.image.id); });
    return () => viewer.remove();
  }, [activeTab, token, activeImageId]);

  useEffect(() => {
    if (activeTab === "explore_360" || !depthAssets || !glCanvasRef.current) return;
    const canvas = glCanvasRef.current;
    const gl = canvas.getContext("webgl", { antialias: true, preserveDrawingBuffer: false });
    if (!gl) return;

    let cancelled = false, rafId = 0;
    const compile = (type: number, src: string) => { const sh = gl.createShader(type)!; gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
    gl.linkProgram(prog); gl.useProgram(prog);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(prog, "a_pos");
    gl.enableVertexAttribArray(posLoc); gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const bindTex = (unit: number, img: HTMLImageElement) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    };

    const u = Object.fromEntries(["u_photo", "u_ground", "u_time", "u_waterLeft", "u_waterRight", "u_splitX", "u_rain"].map((n) => [n, gl.getUniformLocation(prog, n)]));

    Promise.all([loadImageElement(depthAssets.image_b64), loadImageElement(depthAssets.ground_mask_b64)]).then(([photoImg, groundImg]) => {
      if (cancelled) return;
      bindTex(0, photoImg); bindTex(1, groundImg);
      gl.uniform1i(u.u_photo, 0); gl.uniform1i(u.u_ground, 1);
      let t = 0, smoothLeft = stateRef.current.waterLeft, smoothRight = stateRef.current.waterRight;
      const render = () => {
        if (cancelled) return;
        rafId = requestAnimationFrame(render);
        const parent = canvas.parentElement;
        if (parent && (canvas.width !== parent.clientWidth || canvas.height !== parent.clientHeight)) {
          canvas.width = parent.clientWidth; canvas.height = parent.clientHeight;
          gl.viewport(0, 0, canvas.width, canvas.height);
        }
        if (stateRef.current.playing) t += 0.016;
        smoothLeft += (stateRef.current.waterLeft - smoothLeft) * 0.08;
        smoothRight += (stateRef.current.waterRight - smoothRight) * 0.08;
        gl.uniform1f(u.u_time, t); gl.uniform1f(u.u_waterLeft, smoothLeft); gl.uniform1f(u.u_waterRight, smoothRight);
        gl.uniform1f(u.u_splitX, stateRef.current.splitX); gl.uniform1f(u.u_rain, stateRef.current.rain);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      render();
    });

    return () => { cancelled = true; cancelAnimationFrame(rafId); };
  }, [activeTab, depthAssets]);

  return (
    <div role="dialog" aria-modal="true" aria-label={`Depth-Aware 3D Street Flood for ${zone.zone_id}`} className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-md sm:p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-3xl border border-slate-800/90 bg-[#0A0E15] shadow-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#22C5E5]/15 text-[#22C5E5] ring-1 ring-[#22C5E5]/40"><Eye className="h-4 w-4" /></div>
            <div>
              <h2 className="text-sm font-bold text-white">Depth-Aware 3D Street Flood · <span className="font-mono text-[#22C5E5]">{zone.zone_id}</span></h2>
              <p className="text-[11px] text-slate-400">
                {depthAssets ? `Mapillary (${imageMeta?.capturedDate ?? "historical"}) · ${depthAssets.model_used} · ${imageMeta?.distM ?? 0}m` : "Mapillary Open Street Imagery + Local Depth-Anything-V2 Shader"}
              </p>
            </div>
          </div>

          {status === "ready" && (
            <SegmentedControl
              value={activeTab}
              onChange={setActiveTab}
              size="sm"
              layoutId="streetview-tab-pill"
              ariaLabel="Street flood visualization mode"
              activeClassName="bg-[#22C5E5] text-[#080B10] shadow-sm"
              options={([
                { id: "live_flood", label: "Simulated 3D Flood", icon: Sparkles },
                { id: "split_nbs", label: "Before / After NbS", icon: Columns2 },
                { id: "explore_360", label: "360° Explore", icon: Compass },
              ] as const).map((tab) => {
                const Icon = tab.icon;
                return {
                  value: tab.id,
                  label: (
                    <span className={activeTab === tab.id ? "text-[#080B10] font-semibold inline-flex items-center gap-1.5" : "inline-flex items-center gap-1.5"}>
                      <Icon className="h-3 w-3" />
                      {tab.label}
                    </span>
                  ),
                };
              })}
            />
          )}

          <div className="flex items-center gap-2">
            <a href={googleStreetViewUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1 rounded-xl border border-sky-400/40 bg-sky-500/15 px-3 py-1 text-[11px] font-semibold text-sky-200 transition hover:border-sky-300 hover:bg-sky-500/25 hover:text-white">Google<ExternalLink className="h-3 w-3" /></a>
            <button type="button" onClick={onClose} aria-label="Close street view" className="rounded-xl p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div
          className="relative flex-1 overflow-hidden bg-[#080B10]"
          onPointerMove={(e) => {
            if (activeTab === "split_nbs" && e.buttons === 1) {
              const rect = e.currentTarget.getBoundingClientRect();
              setSplitX(Math.max(0.08, Math.min(0.92, (e.clientX - rect.left) / rect.width)));
            }
          }}
        >
          {activeTab !== "explore_360" ? (
            <canvas ref={glCanvasRef} className={`h-full w-full ${activeTab === "split_nbs" ? "cursor-ew-resize" : ""}`} />
          ) : (
            <div ref={viewerMountRef} className="h-full w-full" />
          )}

          {status === "ready" && activeTab === "live_flood" && !depthLoading && (
            <div className="pointer-events-none absolute left-4 top-4 z-20 rounded-2xl border border-white/15 bg-[#0C121A]/88 px-4 py-3 backdrop-blur-md">
              <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">Conceptual Road Flood Overlay</p>
              <div className="mt-0.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-black text-[#22C5E5]">~{currentDepthCm} cm</span>
                <span className="text-xs font-semibold text-rose-300">{severityLabel}</span>
              </div>
              <p className="mt-1 text-[10px] text-slate-400">Relative monocular shader from zone screening estimate — not metric survey depth</p>
              {imageMeta && imageMeta.distM > 500 && (
                <p className="mt-1.5 rounded-lg border border-amber-400/35 bg-amber-500/12 px-2 py-1 font-mono text-[10px] text-amber-200">
                  Nearest Mapillary photo is {(imageMeta.distM / 1000).toFixed(1)} km away ({imageMeta.capturedDate ?? "historical"}) — illustrative street frame only.
                </p>
              )}
            </div>
          )}

          {status === "ready" && activeTab === "split_nbs" && !depthLoading && (
            <>
              <div className="pointer-events-none absolute left-4 top-4 z-20 rounded-xl border border-rose-400/40 bg-[#0C121A]/90 px-3.5 py-2 backdrop-blur-md">
                <p className="text-[10px] font-bold uppercase tracking-wider text-rose-300">Before (Conceptual)</p>
                <p className="font-mono text-lg font-black text-white">~{floodedDepthCm} cm</p>
              </div>
              <div className="pointer-events-none absolute right-4 top-4 z-20 rounded-xl border border-[#22C5E5]/40 bg-[#0C121A]/90 px-3.5 py-2 text-right backdrop-blur-md">
                <p className="text-[10px] font-bold uppercase tracking-wider text-[#22C5E5]">After NbS (Conceptual)</p>
                <p className="font-mono text-lg font-black text-white">~{nbsDepthCm} cm</p>
              </div>
              <div style={{ left: `${splitX * 100}%` }} className="pointer-events-none absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#22C5E5] bg-[#080B10]/90 px-2.5 py-1 font-mono text-[10px] font-bold text-[#22C5E5] shadow-xl">&harr; DRAG</div>
            </>
          )}

          {status === "ready" && activeTab === "explore_360" && (
            <div className="absolute bottom-4 left-1/2 z-20 flex -translate-x-1/2 items-center gap-3 rounded-full border border-white/15 bg-[#0C121A]/92 px-4 py-2 text-xs text-slate-200 backdrop-blur-md">
              <span>Navigate along the street, then run Depth-Anything-V2 on this angle:</span>
              <button type="button" onClick={() => setActiveTab("live_flood")} className="rounded-full bg-[#22C5E5] px-3 py-1 text-[11px] font-bold text-[#080B10]">Simulate Flood Here</button>
            </div>
          )}

          {!token && (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
              <div className="max-w-md rounded-3xl border border-white/15 bg-[#0C121A] p-6 text-center shadow-2xl">
                <KeyRound className="mx-auto h-10 w-10 text-[#22C5E5]" />
                <h3 className="mt-3 text-base font-bold text-white">Add Free Mapillary Token</h3>
                <p className="mt-2 text-xs text-slate-400">Add <code className="text-[#22C5E5]">NEXT_PUBLIC_MAPILLARY_TOKEN=MLY|...</code> to <code className="text-slate-200">apps/web/.env.local</code> and restart Next.js.</p>
              </div>
            </div>
          )}

          {token && (status === "loading" || depthLoading) && (
            <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2.5 bg-[#080B10]/85 backdrop-blur-sm">
              <Loader2 className="h-7 w-7 animate-spin text-[#22C5E5]" />
              <p className="font-mono text-xs text-slate-200">{status === "loading" ? "Finding nearest street photo…" : "Estimating 3D road depth & ground plane (Depth-Anything-V2)…"}</p>
            </div>
          )}

          {token && status === "empty" && (
            <div className="absolute inset-0 z-20 flex items-center justify-center p-6">
              <div className="max-w-sm rounded-2xl border border-white/15 bg-[#0C121A] p-6 text-center">
                <MapPin className="mx-auto h-7 w-7 text-cyan-400" />
                <h3 className="mt-3 text-sm font-bold text-white">No Mapillary Photo Within 1 km</h3>
                <a href={googleStreetViewUrl} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[#22C5E5] px-4 py-2 text-xs font-bold text-[#080B10]">Open in Google Street View <ExternalLink className="h-3.5 w-3.5" /></a>
              </div>
            </div>
          )}

          {token && (status === "error" || errorMsg) && !depthLoading && (
            <div className="absolute bottom-4 right-4 z-30 max-w-md rounded-xl border border-rose-500/40 bg-rose-950/90 px-4 py-2.5 text-xs text-rose-200">{errorMsg}</div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-white/10 bg-[#0C121A] px-5 py-3">
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => setIsPlaying((v) => !v)} className={`flex items-center gap-1.5 rounded-xl border px-4 py-1.5 text-xs font-bold transition ${isPlaying ? "border-amber-400/55 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30" : "border-sky-400/55 bg-gradient-to-r from-sky-400 to-cyan-300 text-slate-950"}`}>
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? "Pause Flow" : "Play Flow"}
            </button>
            <div className="flex items-center gap-2.5">
              <CloudRain className="h-4 w-4 text-cyan-400" />
              <span className="text-xs text-slate-300">Rain:</span>
              <Slider
                min={10}
                max={150}
                step={5}
                value={rainfallMmHr}
                onValueChange={setRainfallMmHr}
                ariaLabel="Street flood simulation rainfall rate mm per hour"
                className="w-36"
              />
              <span className="w-16 font-mono text-xs font-bold text-[#22C5E5]">{rainfallMmHr} mm/hr</span>
            </div>
          </div>

          {activeTab === "live_flood" && (
            <button type="button" onClick={() => setNbsEnabled((v) => !v)} className={`flex items-center gap-2 rounded-xl border px-4 py-1.5 text-xs font-semibold transition ${nbsEnabled ? "border-emerald-400/60 bg-emerald-500/20 text-emerald-100" : "border-white/15 bg-white/[0.05] text-slate-200 hover:border-emerald-400/45 hover:text-emerald-200"}`}>
              <Trees className="h-3.5 w-3.5" />
              {nbsEnabled ? "Green & Park Relief Active (-48% depth)" : "Test Green & Park Relief"}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
