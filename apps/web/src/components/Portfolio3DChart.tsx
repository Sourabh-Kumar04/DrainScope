"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { RiskTier, ScreenedSiteResult } from "@/lib/types";

const TIER_HEX: Record<RiskTier, number> = {
  Critical: 0xf43f5e,
  High: 0xf59e0b,
  Moderate: 0x38bdf8,
  Low: 0x10b981,
};

const TIER_BADGE: Record<RiskTier, string> = {
  Critical: "border-rose-400/40 bg-rose-500/15 text-rose-300",
  High: "border-amber-400/40 bg-amber-500/15 text-amber-300",
  Moderate: "border-sky-400/40 bg-sky-500/15 text-sky-300",
  Low: "border-emerald-400/40 bg-emerald-500/15 text-emerald-300",
};

interface PlacedPillar {
  site: ScreenedSiteResult;
  x: number;
  z: number;
  h: number;
  color: number;
}

export default function Portfolio3DChart({ sites }: { sites: ScreenedSiteResult[] }) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [activeIdx, setActiveIdx] = useState(0);
  const activeIdxRef = useRef(0);
  activeIdxRef.current = activeIdx;
  const [webglFailed, setWebglFailed] = useState(false);

  const pillars = useMemo<PlacedPillar[]>(() => {
    const slice = sites.slice(0, 18);
    if (slice.length === 0) return [];
    const lats = slice.map((s) => s.lat);
    const lngs = slice.map((s) => s.lng);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const latSpan = maxLat - minLat;
    const lngSpan = maxLng - minLng;

    return slice.map((site, idx) => {
      let x: number;
      let z: number;
      if (latSpan > 0.004 || lngSpan > 0.004) {
        const nx = lngSpan > 1e-5 ? ((site.lng - minLng) / lngSpan) * 2 - 1 : 0;
        const nz = latSpan > 1e-5 ? -(((site.lat - minLat) / latSpan) * 2 - 1) : 0;
        x = nx * 2.9;
        z = nz * 2.4;
      } else {
        const angle = (idx / Math.max(1, slice.length)) * Math.PI * 1.4 - Math.PI * 0.7;
        x = slice.length === 1 ? 0 : Math.sin(angle) * 2.6;
        z = slice.length === 1 ? 0 : Math.cos(angle) * 1.6 - 0.6;
      }
      const h = 0.45 + (Math.max(8, Math.min(100, site.screening_score_100)) / 100) * 2.25;
      return { site, x, z, h, color: TIER_HEX[site.risk_tier] };
    });
  }, [sites]);

  useEffect(() => {
    setActiveIdx(0);
  }, [sites]);

  useEffect(() => {
    const el = mountRef.current;
    if (!el || pillars.length === 0) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      setWebglFailed(true);
      return;
    }

    const w = el.clientWidth || 640;
    const h = el.clientHeight || 250;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 80);
    let yaw = 0.58;
    let pitch = 0.54;
    const radius = 8.4;

    const ambient = new THREE.AmbientLight(0xdbeafe, 0.7);
    scene.add(ambient);
    const key = new THREE.DirectionalLight(0x7dd3fc, 1.35);
    key.position.set(5, 9, 6);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xf43f5e, 0.55);
    rim.position.set(-6, 4, -5);
    scene.add(rim);

    const grid = new THREE.GridHelper(7.6, 16, 0x1e3a5f, 0x0f1c2e);
    grid.position.y = -0.02;
    scene.add(grid);

    const basePlateGeo = new THREE.PlaneGeometry(7.6, 7.6);
    const basePlateMat = new THREE.MeshBasicMaterial({
      color: 0x060b14,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    const basePlate = new THREE.Mesh(basePlateGeo, basePlateMat);
    basePlate.rotation.x = -Math.PI / 2;
    basePlate.position.y = -0.03;
    scene.add(basePlate);

    const disposableGeos: THREE.BufferGeometry[] = [basePlateGeo];
    const disposableMats: THREE.Material[] = [basePlateMat];
    const columnMeshes: THREE.Mesh[] = [];

    pillars.forEach((p, idx) => {
      const colGeo = new THREE.BoxGeometry(0.36, p.h, 0.36);
      const colMat = new THREE.MeshStandardMaterial({
        color: p.color,
        emissive: p.color,
        emissiveIntensity: idx === activeIdxRef.current ? 0.55 : 0.2,
        roughness: 0.28,
        metalness: 0.4,
        transparent: true,
        opacity: 0.9,
      });
      const col = new THREE.Mesh(colGeo, colMat);
      col.position.set(p.x, p.h / 2, p.z);
      col.userData = { idx };
      scene.add(col);
      columnMeshes.push(col);
      disposableGeos.push(colGeo);
      disposableMats.push(colMat);

      const capGeo = new THREE.BoxGeometry(0.42, 0.04, 0.42);
      const capMat = new THREE.MeshBasicMaterial({ color: 0xe0f2fe, transparent: true, opacity: 0.85 });
      const cap = new THREE.Mesh(capGeo, capMat);
      cap.position.set(p.x, p.h + 0.02, p.z);
      scene.add(cap);
      disposableGeos.push(capGeo);
      disposableMats.push(capMat);

      const ringGeo = new THREE.RingGeometry(0.24, 0.34, 24);
      const ringMat = new THREE.MeshBasicMaterial({ color: p.color, transparent: true, opacity: 0.45, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.x, 0.005, p.z);
      scene.add(ring);
      disposableGeos.push(ringGeo);
      disposableMats.push(ringMat);
    });

    let dragging = false;
    let lastX = 0;
    let lastY = 0;
    let movedDist = 0;
    const raycaster = new THREE.Raycaster();
    const ptr = new THREE.Vector2();

    const onDown = (e: PointerEvent) => {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      movedDist = 0;
    };
    const onMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      movedDist += Math.abs(dx) + Math.abs(dy);
      yaw -= dx * 0.007;
      pitch = Math.max(0.24, Math.min(1.15, pitch + dy * 0.005));
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onUp = (e: PointerEvent) => {
      if (dragging && movedDist < 6) {
        const rect = renderer.domElement.getBoundingClientRect();
        ptr.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        ptr.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(ptr, camera);
        const hits = raycaster.intersectObjects(columnMeshes, false);
        if (hits.length > 0 && typeof hits[0].object.userData.idx === "number") {
          setActiveIdx(hits[0].object.userData.idx);
        }
      }
      dragging = false;
    };

    const canvas = renderer.domElement;
    canvas.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    const ro = new ResizeObserver(() => {
      const nw = el.clientWidth || 640;
      const nh = el.clientHeight || 250;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    });
    ro.observe(el);

    let raf = 0;
    const animate = () => {
      if (!dragging) yaw += 0.0018;
      camera.position.set(
        radius * Math.sin(yaw) * Math.cos(pitch),
        radius * Math.sin(pitch) + 0.6,
        radius * Math.cos(yaw) * Math.cos(pitch),
      );
      camera.lookAt(0, 0.75, 0);

      columnMeshes.forEach((m, idx) => {
        const mat = m.material as THREE.MeshStandardMaterial;
        const target = idx === activeIdxRef.current ? 0.62 : 0.2;
        mat.emissiveIntensity += (target - mat.emissiveIntensity) * 0.14;
      });

      renderer.render(scene, camera);
      raf = requestAnimationFrame(animate);
    };
    raf = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      disposableGeos.forEach((g) => g.dispose());
      disposableMats.forEach((m) => m.dispose());
      grid.geometry.dispose();
      (grid.material as THREE.Material).dispose();
      renderer.dispose();
    };
  }, [pillars]);

  const activeSite = pillars[activeIdx]?.site ?? sites[0];

  if (sites.length === 0) return null;

  return (
    <div className="relative overflow-hidden rounded-2xl border border-white/[0.09] bg-[#06090F]/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_20px_50px_rgba(0,0,0,0.7)] backdrop-blur-xl">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-sky-300/30 to-transparent"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-sky-400" />
          <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-300">
            3D Spatial Risk Pillars · Drag to Orbit
          </span>
        </div>
        {activeSite && (
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span className="font-semibold text-white">{activeSite.name}</span>
            <span className={`rounded border px-1.5 py-0.5 text-[10px] ${TIER_BADGE[activeSite.risk_tier]}`}>
              {activeSite.screening_score_100}/100 · ~{activeSite.est_ponding_cm} cm
            </span>
          </div>
        )}
      </div>

      {webglFailed ? (
        <div className="flex h-[220px] items-center justify-center font-mono text-xs text-slate-400">
          3D WebGL preview unavailable in this browser context.
        </div>
      ) : (
        <div ref={mountRef} className="h-[240px] w-full cursor-grab active:cursor-grabbing" />
      )}

      <div className="flex flex-wrap gap-1.5 border-t border-white/[0.07] bg-[#080D16]/85 px-3 py-2">
        {pillars.slice(0, 8).map((p, idx) => (
          <button
            key={`${p.site.name}-${idx}`}
            type="button"
            onClick={() => setActiveIdx(idx)}
            className={`rounded-md border px-2 py-0.5 font-mono text-[10px] transition ${
              idx === activeIdx
                ? "border-sky-400/50 bg-sky-500/20 text-sky-200"
                : "border-white/[0.07] bg-white/[0.02] text-slate-400 hover:text-white"
            }`}
          >
            {p.site.name} ({p.site.screening_score_100})
          </button>
        ))}
      </div>
    </div>
  );
}
