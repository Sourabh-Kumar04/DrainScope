"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { Box, CloudRain, Droplets, Gauge, Move3d, Pause, Play, RotateCcw, Sprout, Wrench, X } from "lucide-react";
import { fetchTerrainPatch } from "@/lib/api";
import type { TerrainPatchResponse, ZoneProperties } from "@/lib/types";

interface FlowSandbox3DModalProps {
  zone: ZoneProperties;
  initialRainfallMmHr: number;
  onClose: () => void;
}

type ToolMode = "orbit" | "bioswale" | "pump";

export default function FlowSandbox3DModal({ zone, initialRainfallMmHr, onClose }: FlowSandbox3DModalProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [patch, setPatch] = useState<TerrainPatchResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [rainfallMmHr, setRainfallMmHr] = useState(initialRainfallMmHr);
  const [drainClogPct, setDrainClogPct] = useState(20);
  const [toolMode, setToolMode] = useState<ToolMode>("orbit");
  const [resetNonce, setResetNonce] = useState(0);
  const [stats, setStats] = useState({
    simMinutes: 0, maxDepthCm: 0, floodedAreaPct: 0, waterVolumeKl: 0, drainedKl: 0, bioswaleCount: 0, pumpCount: 0,
  });

  const liveRef = useRef({ isPlaying, rainfallMmHr, drainClogPct, toolMode });
  liveRef.current = { isPlaying, rainfallMmHr, drainClogPct, toolMode };

  useEffect(() => {
    const controller = new AbortController();
    fetchTerrainPatch("barapullah", zone.zone_id, controller.signal)
      .then((d) => { setPatch(d); setError(null); })
      .catch((err: Error) => { if (err.name !== "AbortError") setError(err.message); });
    return () => controller.abort();
  }, [zone.zone_id]);

  useEffect(() => {
    if (!patch || !mountRef.current) return;
    const container = mountRef.current;
    const N = patch.grid_size;
    const totalCells = N * N;
    const WORLD_SIZE = 44;
    const VERT_SCALE = 1.15;

    const curH = new Float32Array(totalCells);
    const imp = new Float32Array(totalCells);
    const water = new Float32Array(totalCells);
    const fL = new Float32Array(totalCells);
    const fR = new Float32Array(totalCells);
    const fT = new Float32Array(totalCells);
    const fB = new Float32Array(totalCells);
    const isDrain = new Uint8Array(totalCells);
    const isBioswale = new Uint8Array(totalCells);
    const isPump = new Uint8Array(totalCells);

    const sortedElev = [...patch.elevations].sort((a, b) => a - b);
    const p05 = sortedElev[Math.floor(totalCells * 0.05)] ?? patch.min_elev_m;
    const p95 = sortedElev[Math.floor(totalCells * 0.95)] ?? patch.max_elev_m;
    const normScale = Math.min(1.0, 2.4 / Math.max(0.5, p95 - p05));

    for (let i = 0; i < totalCells; i++) {
      curH[i] = (Math.max(p05, Math.min(p95, patch.elevations[i])) - p05) * normScale;
      imp[i] = patch.impervious_mask[i];
    }
    for (const idx of patch.drain_cells) if (idx >= 0 && idx < totalCells) isDrain[idx] = 1;

    let drainedTotalM3 = 0, simElapsedMin = 0, bioswaleCount = 0, pumpCount = 0, peakMaxDepthM = 0;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#070A0F");
    scene.fog = new THREE.FogExp2("#070A0F", 0.0085);

    const width = container.clientWidth || 900;
    const height = container.clientHeight || 560;
    const camera = new THREE.PerspectiveCamera(44, width / height, 0.2, 260);
    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.innerHTML = "";
    container.appendChild(renderer.domElement);

    let theta = 0.72, phi = 0.92, radius = 56;
    const target = new THREE.Vector3(0, 1.5, 0);
    const updateCamera = () => {
      camera.position.set(
        target.x + radius * Math.sin(phi) * Math.sin(theta),
        target.y + radius * Math.cos(phi),
        target.z + radius * Math.sin(phi) * Math.cos(theta),
      );
      camera.lookAt(target);
    };
    updateCamera();

    scene.add(new THREE.AmbientLight(0x94a3b8, 0.9));
    const dirLight = new THREE.DirectionalLight(0xf8fafc, 1.45);
    dirLight.position.set(28, 42, 24);
    const rimLight = new THREE.DirectionalLight(0x22d3ee, 0.65);
    rimLight.position.set(-30, 18, -26);
    const gridHelper = new THREE.GridHelper(WORLD_SIZE + 8, 24, 0x1e293b, 0x0f172a);
    gridHelper.position.y = -0.35;
    scene.add(dirLight, rimLight, gridHelper);

    const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, N - 1, N - 1);
    terrainGeo.rotateX(-Math.PI / 2);
    const tPos = terrainGeo.attributes.position as THREE.BufferAttribute;
    const tColors = new Float32Array(totalCells * 3);

    const syncTerrainMesh = () => {
      const span = Math.max(0.5, patch.max_elev_m - patch.min_elev_m);
      for (let i = 0; i < totalCells; i++) {
        tPos.setY(i, curH[i] * VERT_SCALE);
        const norm = Math.min(1, Math.max(0, curH[i] / span));
        const [r, g, b] = isDrain[i]
          ? [0.13, 0.83, 0.93]
          : isBioswale[i]
          ? [0.78, 1.0, 0.0]
          : [0.10 + norm * 0.14 + imp[i] * 0.06, 0.14 + norm * 0.14 + (1 - imp[i]) * 0.16, 0.18 + norm * 0.14];
        tColors[i * 3] = r; tColors[i * 3 + 1] = g; tColors[i * 3 + 2] = b;
      }
      tPos.needsUpdate = true;
      terrainGeo.setAttribute("color", new THREE.BufferAttribute(tColors, 3));
      terrainGeo.computeVertexNormals();
    };
    syncTerrainMesh();

    const terrainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.08 });
    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    const waterGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, N - 1, N - 1);
    waterGeo.rotateX(-Math.PI / 2);
    const wPos = waterGeo.attributes.position as THREE.BufferAttribute;
    const wColors = new Float32Array(totalCells * 3);
    waterGeo.setAttribute("color", new THREE.BufferAttribute(wColors, 3));
    const waterMat = new THREE.MeshPhongMaterial({
      vertexColors: true, transparent: true, opacity: 0.78, shininess: 110, specular: new THREE.Color(0x67e8f9), side: THREE.DoubleSide,
    });
    scene.add(terrainMesh, new THREE.Mesh(waterGeo, waterMat));

    const bldgGroup = new THREE.Group();
    const bldgMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.7, metalness: 0.2, transparent: true, opacity: 0.55 });
    const step = WORLD_SIZE / (N - 1);
    const boxGeo = new THREE.BoxGeometry(step * 0.72, 1, step * 0.72);
    for (let r = 3; r < N - 3; r += 4) {
      for (let c = 3; c < N - 3; c += 4) {
        const idx = r * N + c;
        if (imp[idx] > 0.62 && !isDrain[idx] && curH[idx] > (patch.max_elev_m - patch.min_elev_m) * 0.22) {
          const bh = 0.8 + ((r * 7 + c * 13) % 5) * 0.45;
          const m = new THREE.Mesh(boxGeo, bldgMat);
          m.scale.y = bh;
          m.position.set((c / (N - 1) - 0.5) * WORLD_SIZE, curH[idx] * VERT_SCALE + bh * 0.5, (r / (N - 1) - 0.5) * WORLD_SIZE);
          bldgGroup.add(m);
        }
      }
    }
    const pumpGroup = new THREE.Group();
    scene.add(bldgGroup, pumpGroup);

    const rainCount = 450;
    const rainPositions = new Float32Array(rainCount * 3);
    for (let i = 0; i < rainCount; i++) {
      rainPositions[i * 3] = (Math.random() - 0.5) * WORLD_SIZE;
      rainPositions[i * 3 + 1] = 3 + Math.random() * 20;
      rainPositions[i * 3 + 2] = (Math.random() - 0.5) * WORLD_SIZE;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPositions, 3));
    const rainMat = new THREE.PointsMaterial({ color: 0x67e8f9, size: 0.22, transparent: true, opacity: 0.55 });
    scene.add(new THREE.Points(rainGeo, rainMat));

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
            isBioswale[idx] = 1; curH[idx] = Math.max(0, curH[idx] - 0.35); imp[idx] = 0.1;
          }
        }
        syncTerrainMesh();
      } else {
        pumpCount += 1;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr >= 0 && rr < N && cc >= 0 && cc < N) isPump[rr * N + cc] = 1;
        }
        const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 2.2, 12), new THREE.MeshBasicMaterial({ color: 0x22d3ee }));
        beacon.position.set(pt.x, pt.y + 1.1, pt.z);
        pumpGroup.add(beacon);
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

    let frameId = 0, frameCounter = 0;
    const cellAreaM2 = patch.cell_size_m * patch.cell_size_m;

    const stepFluid = () => {
      const dt = 0.05, gravity = 3.2, stepMin = 0.12;
      const isRaining = simElapsedMin < 60.0;
      if (isRaining) simElapsedMin = Math.min(60.0, simElapsedMin + stepMin);
      const rainMPerStep = isRaining ? (liveRef.current.rainfallMmHr / 1000.0) * (stepMin / 60.0) : 0.0;
      const drainEff = 1.0 - liveRef.current.drainClogPct / 100.0;

      for (let i = 0; i < totalCells; i++) {
        if (rainMPerStep > 0) water[i] += rainMPerStep * (0.25 + 0.60 * imp[i]);
        const sinkRate =
          (1.0 - imp[i]) * 0.00018 + 0.00012 * drainEff +
          (isBioswale[i] ? 0.0035 : 0) + (isDrain[i] ? 0.012 * drainEff : 0) + (isPump[i] ? 0.018 : 0);
        if (water[i] > 0) {
          const out = Math.min(water[i], sinkRate);
          water[i] -= out;
          drainedTotalM3 += out * cellAreaM2;
        }
      }

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const i = r * N + c;
          const head = curH[i] + water[i];
          const damp = 0.94 - imp[i] * 0.04;
          fL[i] = c > 0 ? Math.max(0, fL[i] * damp + dt * gravity * (head - (curH[i - 1] + water[i - 1]))) : 0;
          fR[i] = c < N - 1 ? Math.max(0, fR[i] * damp + dt * gravity * (head - (curH[i + 1] + water[i + 1]))) : 0;
          fT[i] = r > 0 ? Math.max(0, fT[i] * damp + dt * gravity * (head - (curH[i - N] + water[i - N]))) : 0;
          fB[i] = r < N - 1 ? Math.max(0, fB[i] * damp + dt * gravity * (head - (curH[i + N] + water[i + N]))) : 0;
          const outSum = (fL[i] + fR[i] + fT[i] + fB[i]) * dt;
          if (outSum > water[i] && outSum > 1e-6) {
            const k = water[i] / outSum;
            fL[i] *= k; fR[i] *= k; fT[i] *= k; fB[i] *= k;
          }
        }
      }

      for (let r = 0; r < N; r++) {
        for (let c = 0; c < N; c++) {
          const i = r * N + c;
          const inflow = (c > 0 ? fR[i - 1] : 0) + (c < N - 1 ? fL[i + 1] : 0) + (r > 0 ? fB[i - N] : 0) + (r < N - 1 ? fT[i + N] : 0);
          water[i] = Math.max(0, water[i] + dt * (inflow - (fL[i] + fR[i] + fT[i] + fB[i])));
          if (r === 0 || r === N - 1 || c === 0 || c === N - 1) water[i] *= 0.86;
        }
      }
    };

    const animate = () => {
      frameId = requestAnimationFrame(animate);
      if (liveRef.current.isPlaying) {
        stepFluid(); stepFluid();
        const rp = rainGeo.attributes.position as THREE.BufferAttribute;
        const speed = 0.25 + (liveRef.current.rainfallMmHr / 150) * 0.55;
        for (let i = 0; i < rainCount; i++) {
          const y = rp.getY(i) - speed;
          rp.setY(i, y < 0.5 ? 18 + Math.random() * 6 : y);
        }
        rp.needsUpdate = true;
      }

      let maxW = 0, floodedCells = 0, totalVolM3 = 0;
      for (let i = 0; i < totalCells; i++) {
        const d = water[i];
        if (d > maxW) maxW = d;
        if (d >= 0.08) floodedCells += 1;
        totalVolM3 += d * cellAreaM2;
        if (d < 0.012) {
          wPos.setY(i, curH[i] * VERT_SCALE - 0.14);
          wColors[i * 3] = 0.04; wColors[i * 3 + 1] = 0.25; wColors[i * 3 + 2] = 0.38;
        } else {
          wPos.setY(i, (curH[i] + Math.min(d, 2.5)) * VERT_SCALE + 0.04);
          const t = Math.min(1, d / 0.55);
          if (t < 0.55) {
            const u = t / 0.55;
            wColors[i * 3] = 0.13 * (1 - u) + 0.05 * u; wColors[i * 3 + 1] = 0.83 * (1 - u) + 0.45 * u; wColors[i * 3 + 2] = 0.94;
          } else {
            const u = (t - 0.55) / 0.45;
            wColors[i * 3] = 0.05 * (1 - u) + 0.96 * u; wColors[i * 3 + 1] = 0.45 * (1 - u) + 0.26 * u; wColors[i * 3 + 2] = 0.94 * (1 - u) + 0.42 * u;
          }
        }
      }
      if (maxW > peakMaxDepthM) peakMaxDepthM = maxW;
      wPos.needsUpdate = true;
      (waterGeo.attributes.color as THREE.BufferAttribute).needsUpdate = true;
      waterGeo.computeVertexNormals();

      if (++frameCounter % 12 === 0) {
        setStats({
          simMinutes: Math.round(simElapsedMin),
          maxDepthCm: Math.round(peakMaxDepthM * 100),
          floodedAreaPct: Math.round((100 * floodedCells) / totalCells),
          waterVolumeKl: Math.round(totalVolM3),
          drainedKl: Math.round(drainedTotalM3),
          bioswaleCount,
          pumpCount,
        });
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
      for (const g of [terrainGeo, waterGeo, boxGeo, rainGeo]) g.dispose();
      for (const m of [terrainMat, waterMat, bldgMat, rainMat]) m.dispose();
      renderer.dispose();
    };
  }, [patch, resetNonce]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/82 p-4 backdrop-blur-md">
      <div className="flex h-[90vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl border border-white/15 bg-[#0A0E15] shadow-2xl">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#22C5E5]/15 text-[#22C5E5] ring-1 ring-[#22C5E5]/40">
              <Box className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white">
                  3D Shallow-Water Flow Sandbox · <span className="font-mono text-[#22C5E5]">{zone.zone_id}</span>
                </h2>
                <span className="rounded-full bg-cyan-400/15 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                  {patch ? `${patch.grid_size}×${patch.grid_size} Illustrative 1-Hr Flow` : "Loading DEM…"}
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                {patch ? `${patch.dem_source} · Nearest Drain: ${patch.nearest_drain_name}` : "Preparing local 1 km² terrain patch"}
              </p>
            </div>
          </div>
          <button onClick={onClose} className="rounded-xl p-2 text-slate-400 transition hover:bg-white/10 hover:text-white"><X className="h-4 w-4" /></button>
        </div>

        <div className="relative flex flex-1 overflow-hidden">
          <div className="relative flex-1 bg-[#070A0F]">
            <div ref={mountRef} className="h-full w-full cursor-grab active:cursor-grabbing" />
            {error && <div className="absolute inset-0 flex items-center justify-center p-6"><p className="rounded-xl border border-rose-500/40 bg-rose-950/90 px-4 py-3 text-xs text-rose-200">{error}</p></div>}

            <div className="pointer-events-none absolute left-4 top-4 flex flex-wrap gap-2 font-mono">
              {[
                ["1-Hr Storm", `T+${stats.simMinutes} / 60m`, "text-[#22C5E5]"],
                ["Max Ponding", `${stats.maxDepthCm} cm`, "text-rose-400"],
                ["Flooded Area", `${stats.floodedAreaPct}%`, "text-cyan-300"],
                ["Surface Water", `${stats.waterVolumeKl.toLocaleString()} KL`, "text-white"],
                ["Drained / Absorbed", `${stats.drainedKl.toLocaleString()} KL`, "text-[#22C5E5]"],
              ].map(([lbl, val, cls]) => (
                <div key={lbl} className="rounded-xl border border-white/10 bg-[#0C121A]/90 px-3 py-2 backdrop-blur-md">
                  <p className="font-sans text-[10px] text-slate-400">{lbl}</p>
                  <p className={`text-sm font-bold ${cls}`}>{val}</p>
                </div>
              ))}
            </div>

            <div className="pointer-events-none absolute bottom-4 left-4 rounded-xl border border-white/10 bg-[#0C121A]/85 px-3 py-1.5 text-[11px] text-slate-300 backdrop-blur-md">
              {toolMode === "orbit" ? "Drag to orbit 3D terrain · Scroll to zoom" : toolMode === "bioswale" ? "Click anywhere on the 3D terrain to carve a permeable bioswale trench" : "Click anywhere on a flooded dip to install a cyan sump pump"}
            </div>
          </div>

          <div className="flex w-[290px] shrink-0 flex-col justify-between border-l border-white/10 bg-[#0C121A] p-4">
            <div className="space-y-4">
              <div className="flex gap-2">
                <button onClick={() => setIsPlaying((v) => !v)} className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#22C5E5] py-2 text-xs font-bold text-[#080B10] transition hover:brightness-105">
                  {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isPlaying ? "Pause Flow" : "Resume Flow"}
                </button>
                <button onClick={() => setResetNonce((n) => n + 1)} title="Reset water & interventions" className="rounded-xl border border-white/15 bg-white/5 px-3 py-2 text-slate-300 transition hover:bg-white/10 hover:text-white"><RotateCcw className="h-3.5 w-3.5" /></button>
              </div>

              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">Interactive 3D Tool</p>
                <div className="grid grid-cols-1 gap-1.5">
                  {([
                    { id: "orbit", label: "Orbit & Inspect Camera", icon: Move3d },
                    { id: "bioswale", label: `Carve Bioswale (${stats.bioswaleCount})`, icon: Sprout },
                    { id: "pump", label: `Place Sump Pump (${stats.pumpCount})`, icon: Wrench },
                  ] as const).map((t) => {
                    const Icon = t.icon;
                    return (
                      <button key={t.id} onClick={() => setToolMode(t.id)} className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition ${toolMode === t.id ? "border-[#22C5E5]/60 bg-[#22C5E5]/15 text-[#67E8F9]" : "border-white/10 bg-white/[0.03] text-slate-300 hover:bg-white/10"}`}>
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span>{t.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300"><CloudRain className="h-3.5 w-3.5 text-[#22C5E5]" />Live Rainfall</span>
                  <span className="font-mono font-bold text-[#22C5E5]">{rainfallMmHr} mm/hr</span>
                </div>
                <input type="range" min={10} max={150} step={5} value={rainfallMmHr} onChange={(e) => setRainfallMmHr(Number(e.target.value))} className="w-full cursor-pointer" />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300"><Gauge className="h-3.5 w-3.5 text-cyan-400" />Drain Blockage</span>
                  <span className="font-mono font-bold text-rose-300">{drainClogPct}% blocked</span>
                </div>
                <input type="range" min={0} max={100} step={10} value={drainClogPct} onChange={(e) => setDrainClogPct(Number(e.target.value))} className="w-full cursor-pointer" />
                <p className="mt-1 text-[10px] text-slate-400">Increase blockage to watch stormwater back up and spill across adjacent streets.</p>
              </div>
            </div>

            <div className="rounded-xl border border-white/10 bg-white/[0.02] p-3 text-[10px] text-slate-400">
              <p className="mb-1.5 flex items-center gap-1.5 font-bold uppercase tracking-wider text-slate-300"><Droplets className="h-3 w-3 text-cyan-300" />3D Water Depth Scale</p>
              <div className="flex items-center justify-between font-mono">
                <span className="text-cyan-300">Shallow (5cm)</span>
                <span className="text-blue-400">Mid (25cm)</span>
                <span className="text-rose-400">Deep (&gt;45cm)</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
