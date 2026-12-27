"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { BarChart3, Box, CloudRain, Droplets, Gauge, Move3d, Pause, Play, RotateCcw, Sprout, Wrench, X } from "lucide-react";
import { motion } from "motion/react";
import { fetchCatchmentHyetographs, fetchTerrainPatch, simulateZone2D } from "@/lib/api";
import { useCatchment } from "@/lib/catchment-context";
import type { Hydro2DSnapshot, HyetographEvent, TerrainPatchResponse, ZoneProperties } from "@/lib/types";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Slider } from "@/components/ui/Slider";

interface FlowSandbox3DModalProps {
  catchmentSlug?: string;
  zone: ZoneProperties;
  initialRainfallMmHr: number;
  onClose: () => void;
}

type ToolMode = "orbit" | "bioswale" | "pump";
type SurfaceMapMode = "hybrid" | "satellite" | "streets" | "elevation";

function buildEsriSatelliteExportUrl(centerLat: number, centerLng: number): string {
  const halfLat = 480.0 / 111132.0;
  const halfLng = 480.0 / (111320.0 * Math.cos((centerLat * Math.PI) / 180.0));
  const bbox = `${(centerLng - halfLng).toFixed(6)},${(centerLat - halfLat).toFixed(6)},${(centerLng + halfLng).toFixed(6)},${(centerLat + halfLat).toFixed(6)}`;
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?bbox=${bbox}&bboxSR=4326&imageSR=4326&size=1024,1024&format=jpg&f=image`;
}

function SurfaceThumb({ mode }: { mode: SurfaceMapMode }) {
  if (mode === "satellite") {
    return (
      <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] border border-white/15" aria-hidden="true">
        <rect width="24" height="16" fill="#14261c" />
        <rect x="2" y="2" width="9" height="6" fill="#213d2c" />
        <rect x="13" y="8" width="9" height="6" fill="#1d3528" />
        <path d="M0 11 L24 6" stroke="#2d4f3b" strokeWidth="1.2" />
      </svg>
    );
  }
  if (mode === "hybrid") {
    return (
      <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] border border-white/15" aria-hidden="true">
        <rect width="24" height="16" fill="#13251b" />
        <rect x="2" y="2" width="10" height="6" fill="#1f3b2b" />
        <path d="M0 11 L24 5" stroke="#f8fafc" strokeWidth="1.2" />
        <path d="M9 0 L13 16" stroke="#38bdf8" strokeWidth="1.1" />
      </svg>
    );
  }
  if (mode === "streets") {
    return (
      <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] border border-white/15" aria-hidden="true">
        <rect width="24" height="16" fill="#e2e8f0" />
        <rect x="14" y="2" width="8" height="5" fill="#bbf7d0" />
        <path d="M0 10 L24 6" stroke="#f59e0b" strokeWidth="1.6" />
        <path d="M9 0 L12 16" stroke="#94a3b8" strokeWidth="1.1" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 16" className="h-4 w-6 rounded-[3px] border border-white/15" aria-hidden="true">
      <defs>
        <linearGradient id="relief-swatch" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#0284c7" />
          <stop offset="50%" stopColor="#10b981" />
          <stop offset="82%" stopColor="#f59e0b" />
          <stop offset="100%" stopColor="#e11d48" />
        </linearGradient>
      </defs>
      <rect width="24" height="16" fill="url(#relief-swatch)" />
    </svg>
  );
}

async function buildHybridMapTexture(
  centerLat: number,
  centerLng: number,
  mode: "hybrid" | "satellite" | "streets",
): Promise<THREE.Texture> {
  const z = 16;
  const scale = (1 << z) * 256;
  const halfLat = 480.0 / 111132.0;
  const halfLng = 480.0 / (111320.0 * Math.cos((centerLat * Math.PI) / 180.0));
  const toPx = (lat: number, lng: number): [number, number] => {
    const r = (lat * Math.PI) / 180.0;
    return [
      ((lng + 180.0) / 360.0) * scale,
      ((1.0 - Math.log(Math.tan(r) + 1.0 / Math.cos(r)) / Math.PI) / 2.0) * scale,
    ];
  };
  const [px0, py0] = toPx(centerLat + halfLat, centerLng - halfLng);
  const [px1, py1] = toPx(centerLat - halfLat, centerLng + halfLng);
  const tx0 = Math.floor(px0 / 256), tx1 = Math.floor(px1 / 256);
  const ty0 = Math.floor(py0 / 256), ty1 = Math.floor(py1 / 256);

  const canvas = document.createElement("canvas");
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");
  const spanX = Math.max(1, px1 - px0);
  const spanY = Math.max(1, py1 - py0);
  const hosts = ["a", "b", "c"];

  const loadImg = (url: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Tile failed: ${url}`));
      img.src = url;
    });

  const drawLayer = async (urlFor: (tx: number, ty: number, host: string) => string): Promise<number> => {
    const tiles: { img: HTMLImageElement; tx: number; ty: number }[] = [];
    const jobs: Promise<void>[] = [];
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const host = hosts[(tx + ty) % hosts.length];
        jobs.push(
          loadImg(urlFor(tx, ty, host))
            .then((img) => { tiles.push({ img, tx, ty }); })
            .catch(() => {}),
        );
      }
    }
    await Promise.all(jobs);
    for (const { img, tx, ty } of tiles) {
      const dx = ((tx * 256 - px0) / spanX) * canvas.width;
      const dy = ((ty * 256 - py0) / spanY) * canvas.height;
      const dw = (256 / spanX) * canvas.width;
      const dh = (256 / spanY) * canvas.height;
      ctx.drawImage(img, dx, dy, dw, dh);
    }
    return tiles.length;
  };

  let baseLoaded = 0;
  if (mode === "streets") {
    baseLoaded = await drawLayer(
      (tx, ty) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${ty}/${tx}`,
    );
  } else {
    baseLoaded = await drawLayer(
      (tx, ty) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${ty}/${tx}`,
    );
    if (baseLoaded === 0) {
      const fallbackImg = await loadImg(buildEsriSatelliteExportUrl(centerLat, centerLng));
      ctx.drawImage(fallbackImg, 0, 0, canvas.width, canvas.height);
      baseLoaded = 1;
    }
    if (mode === "hybrid") {
      await drawLayer(
        (tx, ty) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/${z}/${ty}/${tx}`,
      );
      await drawLayer(
        (tx, ty) => `https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${ty}/${tx}`,
      );
    }
  }

  if (baseLoaded === 0) throw new Error("No map tiles loaded");

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  return tex;
}

export default function FlowSandbox3DModal({ catchmentSlug, zone, initialRainfallMmHr, onClose }: FlowSandbox3DModalProps) {
  const { slug: ctxSlug, activeCatchment } = useCatchment();
  const activeSlug = catchmentSlug || ctxSlug;
  const sbCfg = activeCatchment?.sandbox;
  const hyCfg = activeCatchment?.hydrology;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const terrainMatRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const syncColorsRef = useRef<(() => void) | null>(null);
  const activeTexRef = useRef<THREE.Texture | null>(null);

  const [patch, setPatch] = useState<TerrainPatchResponse | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [rainfallMmHr, setRainfallMmHr] = useState(initialRainfallMmHr);
  const [drainClogPct, setDrainClogPct] = useState(20);
  const [toolMode, setToolMode] = useState<ToolMode>("orbit");
  const [surfaceMode, setSurfaceMode] = useState<SurfaceMapMode>("hybrid");
  const [texStatus, setTexStatus] = useState<"loading" | "ready" | "fallback">("loading");
  const [resetNonce, setResetNonce] = useState(0);
  const [stats, setStats] = useState({
    simMinutes: 0, liveMaxCm: 0, peakMaxCm: 0, floodedAreaPct: 0,
    rainInKl: 0, pondedKl: 0, drainedKl: 0, outflowKl: 0, bioswaleCount: 0, pumpCount: 0,
  });

  const liveRef = useRef({
    isPlaying,
    rainfallMmHr,
    drainClogPct,
    toolMode,
    surfaceMode,
    hyetographSteps: null as number[] | null,
  });
  liveRef.current = {
    isPlaying,
    rainfallMmHr,
    drainClogPct,
    toolMode,
    surfaceMode,
    hyetographSteps: liveRef.current.hyetographSteps,
  };

  // Per-cell physics grids from terrain patch
  const ksatGridRef = useRef<Float32Array | null>(null);
  const manningGridRef = useRef<Float32Array | null>(null);

  // Bioswale/pump cell sets exposed for backend solver
  const bioswaleSetRef = useRef<Set<number>>(new Set());
  const pumpSetRef = useRef<Set<number>>(new Set());

  // Backend solver (simulate-2d) state
  const [hyetographs, setHyetographs] = useState<HyetographEvent[]>([]);
  const [selectedHyetographLabel, setSelectedHyetographLabel] = useState<string>("uniform");
  const [backendSnapshots, setBackendSnapshots] = useState<Hydro2DSnapshot[]>([]);
  const [backendSolverLoading, setBackendSolverLoading] = useState(false);
  const [backendSolverError, setBackendSolverError] = useState<string | null>(null);
  const [snapshotIdx, setSnapshotIdx] = useState(0);
  const [editNonce, setEditNonce] = useState(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setWebglUnavailable(false);
    fetchTerrainPatch(activeSlug, zone.zone_id, controller.signal)
      .then((d) => {
        setPatch(d);
        setError(null);
        // Populate per-cell physics grids if the backend provides them
        const totalCells = d.grid_size * d.grid_size;
        if (d.ksat_mm_hr && d.ksat_mm_hr.length === totalCells) {
          ksatGridRef.current = new Float32Array(d.ksat_mm_hr);
        } else {
          ksatGridRef.current = null;
        }
        if (d.manning_n && d.manning_n.length === totalCells) {
          manningGridRef.current = new Float32Array(d.manning_n);
        } else {
          manningGridRef.current = null;
        }
      })
      .catch((err: Error) => { if (err.name !== "AbortError") setError(err.message); });
    return () => controller.abort();
  }, [activeSlug, zone.zone_id]);

  useEffect(() => {
    const controller = new AbortController();
    fetchCatchmentHyetographs(activeSlug, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setHyetographs(res.events ?? []);
      })
      .catch(() => {
        if (!controller.signal.aborted) setHyetographs([]);
      });
    return () => controller.abort();
  }, [activeSlug]);

  const activeHyetograph = hyetographs.find((h) => h.label === selectedHyetographLabel) ?? null;
  liveRef.current.hyetographSteps = activeHyetograph ? activeHyetograph.steps_mm_hr : null;

  useEffect(() => {
    const canvas = fallbackCanvasRef.current;
    if (!webglUnavailable || !patch || !canvas) return;
    const N = patch.grid_size;
    const ctx = canvas.getContext("2d");
    if (!ctx || patch.elevations.length !== N * N || patch.impervious_mask.length !== N * N) return;

    canvas.width = N;
    canvas.height = N;
    const image = ctx.createImageData(N, N);
    const minElevation = Math.min(...patch.elevations);
    const relief = Math.max(0.5, Math.max(...patch.elevations) - minElevation);
    const drains = new Uint8Array(N * N);
    const underpasses = new Uint8Array(N * N);
    for (const cell of patch.drain_cells) if (cell >= 0 && cell < drains.length) drains[cell] = 1;
    for (const cell of patch.underpass_cells) if (cell >= 0 && cell < underpasses.length) underpasses[cell] = 1;

    for (let i = 0; i < N * N; i++) {
      const elevation = Math.min(1, Math.max(0, (patch.elevations[i] - minElevation) / relief));
      let color: [number, number, number];
      if (underpasses[i]) color = [226, 82, 105];
      else if (drains[i]) color = [34, 211, 238];
      else if (patch.impervious_mask[i] < 0.28) color = [34 + elevation * 22, 105 + elevation * 45, 70 + elevation * 18];
      else color = [42 + elevation * 40, 51 + elevation * 42, 67 + elevation * 48];
      const pixel = i * 4;
      image.data[pixel] = color[0];
      image.data[pixel + 1] = color[1];
      image.data[pixel + 2] = color[2];
      image.data[pixel + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
  }, [patch, webglUnavailable]);

  useEffect(() => {
    if (!patch || !mountRef.current) return;
    const container = mountRef.current;
    const N = patch.grid_size;
    const totalCells = N * N;
    const dx = Math.max(5.0, patch.cell_size_m);
    const cellAreaM2 = dx * dx;
    const WORLD_SIZE = 44;

    const bedZ = new Float32Array(totalCells);
    const imp = new Float32Array(totalCells);
    const water = new Float32Array(totalCells);
    const qL = new Float32Array(totalCells);
    const qR = new Float32Array(totalCells);
    const qT = new Float32Array(totalCells);
    const qB = new Float32Array(totalCells);
    const isDrain = new Uint8Array(totalCells);
    const isUnderpass = new Uint8Array(totalCells);
    const isBioswale = new Uint8Array(totalCells);
    const isPump = new Uint8Array(totalCells);

    let minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < totalCells; i++) {
      const e = patch.elevations[i];
      if (e < minZ) minZ = e;
      if (e > maxZ) maxZ = e;
    }
    const reliefSpan = Math.max(0.5, maxZ - minZ);
    const visualVertScale = Math.min(1.1, Math.max(0.08, 3.2 / reliefSpan));

    for (let i = 0; i < totalCells; i++) {
      bedZ[i] = patch.elevations[i] - minZ;
      imp[i] = patch.impervious_mask[i];
    }
    for (const idx of patch.drain_cells) if (idx >= 0 && idx < totalCells) isDrain[idx] = 1;
    for (const idx of patch.underpass_cells) if (idx >= 0 && idx < totalCells) isUnderpass[idx] = 1;

    let rainInM3 = 0, drainedM3 = 0, outflowM3 = 0, simElapsedSec = 0;
    let bioswaleCount = 0, pumpCount = 0, peakMaxDepthM = 0;
    const pumpPlacementIds = new Set<number>();
    let surfaceNeedsRefresh = true;
    let statsNeedRefresh = true;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#06090F");
    scene.fog = new THREE.FogExp2("#06090F", 0.0075);

    const width = container.clientWidth || 900;
    const height = container.clientHeight || 560;
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.2, 260);
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
      setWebglUnavailable(false);
    } catch {
      setWebglUnavailable(true);
      return;
    }
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    let theta = 0.65, phi = 0.88, radius = 54;
    const target = new THREE.Vector3(0, 1.4, 0);
    const updateCamera = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta),
      );
      camera.lookAt(target);
    };
    updateCamera();

    scene.add(new THREE.AmbientLight(0xffffff, 1.15));
    const dirLight = new THREE.DirectionalLight(0xf8fafc, 1.25);
    dirLight.position.set(28, 44, 24);
    const rimLight = new THREE.DirectionalLight(0x22d3ee, 0.45);
    rimLight.position.set(-30, 18, -26);
    const gridHelper = new THREE.GridHelper(WORLD_SIZE + 8, 24, 0x1e293b, 0x0f172a);
    gridHelper.position.y = -0.35;
    scene.add(dirLight, rimLight, gridHelper);

    const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, N - 1, N - 1);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const tColors = new Float32Array(totalCells * 3);

    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.90, metalness: 0.04 });
    terrainMatRef.current = terrainMat;

    const syncTerrainMesh = () => {
      const hasMap = Boolean(terrainMat.map) && liveRef.current.surfaceMode !== "elevation";
      for (let i = 0; i < totalCells; i++) {
        tPos.setY(i, bedZ[i] * visualVertScale);
        if (hasMap) {
          const [r, g, b] = isDrain[i]
            ? [0.68, 0.97, 1.0]
            : isBioswale[i]
            ? [0.60, 1.0, 0.74]
            : isUnderpass[i]
            ? [1.0, 0.72, 0.76]
            : [0.97, 0.98, 1.0];
          tColors[i * 3] = r; tColors[i * 3 + 1] = g; tColors[i * 3 + 2] = b;
        } else {
          const norm = Math.min(1, Math.max(0, bedZ[i] / reliefSpan));
          const contour = Math.abs((bedZ[i] * 2.0) % 1.0) < 0.06 ? 0.05 : 0.0;
          const [r, g, b] = isDrain[i]
            ? [0.10, 0.78, 0.92]
            : isBioswale[i]
            ? [0.20, 0.84, 0.48]
            : isUnderpass[i]
            ? [0.76, 0.24, 0.36]
            : imp[i] < 0.28
            ? [0.10 + norm * 0.08, 0.32 + norm * 0.14, 0.18 + norm * 0.08]
            : [0.12 + norm * 0.14 + contour, 0.15 + norm * 0.14 + contour, 0.20 + norm * 0.14 + contour];
          tColors[i * 3] = r; tColors[i * 3 + 1] = g; tColors[i * 3 + 2] = b;
        }
      }
      tPos.needsUpdate = true;
      terrainGeo.setAttribute("color", new THREE.BufferAttribute(tColors, 3));
      terrainGeo.computeVertexNormals();
    };
    syncColorsRef.current = syncTerrainMesh;
    syncTerrainMesh();

    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    const waterGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, N - 1, N - 1);
    waterGeo.rotateX(-Math.PI / 2);
    const wPos = waterGeo.attributes.position as THREE.BufferAttribute;
    const wColors = new Float32Array(totalCells * 3);
    waterGeo.setAttribute("color", new THREE.BufferAttribute(wColors, 3));
    const waterMat = new THREE.MeshPhongMaterial({
      vertexColors: true, transparent: true, opacity: 0.78, shininess: 115, specular: new THREE.Color(0x67e8f9), side: THREE.DoubleSide,
    });
    const pumpGeo = new THREE.CylinderGeometry(0.35, 0.35, 2.0, 12);
    const pumpMat = new THREE.MeshBasicMaterial({ color: 0x22d3ee });
    const pumpMesh = new THREE.InstancedMesh(pumpGeo, pumpMat, totalCells);
    pumpMesh.count = 0;
    pumpMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const pumpTransform = new THREE.Object3D();
    scene.add(terrainMesh, new THREE.Mesh(waterGeo, waterMat), pumpMesh);

    const rainCount = 320;
    const rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPositions[i * 3] = (Math.random() - 0.5) * WORLD_SIZE;
      rainPositions[i * 3 + 1] = 3 + Math.random() * 18;
      rainPositions[i * 3 + 2] = (Math.random() - 0.5) * WORLD_SIZE;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({ color: 0x67e8f9, size: 0.18, transparent: true, opacity: 0.45 });
    const rainPoints = new THREE.Points(rainGeo, rainMat);
    scene.add(rainPoints);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let dragging = false, lastX = 0, lastY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      const mode = liveRef.current.toolMode;
      if (mode === "orbit") { dragging = true; lastX = e.clientX; lastY = e.clientY; return; }
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObject(terrainMesh);
      if (hits.length === 0) return;
      const pt = hits[0].point;
      const c = Math.round((pt.x / WORLD_SIZE + 0.5) * (N - 1));
      const r = Math.round((pt.z / WORLD_SIZE + 0.5) * (N - 1));
      if (mode === "bioswale") {
        bioswaleCount += 1;
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 1 && rr < N - 1 && cc >= 1 && cc < N - 1 && dr * dr + dc * dc <= 5) {
            const idx = rr * N + cc;
            isBioswale[idx] = 1;
            bioswaleSetRef.current.add(idx);
            bedZ[idx] = Math.max(0, bedZ[idx] - 0.45);
            imp[idx] = 0.05;
          }
        }
        setEditNonce((n) => n + 1);
        syncTerrainMesh();
        surfaceNeedsRefresh = true;
        statsNeedRefresh = true;
      } else {
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < N && cc >= 0 && cc < N) {
            isPump[rr * N + cc] = 1;
            pumpSetRef.current.add(rr * N + cc);
          }
        }
        setEditNonce((n) => n + 1);
        const placementId = r * N + c;
        if (!pumpPlacementIds.has(placementId) && pumpCount < totalCells) {
          pumpPlacementIds.add(placementId);
          pumpTransform.position.set(pt.x, pt.y + 1.0, pt.z);
          pumpTransform.updateMatrix();
          pumpMesh.setMatrixAt(pumpCount, pumpTransform.matrix);
          pumpCount += 1;
          pumpMesh.count = pumpCount;
          pumpMesh.instanceMatrix.needsUpdate = true;
          statsNeedRefresh = true;
        }
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      theta -= (e.clientX - lastX) * 0.007;
      phi = Math.max(0.22, Math.min(1.42, phi - (e.clientY - lastY) * 0.007));
      lastX = e.clientX; lastY = e.clientY;
      updateCamera();
    };
    const handlePointerUp = () => { dragging = false; };
    const handleWheel = (e: WheelEvent) => { e.preventDefault(); radius = Math.max(20, Math.min(95, radius + e.deltaY * 0.04)); updateCamera(); };
    const handleResize = () => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        camera.aspect = container.clientWidth / container.clientHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(container.clientWidth, container.clientHeight);
      }
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    dom.addEventListener("wheel", handleWheel, { passive: false });
    window.addEventListener("resize", handleResize);

    // Mass-Conserving Diffusive Manning Overland Flow Solver (SI units)
    let frameId = 0, frameCounter = 0;
    const DT_SEC = 4.0;
    const STORM_DURATION_SEC = sbCfg?.storm_duration_sec ?? 3600.0;
    const K_SAT_PERVIOUS_M_S = (sbCfg?.k_sat_pervious_mm_hr ?? 12.0) / 3_600_000.0;
    const K_BIOSWALE_M_S = (sbCfg?.k_bioswale_mm_hr ?? 150.0) / 3_600_000.0;
    const PUMP_M3_S_PER_CELL = ((sbCfg?.pump_rate_lps ?? 450.0) / 1000.0) / (sbCfg?.pump_footprint_cells ?? 9.0);
    let liveMaxM = 0, floodedCells = 0, pondedM3 = 0;

    // Capture refs for per-cell physics grids at solver initialisation
    const ksatGrid = ksatGridRef.current;
    const manningGrid = manningGridRef.current;

    const calcFluxDepth = (etaA: number, etaB: number, zA: number, zB: number, nManning: number): number => {
      const dh = etaA - etaB;
      if (dh <= 1e-5) return 0;
      const hFlow = Math.max(etaA, etaB) - Math.max(zA, zB);
      if (hFlow <= 1e-4) return 0;
      const vManning = (1.0 / nManning) * Math.pow(hFlow, 2.0 / 3.0) * Math.sqrt(dh / dx);
      const vCap = Math.min(Math.sqrt(9.81 * hFlow), (0.22 * dx) / DT_SEC);
      return (Math.min(vManning, vCap) * hFlow * DT_SEC) / dx;
    };

    const stepFluid = () => {
      const isRaining = simElapsedSec < STORM_DURATION_SEC;
      if (isRaining) simElapsedSec = Math.min(STORM_DURATION_SEC, simElapsedSec + DT_SEC);
      const hyeto = liveRef.current.hyetographSteps;
      const liveRainMmHr =
        hyeto && hyeto.length > 0
          ? hyeto[Math.min(hyeto.length - 1, Math.floor((simElapsedSec / STORM_DURATION_SEC) * hyeto.length))]
          : liveRef.current.rainfallMmHr;
      const rainStepM = isRaining ? (liveRainMmHr / 3_600_000.0) * DT_SEC : 0.0;
      const drainEff = 1.0 - liveRef.current.drainClogPct / 100.0;

      for (let i = 0; i < totalCells; i++) {
        if (rainStepM > 0) {
          water[i] += rainStepM;
          rainInM3 += rainStepM * cellAreaM2;
        }
        if (water[i] <= 0) continue;
        // Per-cell ksat from patch if available, otherwise use global uniform constant
        const ksatMS = ksatGrid ? ksatGrid[i] / 3_600_000.0 : K_SAT_PERVIOUS_M_S;
        let sinkM = (1.0 - imp[i]) * ksatMS * DT_SEC;
        if (isBioswale[i]) sinkM += K_BIOSWALE_M_S * DT_SEC;
        if (isDrain[i] && drainEff > 0) sinkM += (0.045 * drainEff * Math.sqrt(water[i]) * DT_SEC) / dx;
        if (isPump[i]) sinkM += (PUMP_M3_S_PER_CELL / cellAreaM2) * DT_SEC;
        const removed = Math.min(water[i], sinkM);
        water[i] -= removed;
        drainedM3 += removed * cellAreaM2;
      }

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const i = r * N + c;
          const w = water[i];
          if (w <= 1e-5) { qL[i] = qR[i] = qT[i] = qB[i] = 0; continue; }
          const eta = bedZ[i] + w;
          // Per-cell Manning roughness from patch if available, otherwise derived from impervious fraction
          const nRough = manningGrid ? manningGrid[i] : (0.055 - 0.037 * imp[i]);
          const fl = c > 0 ? calcFluxDepth(eta, bedZ[i - 1] + water[i - 1], bedZ[i], bedZ[i - 1], nRough) : 0;
          const fr = c < N - 1 ? calcFluxDepth(eta, bedZ[i + 1] + water[i + 1], bedZ[i], bedZ[i + 1], nRough) : 0;
          const ft = r > 0 ? calcFluxDepth(eta, bedZ[i - N] + water[i - N], bedZ[i], bedZ[i - N], nRough) : 0;
          const fb = r < N - 1 ? calcFluxDepth(eta, bedZ[i + N] + water[i + N], bedZ[i], bedZ[i + N], nRough) : 0;
          const outSum = fl + fr + ft + fb;
          if (outSum > w && outSum > 1e-12) {
            const k = w / outSum;
            qL[i] = fl * k; qR[i] = fr * k; qT[i] = ft * k; qB[i] = fb * k;
          } else {
            qL[i] = fl; qR[i] = fr; qT[i] = ft; qB[i] = fb;
          }
        }
      }

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const i = r * N + c;
          const inflow = (c > 0 ? qR[i - 1] : 0) + (c < N - 1 ? qL[i + 1] : 0) + (r > 0 ? qB[i - N] : 0) + (r < N - 1 ? qT[i + N] : 0);
          water[i] = Math.max(0, water[i] + inflow - (qL[i] + qR[i] + qT[i] + qB[i]));
          if ((r === 0 || r === N - 1 || c === 0 || c === N - 1) && water[i] > 0.004) {
            const nRough = manningGrid ? manningGrid[i] : (0.055 - 0.037 * imp[i]);
            const vEdge = Math.min((1.0 / nRough) * Math.pow(water[i], 2.0 / 3.0) * Math.sqrt(0.005), (0.2 * dx) / DT_SEC);
            const lost = Math.min(water[i], (vEdge * water[i] * DT_SEC) / dx);
            water[i] -= lost;
            outflowM3 += lost * cellAreaM2;
          }
        }
      }
    };

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      const stillRaining = simElapsedSec < STORM_DURATION_SEC;
      rainPoints.visible = stillRaining;

      if (liveRef.current.isPlaying) {
        const wasUnderStormEnd = simElapsedSec < STORM_DURATION_SEC;
        stepFluid();
        surfaceNeedsRefresh = true;
        statsNeedRefresh = true;
        // Auto-pause once on crossing T+60 so volumes freeze, while Resume runs drain-down.
        if (wasUnderStormEnd && simElapsedSec >= STORM_DURATION_SEC) setIsPlaying(false);
        if (stillRaining) {
          const rp = rainGeo.attributes.position as THREE.BufferAttribute;
          const speed = 0.22 + (liveRef.current.rainfallMmHr / 150) * 0.5;
          for (let i = 0; i < rainCount; i++) {
            const y = rp.getY(i) - speed;
            rp.setY(i, y < 0.5 ? 16 + Math.random() * 5 : y);
          }
          rp.needsUpdate = true;
        }
      }

      if (surfaceNeedsRefresh) {
        liveMaxM = 0;
        floodedCells = 0;
        pondedM3 = 0;
        for (let i = 0; i < totalCells; i++) {
          const d = water[i];
          if (d > liveMaxM) liveMaxM = d;
          if (d >= 0.05) floodedCells += 1;
          pondedM3 += d * cellAreaM2;

          if (d < 0.015) {
            wPos.setY(i, bedZ[i] * visualVertScale - 0.14);
            wColors[i * 3] = 0.03; wColors[i * 3 + 1] = 0.16; wColors[i * 3 + 2] = 0.26;
          } else {
            wPos.setY(i, (bedZ[i] + Math.min(d * 1.4, 2.5)) * visualVertScale + 0.03);
            const t = Math.min(1, d / 0.50);
            if (t < 0.5) {
              const u = t / 0.5;
              wColors[i * 3] = 0.08 * (1 - u) + 0.12 * u; wColors[i * 3 + 1] = 0.72 * (1 - u) + 0.42 * u; wColors[i * 3 + 2] = 0.85;
            } else {
              const u = (t - 0.5) / 0.5;
              wColors[i * 3] = 0.12 * (1 - u) + 0.90 * u; wColors[i * 3 + 1] = 0.42 * (1 - u) + 0.22 * u; wColors[i * 3 + 2] = 0.85 * (1 - u) + 0.36 * u;
            }
          }
        }
        if (liveMaxM > peakMaxDepthM) peakMaxDepthM = liveMaxM;
        wPos.needsUpdate = true;
        (waterGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
        waterGeo.computeVertexNormals();
        surfaceNeedsRefresh = false;
      }

      if (++frameCounter % 10 === 0 && statsNeedRefresh) {
        setStats({
          simMinutes: Math.round(simElapsedSec / 60),
          liveMaxCm: Math.round(liveMaxM * 100),
          peakMaxCm: Math.round(peakMaxDepthM * 100),
          floodedAreaPct: Math.round((100 * floodedCells) / totalCells),
          rainInKl: Math.round(rainInM3),
          pondedKl: Math.round(pondedM3),
          drainedKl: Math.round(drainedM3),
          outflowKl: Math.round(outflowM3),
          bioswaleCount,
          pumpCount,
        });
        statsNeedRefresh = false;
      }
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(frameId);
      dom.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      dom.removeEventListener("wheel", handleWheel);
      window.removeEventListener("resize", handleResize);
      if (activeTexRef.current) { activeTexRef.current.dispose(); activeTexRef.current = null; }
      terrainMatRef.current = null;
      syncColorsRef.current = null;
      for (const g of [terrainGeo, waterGeo, rainGeo]) g.dispose();
      for (const m of [terrainMat, waterMat, rainMat, pumpMat]) m.dispose();
      pumpGeo.dispose();
      pumpMesh.dispose();
      renderer.dispose();
    };
  }, [patch, resetNonce, sbCfg]);

  // Drape Hybrid (Esri Satellite + CARTO Labels), Satellite, or Streets XYZ tiles with Esri export fallback
  useEffect(() => {
    const mat = terrainMatRef.current;
    if (!patch || !mat) return;

    if (surfaceMode === "elevation") {
      if (activeTexRef.current) { activeTexRef.current.dispose(); activeTexRef.current = null; }
      mat.map = null;
      mat.needsUpdate = true;
      setTexStatus("ready");
      syncColorsRef.current?.();
      return;
    }

    let cancelled = false;
    setTexStatus("loading");
    buildHybridMapTexture(patch.center_lat, patch.center_lng, surfaceMode)
      .then((tex) => {
        if (cancelled) { tex.dispose(); return; }
        if (activeTexRef.current) activeTexRef.current.dispose();
        activeTexRef.current = tex;
        mat.map = tex;
        mat.needsUpdate = true;
        setTexStatus("ready");
        syncColorsRef.current?.();
      })
      .catch(() => {
        if (cancelled) return;
        mat.map = null;
        mat.needsUpdate = true;
        setTexStatus("fallback");
        syncColorsRef.current?.();
      });
    return () => { cancelled = true; };
  }, [patch, surfaceMode, resetNonce]);

  // Debounce re-run of backend solver when drain blockage changes (only if solver was already run)
  useEffect(() => {
    if (backendSnapshots.length === 0) return;
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      if (!patch) return;
      setBackendSolverLoading(true);
      simulateZone2D(activeSlug, zone.zone_id, {
        rainfall_mm_hr: rainfallMmHr,
        hyetograph_mm_hr: activeHyetograph ? activeHyetograph.steps_mm_hr : null,
        duration_sec: patch.storm_duration_sec ?? sbCfg?.storm_duration_sec ?? 3600, grid_size: patch.grid_size,
        boundary_mode: "open", drain_clog_pct: drainClogPct, antecedent_moisture: 0,
        bioswale_cells: Array.from(bioswaleSetRef.current),
        pump_cells: Array.from(pumpSetRef.current), snapshot_interval_sec: 900,
      })
        .then((res) => { setBackendSnapshots(res.snapshots ?? []); setSnapshotIdx(0); })
        .catch((err: Error) => setBackendSolverError(err.message))
        .finally(() => setBackendSolverLoading(false));
    }, 500);
    return () => { if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current); };
  }, [drainClogPct, rainfallMmHr, editNonce, selectedHyetographLabel]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`3D Runoff and Ponding Simulator for ${zone.zone_id}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-md sm:p-4"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="relative flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/[0.1] bg-[#06090F]/96 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_32px_80px_rgba(0,0,0,0.85)] backdrop-blur-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#22D3EE]/15 text-[#22D3EE] ring-1 ring-[#22D3EE]/40">
              <Box className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white">
                  3D Runoff &amp; Ponding Sim · <span className="font-mono text-[#22D3EE]">{zone.zone_id}</span>
                </h2>
                <span className="rounded-full bg-emerald-400/15 px-2 py-0.5 font-mono text-[10px] text-emerald-300">
                  {patch
                    ? `${patch.grid_size}×${patch.grid_size} (${Math.round(patch.grid_size * patch.cell_size_m)}×${Math.round(patch.grid_size * patch.cell_size_m)} m · ${patch.cell_size_m} m/cell) · Screening Solver`
                    : "Loading patch…"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {patch
                  ? `${patch.dem_source} · Relief ${(patch.max_elev_m - patch.min_elev_m).toFixed(1)}m · ${patch.cell_size_m} m cell peak vs ${zone.est_ponding_cm} cm zone-mean screening`
                  : "Preparing real terrain & satellite map"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SegmentedControl
              value={surfaceMode}
              onChange={setSurfaceMode}
              size="sm"
              layoutId="sandbox-surface-pill"
              ariaLabel="3D terrain surface imagery mode"
              options={(
                [
                  ["hybrid", "Hybrid"],
                  ["satellite", "Satellite"],
                  ["streets", "Streets"],
                  ["elevation", "Relief"],
                ] as const
              ).map(([m, label]) => ({
                value: m,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    <SurfaceThumb mode={m} />
                    <span>{label}</span>
                  </span>
                ),
              }))}
            />
            <button type="button" onClick={onClose} aria-label="Close 3D simulator" className="rounded-xl p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
          </div>
        </div>

        <div className="relative flex flex-1 overflow-hidden">
          <div className="relative flex-1 bg-[#06090F]">
            <div ref={mountRef} className={`h-full w-full cursor-grab active:cursor-grabbing ${webglUnavailable ? "hidden" : ""}`} />
            {webglUnavailable && patch && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#06090F] p-5">
                {/* Canvas presents the same terrain/evidence grid in 2D when a WebGL context cannot be created. */}
                <canvas
                  ref={fallbackCanvasRef}
                  role="img"
                  aria-label="2D terrain fallback. Green indicates pervious land, gray indicates impervious land, cyan indicates mapped drains, and rose indicates underpasses."
                  className="max-h-full max-w-full border border-white/10 [image-rendering:pixelated]"
                  style={{ aspectRatio: "1 / 1", width: "min(72vh, 100%)" }}
                />
                <div className="max-w-lg rounded-lg border border-amber-400/30 bg-amber-950/60 px-4 py-2 text-center text-[11px] text-amber-100">
                  WebGL is unavailable. Showing a 2D terrain and drainage view; flow simulation and intervention controls are disabled.
                </div>
                <div className="flex flex-wrap justify-center gap-3 font-mono text-[10px] text-slate-300">
                  <span><i className="mr-1 inline-block h-2 w-2 bg-emerald-500" />Pervious</span>
                  <span><i className="mr-1 inline-block h-2 w-2 bg-slate-500" />Impervious</span>
                  <span><i className="mr-1 inline-block h-2 w-2 bg-cyan-400" />Mapped drain</span>
                  <span><i className="mr-1 inline-block h-2 w-2 bg-rose-500" />Underpass</span>
                </div>
              </div>
            )}
            {error && <div className="absolute inset-0 flex items-center justify-center p-6"><p className="rounded-xl border border-rose-500/40 bg-rose-950/90 px-4 py-3 text-xs text-rose-200">{error}</p></div>}

            {!webglUnavailable && <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap gap-2 font-mono">
              {[
                ["Storm Time", `T+${stats.simMinutes} / 60m`, "text-[#22D3EE]"],
                ["Live Max Cell Depth", `${stats.liveMaxCm} cm`, "text-rose-400"],
                ["Ponded (>=5cm)", `${stats.floodedAreaPct}%`, "text-amber-300"],
                ["Rain In", `${stats.rainInKl.toLocaleString()} KL`, "text-slate-200"],
                ["Surface Ponded", `${stats.pondedKl.toLocaleString()} KL`, "text-white"],
                ["Drained + Soil", `${stats.drainedKl.toLocaleString()} KL`, "text-emerald-400"],
              ].map(([lbl, val, cls]) => (
                <div key={lbl} className="rounded-xl border border-white/10 bg-[#0B111B]/90 px-3 py-2 backdrop-blur-md">
                  <p className="font-sans text-[10px] text-slate-400">{lbl}</p>
                  <p className={`text-sm font-bold ${cls}`}>{val}</p>
                </div>
              ))}
            </div>}

            {!webglUnavailable && <div className="pointer-events-none absolute bottom-4 left-4 rounded-xl border border-white/10 bg-[#0B111B]/85 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
              {toolMode === "orbit"
                ? `Peak: ${stats.peakMaxCm} cm · Outflow: ${stats.outflowKl.toLocaleString()} KL${texStatus === "loading" ? " · Loading…" : ""}`
                : toolMode === "bioswale"
                ? "Click terrain to carve bioswale"
                : "Click terrain to place 450 L/s pump"}
            </div>}
          </div>

          <div className="flex w-[286px] shrink-0 flex-col justify-between border-l border-white/10 bg-[#0B111B] p-4">
            <div className="space-y-4">
              <div className="flex gap-2">
                <button type="button"
                  disabled={webglUnavailable}
                  onClick={() => setIsPlaying((v) => !v)}
                  className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-40 ${
                    isPlaying
                      ? "border-amber-400/55 bg-amber-500/20 text-amber-100 hover:bg-amber-500/30"
                      : "border-emerald-400/55 bg-emerald-500/22 text-emerald-100 hover:bg-emerald-500/32"
                  }`}
                >
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isPlaying ? "Pause" : "Resume"}
                </button>
                <button type="button" disabled={webglUnavailable} onClick={() => setResetNonce((n) => n + 1)} title="Reset simulation" className="rounded-xl border border-rose-400/35 bg-rose-500/12 px-3 py-2 text-rose-200 transition hover:border-rose-400/60 hover:bg-rose-500/22 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" /></button>
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Interactive Tool</p>
                <div className="grid grid-cols-1 gap-1.5">
                  {([
                    { id: "orbit", label: "Orbit Camera", icon: Move3d, activeCls: "border-sky-400/60 bg-sky-500/22 text-sky-100 shadow-[0_0_12px_rgba(56,189,248,0.2)]" },
                    { id: "bioswale", label: `Carve Bioswale (${stats.bioswaleCount})`, icon: Sprout, activeCls: "border-emerald-400/60 bg-emerald-500/22 text-emerald-100 shadow-[0_0_12px_rgba(16,185,129,0.2)]" },
                    { id: "pump", label: `Install 450 L/s Pump (${stats.pumpCount})`, icon: Wrench, activeCls: "border-indigo-400/60 bg-indigo-500/22 text-indigo-100 shadow-[0_0_12px_rgba(129,140,248,0.2)]" },
                  ] as const).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button type="button" key={t.id} disabled={webglUnavailable} onClick={() => setToolMode(t.id)} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-40 ${toolMode === t.id ? t.activeCls : "border-white/10 bg-white/[0.04] text-slate-200 hover:border-white/25 hover:bg-white/[0.08]"}`}>
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300"><CloudRain className="h-3.5 w-3.5 text-[#22D3EE]" />Rainfall Rate</span>
                  <span className="font-mono font-bold text-[#22D3EE]">{rainfallMmHr} mm/hr</span>
                </div>
                <Slider
                  disabled={webglUnavailable || Boolean(activeHyetograph)}
                  min={hyCfg?.rainfall_min_mm_hr ?? 10}
                  max={hyCfg?.rainfall_max_mm_hr ?? 150}
                  step={hyCfg?.rainfall_step_mm_hr ?? 5}
                  value={rainfallMmHr}
                  onValueChange={setRainfallMmHr}
                  ariaLabel="3D simulation rainfall rate mm per hour"
                />
                {hyetographs.length > 0 && (
                  <div className="mt-2">
                    <p className="mb-1 text-[9px] font-bold uppercase tracking-wider text-slate-400">
                      NASA GPM IMERG Profile
                    </p>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setSelectedHyetographLabel("uniform")}
                        className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition ${
                          selectedHyetographLabel === "uniform"
                            ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                            : "border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25"
                        }`}
                      >
                        Uniform
                      </button>
                      {hyetographs.map((ev) => (
                        <button
                          key={ev.label}
                          type="button"
                          onClick={() => setSelectedHyetographLabel(ev.label)}
                          className={`rounded-lg border px-2 py-0.5 text-[10px] font-semibold transition ${
                            selectedHyetographLabel === ev.label
                              ? "border-cyan-400/60 bg-cyan-500/20 text-cyan-100"
                              : "border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25"
                          }`}
                        >
                          {ev.label === "yamuna_2023"
                            ? "Yamuna Jul '23"
                            : ev.label === "delhi_2024_june"
                              ? "Delhi Jun '24"
                              : ev.label}
                        </button>
                      ))}
                    </div>
                    {activeHyetograph && (
                      <p className="mt-1 font-mono text-[9px] text-cyan-300/90">
                        Peak 1h: {activeHyetograph.peak_1h_mm_hr.toFixed(1)} mm/hr · {activeHyetograph.start}. Regional IMERG rate; mostly absorbed where rain &lt; soil K<sub>sat</sub> (~{Math.round(sbCfg?.k_sat_pervious_mm_hr ?? 12)} mm/hr).
                      </p>
                    )}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-1.5 flex justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300"><Gauge className="h-3.5 w-3.5 text-cyan-400" />Drain Blockage</span>
                  <span className="font-mono font-bold text-rose-300">{drainClogPct}% clogged</span>
                </div>
                <Slider
                  disabled={webglUnavailable}
                  min={0}
                  max={100}
                  step={10}
                  tone="amber"
                  value={drainClogPct}
                  onValueChange={setDrainClogPct}
                  ariaLabel="Drain blockage percent"
                />
                <p className="mt-1 text-[10px] text-slate-400">Cyan: drains · Green: swales · Rose: dips</p>
              </div>
            </div>

            {/* ── Backend 2D Solver Panel ── */}
            <div className="mt-3 rounded-xl border border-cyan-500/20 bg-cyan-950/20 p-3 text-[10px]">
              <p className="mb-2 flex items-center gap-1.5 font-bold uppercase tracking-wider text-cyan-300">
                <BarChart3 className="h-3 w-3" />Backend Solver
              </p>
              <p className="mb-2 text-[9px] leading-snug text-slate-400">
                20 m depression cells can peak much deeper than the zone-mean screening estimate (~{zone.est_ponding_cm} cm).
              </p>
              <button type="button"
                onClick={() => {
                  if (!patch) return;
                  setBackendSolverLoading(true);
                  setBackendSolverError(null);
                  simulateZone2D(activeSlug, zone.zone_id, {
                    rainfall_mm_hr: rainfallMmHr,
                    hyetograph_mm_hr: activeHyetograph ? activeHyetograph.steps_mm_hr : null,
                    duration_sec: patch.storm_duration_sec ?? sbCfg?.storm_duration_sec ?? 3600,
                    antecedent_moisture: 0,
                    grid_size: patch.grid_size,
                    boundary_mode: "open",
                    drain_clog_pct: drainClogPct,
                    bioswale_cells: Array.from(bioswaleSetRef.current),
                    pump_cells: Array.from(pumpSetRef.current),
                    snapshot_interval_sec: 900,
                  })
                    .then((res) => {
                      setBackendSnapshots(res.snapshots ?? []);
                      setSnapshotIdx(0);
                    })
                    .catch((err: Error) => setBackendSolverError(err.message))
                    .finally(() => setBackendSolverLoading(false));
                }}
                disabled={backendSolverLoading || !patch}
                className="mb-2 w-full rounded-xl bg-gradient-to-r from-sky-400 via-cyan-400 to-teal-300 py-2 text-[11px] font-bold text-slate-950 shadow-[0_0_20px_rgba(56,189,248,0.25)] transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {backendSolverLoading ? "Running…" : "Run Backend Solver"}
              </button>
              {backendSolverError && (
                <p className="mb-2 text-rose-400">{backendSolverError}</p>
              )}
              {backendSnapshots.length > 0 && (
                <>
                  <div className="mb-1.5 flex items-center justify-between text-slate-300">
                    <span>T+{Math.round((backendSnapshots[snapshotIdx]?.t_sec ?? 0) / 60)} min</span>
                    <span className="font-mono text-cyan-300">{(backendSnapshots[snapshotIdx]?.peak_depth_cm ?? 0).toFixed(1)} cm peak</span>
                  </div>
                  <Slider
                    min={0}
                    max={backendSnapshots.length - 1}
                    step={1}
                    value={snapshotIdx}
                    onValueChange={setSnapshotIdx}
                    ariaLabel="Backend 2D solver snapshot index"
                    className="mb-2"
                  />
                  {(() => {
                    const snap = backendSnapshots[snapshotIdx];
                    const infil = snap.infiltrated_kl ?? 0;
                    const drain = snap.drained_kl ?? 0;
                    const pond = snap.ponded_kl ?? 0;
                    const total = infil + drain + pond || 1;
                    const pct = (v: number) => `${Math.round(100 * v / total)}%`;
                    return (
                      <div>
                        <div className="flex h-3 w-full overflow-hidden rounded-full">
                          <div style={{ width: pct(infil) }} className="bg-sky-500" />
                          <div style={{ width: pct(drain) }} className="bg-teal-500" />
                          <div style={{ width: pct(pond) }} className="bg-amber-500" />
                        </div>
                        <div className="mt-1 flex justify-between font-mono text-[9px] text-slate-400">
                          <span className="text-sky-400">{infil.toFixed(1)} KL infil</span>
                          <span className="text-teal-400">{drain.toFixed(1)} KL drain</span>
                          <span className="text-amber-400">{pond.toFixed(1)} KL pond</span>
                        </div>
                      </div>
                    );
                  })()}
                </>
              )}
            </div>

            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-[10px] text-slate-400">
              <p className="mb-1.5 flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-300"><Droplets className="h-3 w-3 text-cyan-300" />Water Depth Scale</p>
              <div className="flex items-center justify-between font-mono">
                <span className="text-cyan-300">5 cm</span>
                <span className="text-blue-400">25 cm</span>
                <span className="text-rose-400">&gt;50 cm</span>
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
