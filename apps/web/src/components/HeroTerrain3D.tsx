"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";

export interface HeroBeacon {
  name: string;
  area: string;
  lat: number;
  lng: number;
  zoom: number;
  depthCm: number;
  nx: number;
  nz: number;
}

export const HERO_BEACONS: HeroBeacon[] = [
  { name: "Minto Bridge", area: "Central", lat: 28.6345, lng: 77.2248, zoom: 14.5, depthCm: 36, nx: -0.05, nz: -0.18 },
  { name: "ITO Crossing", area: "Ring Rd", lat: 28.6285, lng: 77.2416, zoom: 14.2, depthCm: 32, nx: 0.24, nz: -0.04 },
  { name: "Moolchand", area: "South", lat: 28.5646, lng: 77.2342, zoom: 14.5, depthCm: 28, nx: 0.14, nz: 0.28 },
  { name: "NH-48", area: "Gurugram", lat: 28.4955, lng: 77.0885, zoom: 13.8, depthCm: 34, nx: -0.45, nz: 0.38 },
  { name: "Sec-18", area: "Noida", lat: 28.5708, lng: 77.3248, zoom: 14.0, depthCm: 26, nx: 0.48, nz: 0.22 },
];

export default function HeroTerrain3D({
  rainfallMmHr,
  onSelectBeacon,
}: {
  rainfallMmHr: number;
  onSelectBeacon?: (b: HeroBeacon) => void;
}) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rainRef = useRef(rainfallMmHr);
  rainRef.current = rainfallMmHr;
  const [activeBeacon, setActiveBeacon] = useState<HeroBeacon | null>(HERO_BEACONS[0]);
  const [webglFailed, setWebglFailed] = useState(false);

  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      setWebglFailed(true);
      return;
    }

    const w = el.clientWidth || 640;
    const h = el.clientHeight || 480;
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(w, h);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 100);
    camera.position.set(0, 5.4, 7.6);
    camera.lookAt(0, -0.3, 0);

    // NCR Ridged-to-Yamuna stylized 3D topography surface
    const segs = 76;
    const size = 9.2;
    const geo = new THREE.PlaneGeometry(size, size, segs, segs);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const col = new THREE.Color();

    const terrainHeight = (x: number, z: number): number => {
      const yamuna = -Math.exp(-Math.pow((x - 1.35 + z * 0.16) / 0.65, 2)) * 0.92;
      const ridge = Math.exp(-Math.pow((x + 2.3) / 1.5, 2) - Math.pow((z - 0.6) / 2.2, 2)) * 1.18;
      const dip1 = -Math.exp(-Math.pow((x + 0.35) / 0.55, 2) - Math.pow((z + 1.1) / 0.55, 2)) * 0.52;
      const dip2 = -Math.exp(-Math.pow((x - 0.9) / 0.6, 2) - Math.pow((z - 1.3) / 0.6, 2)) * 0.45;
      const micro = 0.08 * Math.sin(x * 2.4) * Math.cos(z * 2.2);
      return ridge + yamuna + dip1 + dip2 + micro;
    };

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const y = terrainHeight(x, z);
      pos.setY(i, y);

      if (y < -0.35) {
        col.set("#0ea5e9");
      } else if (y < 0.15) {
        col.set("#1e3a5f");
      } else {
        col.set("#334155");
      }
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const terrainGroup = new THREE.Group();
    scene.add(terrainGroup);

    const meshMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.72,
      metalness: 0.2,
      transparent: true,
      opacity: 0.9,
    });
    const terrainMesh = new THREE.Mesh(geo, meshMat);
    terrainGroup.add(terrainMesh);

    const wireMat = new THREE.MeshBasicMaterial({
      color: "#38bdf8",
      wireframe: true,
      transparent: true,
      opacity: 0.14,
    });
    const wireMesh = new THREE.Mesh(geo, wireMat);
    wireMesh.position.y = 0.008;
    terrainGroup.add(wireMesh);

    // Translucent dynamic flood-water plane rising with rainfallMmHr
    const waterGeo = new THREE.PlaneGeometry(size * 0.98, size * 0.98, 36, 36);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.MeshPhysicalMaterial({
      color: "#22d3ee",
      emissive: "#0284c7",
      emissiveIntensity: 0.32,
      transparent: true,
      opacity: 0.34,
      roughness: 0.15,
      metalness: 0.1,
    });
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.y = -0.28;
    terrainGroup.add(waterMesh);

    // 3D Floating Corridor Beacons
    const beaconPins: THREE.Mesh[] = [];
    const pinGeo = new THREE.SphereGeometry(0.11, 16, 16);
    const ringGeo = new THREE.RingGeometry(0.16, 0.22, 24);
    ringGeo.rotateX(-Math.PI / 2);

    HERO_BEACONS.forEach((b) => {
      const bx = b.nx * (size * 0.45);
      const bz = b.nz * (size * 0.45);
      const by = Math.max(-0.2, terrainHeight(bx, bz)) + 0.28;
      const mat = new THREE.MeshBasicMaterial({ color: b.depthCm >= 34 ? "#fb7185" : "#38bdf8" });
      const pin = new THREE.Mesh(pinGeo, mat);
      pin.position.set(bx, by, bz);
      terrainGroup.add(pin);
      beaconPins.push(pin);

      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: "#7dd3fc", transparent: true, opacity: 0.65, side: THREE.DoubleSide }));
      ring.position.set(bx, by - 0.18, bz);
      terrainGroup.add(ring);
    });

    // Subtle Monsoon Rain Particles
    const pCount = 260;
    const rainPos = new Float32Array(pCount * 3);
    for (let i = 0; i < pCount; i++) {
      rainPos[i * 3] = (Math.random() - 0.5) * size;
      rainPos[i * 3 + 1] = Math.random() * 4.5 + 0.2;
      rainPos[i * 3 + 2] = (Math.random() - 0.5) * size;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute("position", new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.PointsMaterial({ color: "#7dd3fc", size: 0.045, transparent: true, opacity: 0.45 });
    const rainPts = new THREE.Points(rainGeo, rainMat);
    terrainGroup.add(rainPts);

    scene.add(new THREE.AmbientLight("#bae6fd", 0.55));
    const dir = new THREE.DirectionalLight("#38bdf8", 1.8);
    dir.position.set(4, 7, 5);
    scene.add(dir);
    const rim = new THREE.DirectionalLight("#f43f5e", 0.55);
    rim.position.set(-5, 3, -4);
    scene.add(rim);

    let drag = false;
    let lastX = 0;
    let rotY = -0.35;
    let targetRotY = -0.35;

    const onDown = (e: PointerEvent) => {
      drag = true;
      lastX = e.clientX;
    };
    const onMove = (e: PointerEvent) => {
      if (!drag) return;
      const dx = e.clientX - lastX;
      lastX = e.clientX;
      targetRotY += dx * 0.007;
    };
    const onUp = () => {
      drag = false;
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onDown);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);

    const onResize = () => {
      if (!el) return;
      const nw = el.clientWidth || 640;
      const nh = el.clientHeight || 480;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener("resize", onResize);

    let t = 0;
    let raf = 0;
    const render = () => {
      raf = requestAnimationFrame(render);
      t += 0.014;
      if (!drag) targetRotY += 0.0018;
      rotY += (targetRotY - rotY) * 0.08;
      terrainGroup.rotation.y = rotY;

      const rainNorm = Math.max(0.1, Math.min(1.0, rainRef.current / 140));
      const targetWaterY = -0.44 + rainNorm * 0.36;
      waterMesh.position.y += (targetWaterY - waterMesh.position.y) * 0.06;
      waterMat.opacity = 0.22 + rainNorm * 0.26;
      rainMat.opacity = 0.18 + rainNorm * 0.55;

      const rAttr = rainGeo.attributes.position as THREE.BufferAttribute;
      const speed = 0.04 + rainNorm * 0.09;
      for (let i = 0; i < pCount; i++) {
        let py = rAttr.getY(i) - speed;
        if (py < -0.3) py = 4.6;
        rAttr.setY(i, py);
      }
      rAttr.needsUpdate = true;

      beaconPins.forEach((pin, idx) => {
        pin.position.y += Math.sin(t * 2.5 + idx) * 0.0018;
      });

      renderer.render(scene, camera);
    };
    render();

    return () => {
      cancelAnimationFrame(raf);
      dom.removeEventListener("pointerdown", onDown);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("resize", onResize);
      geo.dispose();
      meshMat.dispose();
      wireMat.dispose();
      waterGeo.dispose();
      waterMat.dispose();
      pinGeo.dispose();
      ringGeo.dispose();
      rainGeo.dispose();
      rainMat.dispose();
      renderer.dispose();
    };
  }, []);

  return (
    <div className="relative h-full w-full overflow-hidden rounded-3xl border border-white/[0.09] bg-[#050912]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_24px_60px_rgba(2,6,23,0.75)]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-10 top-0 z-10 h-px bg-gradient-to-r from-transparent via-sky-300/35 to-transparent"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 h-64 w-64 -translate-x-1/2 rounded-full bg-sky-500/15 blur-[80px]"
      />

      {!webglFailed ? (
        <div
          ref={mountRef}
          aria-label="Interactive 3D Delhi NCR flood topography"
          className="h-full w-full cursor-grab active:cursor-grabbing"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-slate-950 via-[#07111e] to-slate-950 p-6 font-mono text-xs text-sky-300">
          3D WebGL Topographic Stage
        </div>
      )}

      {/* Minimal Floating Top Corner Label */}
      <div className="pointer-events-none absolute left-4 top-4 flex items-center gap-2 rounded-full border border-white/[0.1] bg-[#050912]/82 px-3 py-1.5 font-mono text-[10px] text-slate-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] backdrop-blur-xl">
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
        <span>LIVE 3D RELIEF · DRAG TO ORBIT</span>
      </div>

      {/* Floating Interactive Corridor Chips */}
      <div className="absolute inset-x-4 bottom-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {HERO_BEACONS.map((b) => {
            const active = activeBeacon?.name === b.name;
            return (
              <button
                key={b.name}
                type="button"
                onMouseEnter={() => setActiveBeacon(b)}
                onClick={() => onSelectBeacon?.(b)}
                className={`rounded-full border px-2.5 py-1 font-mono text-[10px] backdrop-blur-md transition ${
                  active
                    ? "border-sky-400/60 bg-sky-500/20 text-sky-200"
                    : "border-white/[0.08] bg-[#050912]/75 text-slate-400 hover:border-white/25 hover:text-white"
                }`}
              >
                {b.name}
              </button>
            );
          })}
        </div>
        {activeBeacon && (
          <div className="rounded-full border border-white/[0.08] bg-[#050912]/85 px-3 py-1 font-mono text-[10px] text-slate-300 backdrop-blur-md">
            <span className="text-sky-400">{activeBeacon.area}</span> · ~{activeBeacon.depthCm} cm
          </div>
        )}
      </div>
    </div>
  );
}
