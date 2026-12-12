"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Layer } from "@deck.gl/core";
import { MapboxOverlay } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import type {
  BasemapMode, DisplayMode, FlowPathItem, GenericFeatureCollection, HexFeature,
  MetricMode, MicroDrainProperties, ZoneFeatureCollection, ZoneProperties,
} from "@/lib/types";
import type { LandmarkTarget } from "./TopBar";

interface CatchmentMapProps {
  zones: ZoneFeatureCollection | null;
  hexes: HexFeature[];
  drains: GenericFeatureCollection | null;
  parks: GenericFeatureCollection | null;
  underpasses: GenericFeatureCollection | null;
  incidents: GenericFeatureCollection | null;
  microDrains: GenericFeatureCollection | null;
  flowPaths: FlowPathItem[];
  metric: MetricMode;
  displayMode: DisplayMode;
  basemap: BasemapMode;
  is3D: boolean;
  showFlow: boolean;
  stormMinute: number;
  rainfallMmHr: number;
  contourOpacity: number;
  showDrains: boolean;
  showParks: boolean;
  showIncidents: boolean;
  showUnderpasses?: boolean;
  showMicroDrains: boolean;
  selectedZone: ZoneProperties | null;
  rightPanelOpen?: boolean;
  flyTarget: LandmarkTarget | null;
  onSelectZone: (zone: ZoneProperties) => void;
  onSelectMicroDrain?: (drain: MicroDrainProperties) => void;
}

const EMPTY_FC: FeatureCollection = { type: "FeatureCollection", features: [] };

function resolveBasemapStyle(mode: BasemapMode): string | StyleSpecification {
  if (mode === "satellite") {
    return {
      version: 8,
      sources: {
        esri_imagery: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "Tiles &copy; Esri — Source: Esri, Maxar, Earthstar Geographics",
        },
      },
      layers: [{ id: "esri-imagery-layer", type: "raster", source: "esri_imagery" }],
    };
  }
  const custom = process.env.NEXT_PUBLIC_BASEMAP_STYLE_URL;
  if (custom) return custom;
  const cartoKey = process.env.NEXT_PUBLIC_CARTO_API_KEY;
  const base = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
  return cartoKey ? `${base}?api_key=${encodeURIComponent(cartoKey)}` : base;
}

function buildFlowBedsFC(paths: FlowPathItem[]): FeatureCollection<LineString> {
  return {
    type: "FeatureCollection",
    features: paths.map((p) => ({
      type: "Feature",
      geometry: { type: "LineString", coordinates: p.path },
      properties: { id: p.id, kind: p.kind, intensity: p.intensity },
    })),
  };
}

function sampleSubPath(coords: [number, number][], tStart: number, tEnd: number): [number, number][] {
  const n = coords.length;
  if (n < 2) return coords;
  const maxIdx = n - 1;
  const interp = (t: number): [number, number] => {
    const f = Math.max(0, Math.min(1, t)) * maxIdx;
    const i = Math.min(maxIdx - 1, Math.floor(f));
    const frac = f - i;
    return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * frac, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * frac];
  };
  const out: [number, number][] = [interp(tStart)];
  for (let i = Math.ceil(tStart * maxIdx); i <= Math.floor(tEnd * maxIdx); i++) {
    if (i > 0 && i < maxIdx) out.push(coords[i]);
  }
  out.push(interp(tEnd));
  return out;
}

function buildFlowPulsesFC(paths: FlowPathItem[], phase: number): FeatureCollection<LineString> {
  const features: Feature<LineString>[] = [];
  for (let i = 0; i < paths.length; i++) {
    const p = paths[i];
    if (p.path.length < 2) continue;
    const head = (phase + ((i * 0.371) % 1.0)) % 1.0;
    const tail = Math.max(0, head - 0.22);
    if (head - tail < 0.03) continue;
    const seg = sampleSubPath(p.path, tail, head);
    if (seg.length >= 2) features.push({ type: "Feature", geometry: { type: "LineString", coordinates: seg }, properties: { kind: p.kind } });
  }
  return { type: "FeatureCollection", features };
}

function buildSelectionOverlay(zone: ZoneProperties | null, stormProgress: number): { lines: FeatureCollection<LineString>; points: FeatureCollection<Point> } {
  if (!zone) return { lines: EMPTY_FC as FeatureCollection<LineString>, points: EMPTY_FC as FeatureCollection<Point> };
  const origin: [number, number] = [zone.centroid_lng, zone.centroid_lat];
  const lines: Feature<LineString>[] = [];
  const points: Feature<Point>[] = [{
    type: "Feature",
    geometry: { type: "Point", coordinates: origin },
    properties: { color: "#F8FAFC", label: `~${Math.round(zone.est_ponding_cm * stormProgress)} cm` },
  }];
  const anchors: Array<[ [number, number] | null, string, string, boolean ]> = [
    [zone.nearest_drain_coord, "#22D3EE", `${zone.nearest_drain_name} (${zone.nearest_drain_m}m)`, true],
    [zone.nearest_park_coord, "#34D399", `${zone.park_name} (${zone.nearest_park_m}m)`, zone.park_name !== "None mapped"],
  ];
  for (const [coord, color, label, active] of anchors) {
    if (coord && active) {
      lines.push({ type: "Feature", geometry: { type: "LineString", coordinates: [origin, coord] }, properties: { color } });
      points.push({ type: "Feature", geometry: { type: "Point", coordinates: coord }, properties: { color, label } });
    }
  }
  return { lines: { type: "FeatureCollection", features: lines }, points: { type: "FeatureCollection", features: points } };
}

function hexFillColor(v: number, opacity: number): [number, number, number, number] {
  if (v >= 0.68) return [244, 63, 94, Math.round(185 * opacity)];
  if (v >= 0.52) return [14, 165, 233, Math.round(160 * opacity)];
  if (v >= 0.35) return [56, 189, 248, Math.round(110 * opacity)];
  return [16, 185, 129, Math.round(35 * opacity)];
}

export default function CatchmentMap(props: CatchmentMapProps) {
  const {
    zones, hexes, drains, parks, underpasses, incidents, microDrains, flowPaths,
    metric, displayMode, basemap, is3D, showFlow, stormMinute, contourOpacity,
    showDrains, showParks, showIncidents, showUnderpasses = false, showMicroDrains,
    selectedZone, rightPanelOpen = false, flyTarget, onSelectZone, onSelectMicroDrain,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const basemapInitRef = useRef<BasemapMode>(basemap);
  const [styleVersion, setStyleVersion] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; zone: ZoneProperties } | null>(null);

  const liveRef = useRef({
    is3D, zones, drains, parks, underpasses, showUnderpasses, incidents, microDrains,
    flowPaths, selectedZone, onSelectZone, onSelectMicroDrain,
  });
  liveRef.current = {
    is3D, zones, drains, parks, underpasses, showUnderpasses, incidents, microDrains,
    flowPaths, selectedZone, onSelectZone, onSelectMicroDrain,
  };

  const microDrainsById = useMemo(() => {
    const m = new Map<string, MicroDrainProperties>();
    for (const f of microDrains?.features ?? []) {
      const p = f.properties as unknown as MicroDrainProperties | undefined;
      if (p?.id) m.set(p.id, p);
    }
    return m;
  }, [microDrains]);
  const microDrainsByIdRef = useRef(microDrainsById);
  microDrainsByIdRef.current = microDrainsById;

  const zonesById = useMemo(() => {
    const m = new Map<string, ZoneProperties>();
    for (const f of zones?.features ?? []) m.set(f.properties.zone_id, f.properties);
    return m;
  }, [zones]);
  const zonesByIdRef = useRef(zonesById);
  zonesByIdRef.current = zonesById;

  const selectedZoneId = selectedZone?.zone_id ?? null;
  const stormProgress = Math.max(0.08, Math.min(1.0, stormMinute / 60.0));

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape") setHoverInfo(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const installNative3DLayers = (map: maplibregl.Map) => {
    const firstSymbolId = (map.getStyle()?.layers ?? []).find((l) => l.type === "symbol")?.id;
    const cur = liveRef.current;

    try { map.setLight({ anchor: "viewport", color: "#e2e8f0", intensity: 0.55, position: [1.5, 195, 38] }); } catch {}
    try {
      (map as unknown as { setSky?: (s: Record<string, unknown>) => void }).setSky?.({
        "sky-color": "#090f1a", "sky-horizon-blend": 0.45, "horizon-color": "#111c2d",
        "horizon-fog-blend": 0.65, "fog-color": "#0b1220", "fog-ground-blend": 0.35,
      });
    } catch {}

    try {
      for (const id of ["aws-terrarium-terrain", "aws-terrarium-hillshade"]) {
        if (!map.getSource(id)) {
          map.addSource(id, {
            type: "raster-dem",
            tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
            tileSize: 256, encoding: "terrarium", maxzoom: 14,
          });
        }
      }
      if (!map.getLayer("terrain-hillshade")) {
        map.addLayer({
          id: "terrain-hillshade", type: "hillshade", source: "aws-terrarium-hillshade",
          paint: { "hillshade-exaggeration": 0.32, "hillshade-shadow-color": "#020617", "hillshade-highlight-color": "#38bdf8", "hillshade-accent-color": "#0f172a" },
        }, firstSymbolId);
      }
    } catch {}

    const geoSources: Array<[string, FeatureCollection]> = [
      ["ds-parks", (cur.parks ?? EMPTY_FC) as FeatureCollection],
      ["ds-zones", (cur.zones ?? EMPTY_FC) as FeatureCollection],
      ["ds-drains", (cur.drains ?? EMPTY_FC) as FeatureCollection],
      ["ds-flow-beds", buildFlowBedsFC(cur.flowPaths)],
      ["ds-flow-pulses", buildFlowPulsesFC(cur.flowPaths, 0)],
      ["ds-underpasses", (cur.underpasses ?? EMPTY_FC) as FeatureCollection],
      ["ds-incidents", (cur.incidents ?? EMPTY_FC) as FeatureCollection],
      ["ds-micro-drains", (cur.microDrains ?? EMPTY_FC) as FeatureCollection],
      ["ds-sel-lines", EMPTY_FC],
      ["ds-sel-pts", EMPTY_FC],
    ];
    for (const [id, data] of geoSources) {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (!existing) {
        map.addSource(id, { type: "geojson", data });
      } else if (id !== "ds-sel-lines" && id !== "ds-sel-pts" && id !== "ds-flow-pulses") {
        existing.setData(data);
      }
    }

    const addSafe = (layer: maplibregl.LayerSpecification, before?: string) => {
      if (!map.getLayer(layer.id)) map.addLayer(layer, before);
    };

    addSafe({ id: "ds-parks-fill", type: "fill", source: "ds-parks", paint: { "fill-color": "#10b981", "fill-opacity": 0.2 } }, firstSymbolId);
    addSafe({ id: "ds-parks-outline", type: "line", source: "ds-parks", paint: { "line-color": "#34d399", "line-width": 1.1, "line-opacity": 0.55 } }, firstSymbolId);
    addSafe({
      id: "ds-zones-fill", type: "fill", source: "ds-zones",
      paint: { "fill-color": ["interpolate", ["linear"], ["coalesce", ["get", "est_ponding_cm"], 20], 6, "#0ea5e9", 18, "#2563eb", 30, "#f59e0b", 42, "#f43f5e"], "fill-opacity": 0.56 },
    }, firstSymbolId);
    addSafe({
      id: "ds-zones-feather", type: "line", source: "ds-zones",
      paint: { "line-color": ["match", ["get", "risk_tier"], "Critical", "#fb7185", "High", "#fbbf24", "Moderate", "#38bdf8", "#34d399"], "line-width": 1.75, "line-blur": 0.4, "line-opacity": 0.88 },
    }, firstSymbolId);
    addSafe({ id: "ds-drains-glow", type: "line", source: "ds-drains", paint: { "line-color": "#0284c7", "line-width": 3.0, "line-opacity": 0.16, "line-blur": 2.0 } }, firstSymbolId);
    addSafe({ id: "ds-drains-core", type: "line", source: "ds-drains", paint: { "line-color": "#38bdf8", "line-width": 1.25, "line-opacity": 0.78 } }, firstSymbolId);
    addSafe({
      id: "ds-flow-beds-line", type: "line", source: "ds-flow-beds",
      paint: { "line-color": ["match", ["get", "kind"], "road", "#38bdf8", "drain", "#7dd3fc", "#0ea5e9"], "line-dasharray": [2.2, 2.4], "line-width": ["match", ["get", "kind"], "road", 1.8, 1.3], "line-opacity": ["match", ["get", "kind"], "road", 0.55, 0.38] },
    });
    addSafe({
      id: "ds-flow-pulses-glow", type: "line", source: "ds-flow-pulses", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["match", ["get", "kind"], "road", "#0284c7", "drain", "#38bdf8", "#7dd3fc"], "line-width": ["match", ["get", "kind"], "road", 5.2, 4.2], "line-opacity": 0.36, "line-blur": 2.2 },
    });
    addSafe({
      id: "ds-flow-pulses-core", type: "line", source: "ds-flow-pulses", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#bae6fd", "line-width": ["match", ["get", "kind"], "road", 1.6, 1.2], "line-opacity": 0.72 },
    });

    try {
      if (!map.getSource("openfreemap")) map.addSource("openfreemap", { type: "vector", url: "https://tiles.openfreemap.org/planet" });
      addSafe({
        id: "drainscope-3d-buildings", source: "openfreemap", "source-layer": "building", type: "fill-extrusion", minzoom: 12,
        paint: {
          "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "render_height"], 10], 0, "#151f2e", 18, "#1e293b", 40, "#334155", 70, "#475569"],
          "fill-extrusion-height": ["coalesce", ["get", "render_height"], 12],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.32, "fill-extrusion-vertical-gradient": true,
        },
      }, firstSymbolId);
    } catch {}

    addSafe({
      id: "ds-zones-selected-fill", type: "fill", source: "ds-zones",
      filter: ["==", ["get", "zone_id"], "__none__"],
      paint: { "fill-color": "#5bb4f8", "fill-opacity": 0.36 },
    });
    addSafe({
      id: "ds-zones-selected-glow", type: "line", source: "ds-zones",
      filter: ["==", ["get", "zone_id"], "__none__"],
      paint: { "line-color": "#38bdf8", "line-width": 7.0, "line-blur": 3.5, "line-opacity": 0.75 },
    });
    addSafe({
      id: "ds-zones-selected-outline", type: "line", source: "ds-zones",
      filter: ["==", ["get", "zone_id"], "__none__"],
      paint: { "line-color": "#ffffff", "line-width": 2.6, "line-opacity": 0.98 },
    });

    addSafe({
      id: "ds-underpasses-pts", type: "circle", source: "ds-underpasses",
      layout: { visibility: cur.showUnderpasses ? "visible" : "none" },
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 2.8, 16, 6], "circle-color": "#fb7185", "circle-opacity": 0.22, "circle-stroke-width": 1.6, "circle-stroke-color": "#fb7185" },
    });
    addSafe({
      id: "ds-incidents-pts", type: "circle", source: "ds-incidents",
      paint: { "circle-radius": ["interpolate", ["linear"], ["zoom"], 11, 3.2, 16, 6.5], "circle-color": "#fbbf24", "circle-stroke-width": 1.5, "circle-stroke-color": "#06090F" },
    });
    addSafe({
      id: "ds-micro-drains-pts", type: "circle", source: "ds-micro-drains",
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 4.5, 16, 8],
        "circle-color": ["match", ["get", "condition"], "blocked", "#f43f5e", "silted", "#f59e0b", "#10b981"],
        "circle-stroke-width": 2, "circle-stroke-color": "#0E1116",
      },
    });
    addSafe({ id: "ds-sel-lines-layer", type: "line", source: "ds-sel-lines", paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-dasharray": [2, 1.5] } });
    addSafe({ id: "ds-sel-pts-layer", type: "circle", source: "ds-sel-pts", paint: { "circle-radius": 6.5, "circle-color": ["get", "color"], "circle-stroke-width": 2, "circle-stroke-color": "#080b10" } });
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: resolveBasemapStyle(basemapInitRef.current),
      center: [77.232, 28.562],
      zoom: 13.5,
      maxZoom: 17,
      pitch: liveRef.current.is3D ? 40 : 0,
      bearing: liveRef.current.is3D ? -20 : 0,
      maxPitch: 75,
      antialias: true,
      attributionControl: { compact: true, customAttribution: "Copernicus GLO-30" },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.on("style.load", () => { installNative3DLayers(map); setStyleVersion((v) => v + 1); });

    let activePopup: maplibregl.Popup | null = null;
    const closePopup = () => { activePopup?.remove(); activePopup = null; };
    const queryPriority = (pt: maplibregl.Point, pad: number) => {
      const box: [[number, number], [number, number]] = [[pt.x - pad, pt.y - pad], [pt.x + pad, pt.y + pad]];
      for (const layerId of ["ds-micro-drains-pts", "ds-incidents-pts", "ds-underpasses-pts"] as const) {
        if (map.getLayer(layerId) && map.getLayoutProperty(layerId, "visibility") !== "none") {
          const hits = map.queryRenderedFeatures(box, { layers: [layerId] });
          if (hits.length > 0) return { layerId, feature: hits[0] };
        }
      }
      if (map.getLayer("ds-zones-fill") && map.getLayoutProperty("ds-zones-fill", "visibility") !== "none") {
        const zHits = map.queryRenderedFeatures(pt, { layers: ["ds-zones-fill"] });
        if (zHits.length > 0) return { layerId: "ds-zones-fill" as const, feature: zHits[0] };
      }
      return null;
    };

    const showPopup = (lngLat: maplibregl.LngLatLike, title: string, accent: string, sub: string) => {
      closePopup();
      activePopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "260px", className: "ds-map-popup" })
        .setLngLat(lngLat)
        .setHTML(`<div style="background:#111925;color:#E5E7EB;padding:8px 24px 8px 10px;border-radius:6px;font-size:11px;line-height:1.4;border:1px solid #263445;"><div style="font-weight:700;color:${accent};">${title}</div><div style="color:#94A3B8;margin-top:2px;">${sub}</div></div>`)
        .addTo(map);
    };

    map.on("click", (e) => {
      setHoverInfo(null);
      const hit = queryPriority(e.point, 16);
      if (!hit) return closePopup();
      const p = (hit.feature.properties ?? {}) as Record<string, unknown>;
      if (hit.layerId === "ds-micro-drains-pts") {
        closePopup();
        const full = typeof p.id === "string" ? microDrainsByIdRef.current.get(p.id) : undefined;
        if (full) liveRef.current.onSelectMicroDrain?.(full);
      } else if (hit.layerId === "ds-incidents-pts") {
        showPopup(e.lngLat, String(p.name || p.location || "Historical Waterlogging Incident"), "#FBBF24", `Source: ${String(p.source || "Public Monsoon Record")}${p.date ? ` · ${String(p.date)}` : ""}`);
      } else if (hit.layerId === "ds-underpasses-pts") {
        showPopup(e.lngLat, String(p.name || "Sunken Road Underpass / DEM Dip"), "#FB7185", "Road Underpass / Low-Lying Dip (OSM / DEM)");
      } else if (hit.layerId === "ds-zones-fill") {
        closePopup();
        const full = typeof p.zone_id === "string" ? zonesByIdRef.current.get(p.zone_id) : undefined;
        if (full) liveRef.current.onSelectZone(full);
      }
    });

    map.on("mousemove", (e) => {
      const hit = queryPriority(e.point, 10);
      map.getCanvas().style.cursor = hit ? "pointer" : "";
      if (hit?.layerId === "ds-zones-fill" && typeof hit.feature.properties?.zone_id === "string") {
        const full = zonesByIdRef.current.get(hit.feature.properties.zone_id);
        if (full) return setHoverInfo({ x: e.point.x, y: e.point.y, zone: full });
      }
      setHoverInfo(null);
    });

    for (const ev of ["dragstart", "zoomstart"] as const) map.on(ev, () => setHoverInfo(null));
    map.getCanvas().addEventListener("mouseleave", () => setHoverInfo(null));
    mapRef.current = map;

    const ro = new ResizeObserver(() => { try { map.resize(); } catch {} });
    if (containerRef.current) ro.observe(containerRef.current);
    const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape") closePopup(); };
    window.addEventListener("keydown", onEsc);
    return () => {
      ro.disconnect();
      window.removeEventListener("keydown", onEsc);
      if (overlayRef.current) {
        try { map.removeControl(overlayRef.current as unknown as maplibregl.IControl); } catch {}
        overlayRef.current = null;
      }
      mapRef.current = null;
      map.remove();
    };
  }, []);

  useEffect(() => {
    if (!mapRef.current || basemap === basemapInitRef.current) return;
    basemapInitRef.current = basemap;
    // Pass 13 (fix 2): diff: false forces a full style reload so style.load
    // re-fires and installNative3DLayers re-attaches the flood layers.
    mapRef.current.setStyle(resolveBasemapStyle(basemap), { diff: false });
  }, [basemap]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    const use3DTerrain = is3D && displayMode === "contours";
    map.stop();
    try {
      if (map.getSource("aws-terrarium-terrain")) {
        const has = Boolean(map.getTerrain());
        if (use3DTerrain && !has) map.setTerrain(null);
        else if (!use3DTerrain && has) map.setTerrain(null);
      }
    } catch { map.setTerrain(null); }
    const targetPitch = is3D ? 40 : 0;
    if (Math.abs(map.getPitch() - targetPitch) > 1) map.easeTo({ pitch: targetPitch, bearing: is3D ? -20 : 0, duration: 650 });
  }, [styleVersion, is3D, displayMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    if (!map.getLayer("ds-zones-fill")) {
      try { installNative3DLayers(map); } catch {}
    }
    const showContours = displayMode === "contours";
    const visMap: Record<string, boolean> = {
      "terrain-hillshade": is3D && showContours && basemap === "dark",
      "drainscope-3d-buildings": is3D,
      "ds-zones-fill": showContours,
      "ds-zones-feather": showContours,
      "ds-zones-selected-fill": showContours,
      "ds-zones-selected-glow": showContours,
      "ds-zones-selected-outline": showContours,
      "ds-drains-glow": showDrains,
      "ds-drains-core": showDrains,
      "ds-parks-fill": showParks,
      "ds-parks-outline": showParks,
      "ds-incidents-pts": showIncidents,
      "ds-underpasses-pts": showUnderpasses,
      "ds-micro-drains-pts": showMicroDrains,
      "ds-flow-beds-line": showFlow,
      "ds-flow-pulses-glow": showFlow,
      "ds-flow-pulses-core": showFlow,
    };
    for (const [id, vis] of Object.entries(visMap)) {
      if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", vis ? "visible" : "none");
    }
    const isInitialOrPeak = stormMinute <= 0 || stormMinute >= 59;
    const displayProgress = stormMinute <= 0 ? 1.0 : stormProgress;
    const activeDepthExpr = ["*", ["coalesce", ["get", "est_ponding_cm"], 20], displayProgress];
    const onsetThreshold = 8 + (1 - displayProgress) * 34;
    const stormFilter: maplibregl.FilterSpecification | null = isInitialOrPeak
      ? null
      : [
          "any",
          [">=", ["coalesce", ["get", "est_ponding_cm"], 0], onsetThreshold],
          ["==", ["get", "zone_id"], selectedZoneId ?? "__none__"],
        ];

    if (map.getLayer("ds-zones-fill")) {
      map.setFilter("ds-zones-fill", stormFilter);
      map.setPaintProperty("ds-zones-fill", "fill-color", [
        "interpolate", ["linear"], activeDepthExpr,
        6, "#0ea5e9", 18, "#2563eb", 30, "#f59e0b", 42, "#f43f5e",
      ]);
      map.setPaintProperty("ds-zones-fill", "fill-opacity", Math.max(0.32, Math.min(0.78, contourOpacity * 0.74)));
    }
    if (map.getLayer("ds-zones-feather")) {
      map.setFilter("ds-zones-feather", stormFilter);
      map.setPaintProperty("ds-zones-feather", "line-opacity", Math.max(0.38, Math.min(0.95, contourOpacity * 0.95)));
    }
    const selFilter: maplibregl.FilterSpecification = ["==", ["get", "zone_id"], selectedZoneId ?? "__none__"];
    if (map.getLayer("ds-zones-selected-fill")) map.setFilter("ds-zones-selected-fill", selFilter);
    if (map.getLayer("ds-zones-selected-glow")) map.setFilter("ds-zones-selected-glow", selFilter);
    if (map.getLayer("ds-zones-selected-outline")) map.setFilter("ds-zones-selected-outline", selFilter);
  }, [styleVersion, is3D, displayMode, basemap, showDrains, showParks, showIncidents, showUnderpasses, showMicroDrains, showFlow, contourOpacity, stormProgress, stormMinute, selectedZoneId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    if (!map.getSource("ds-zones")) {
      try { installNative3DLayers(map); } catch {}
    }
    const updates: Array<[string, FeatureCollection]> = [
      ["ds-zones", (zones ?? EMPTY_FC) as FeatureCollection],
      ["ds-drains", (drains ?? EMPTY_FC) as FeatureCollection],
      ["ds-parks", (parks ?? EMPTY_FC) as FeatureCollection],
      ["ds-underpasses", (underpasses ?? EMPTY_FC) as FeatureCollection],
      ["ds-incidents", (incidents ?? EMPTY_FC) as FeatureCollection],
      ["ds-micro-drains", (microDrains ?? EMPTY_FC) as FeatureCollection],
      ["ds-flow-beds", buildFlowBedsFC(flowPaths)],
      ["ds-flow-pulses", buildFlowPulsesFC(flowPaths, 0)],
    ];
    for (const [id, data] of updates) (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }, [styleVersion, zones, drains, parks, underpasses, incidents, microDrains, flowPaths]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    const { lines, points } = buildSelectionOverlay(selectedZone, stormMinute <= 0 ? 1.0 : stormProgress);
    (map.getSource("ds-sel-lines") as GeoJSONSource | undefined)?.setData(showFlow ? lines : (EMPTY_FC as FeatureCollection<LineString>));
    (map.getSource("ds-sel-pts") as GeoJSONSource | undefined)?.setData(points);
  }, [styleVersion, selectedZone, stormProgress, stormMinute, showFlow]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !showFlow || flowPaths.length === 0 || styleVersion === 0) return;
    let phase = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      const src = map.getSource("ds-flow-pulses") as GeoJSONSource | undefined;
      if (!src) return;
      phase = (phase + 0.032) % 1.0;
      src.setData(buildFlowPulsesFC(flowPaths, phase));
    }, 100);
    return () => window.clearInterval(timer);
  }, [styleVersion, showFlow, flowPaths]);

  useEffect(() => {
    const map = mapRef.current;
    const z = liveRef.current.selectedZone;
    if (!map) return;
    if (selectedZoneId && z?.bbox) {
      let [minLng, minLat, maxLng, maxLat] = z.bbox;
      for (const pt of [z.nearest_drain_coord, z.nearest_park_m <= 450 ? z.nearest_park_coord : null]) {
        if (pt) { minLng = Math.min(minLng, pt[0]); maxLng = Math.max(maxLng, pt[0]); minLat = Math.min(minLat, pt[1]); maxLat = Math.max(maxLat, pt[1]); }
      }
      map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: { top: 64, bottom: 64, left: 64, right: 64 }, maxZoom: 14.5, pitch: liveRef.current.is3D ? 40 : 0, duration: 750 });
    } else if (!selectedZoneId && !flyTarget) {
      map.flyTo({ center: [77.232, 28.562], zoom: 13.5, pitch: liveRef.current.is3D ? 40 : 0, bearing: liveRef.current.is3D ? -20 : 0, duration: 800 });
    }
  }, [selectedZoneId, flyTarget]);

  useEffect(() => {
    if (mapRef.current && flyTarget) {
      mapRef.current.flyTo({ center: [flyTarget.lng, flyTarget.lat], zoom: flyTarget.zoom, pitch: liveRef.current.is3D ? 40 : 0, duration: 850 });
    }
  }, [flyTarget]);

  const deckLayers = useMemo<Layer[]>(() => {
    if (displayMode !== "h3" || hexes.length === 0) return [];
    return [new H3HexagonLayer<HexFeature>({
      id: "barapullah-h3-unsmoothed-layer", data: hexes, extruded: is3D, elevationScale: is3D ? 45 * stormProgress : 0,
      getElevation: (d) => d[metric], filled: true, stroked: true, lineWidthMinPixels: 0.75,
      getHexagon: (d) => d.h3_id, getFillColor: (d) => hexFillColor(d[metric], contourOpacity), getLineColor: [255, 255, 255, 24],
      updateTriggers: { getFillColor: [metric, contourOpacity], getElevation: [metric, is3D, stormProgress] },
    })];
  }, [displayMode, hexes, is3D, metric, contourOpacity, stormProgress]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (displayMode === "h3") {
      if (!overlayRef.current) {
        const ov = new MapboxOverlay({ interleaved: false, layers: deckLayers });
        map.addControl(ov as unknown as maplibregl.IControl);
        overlayRef.current = ov;
      } else {
        overlayRef.current.setProps({ layers: deckLayers });
      }
    } else if (overlayRef.current) {
      try { map.removeControl(overlayRef.current as unknown as maplibregl.IControl); } catch {}
      overlayRef.current = null;
      setStyleVersion((v) => v + 1);
    }
  }, [displayMode, deckLayers]);

  return (
    <div className={`relative h-full w-full ${(rightPanelOpen || Boolean(selectedZone)) ? "[&_.maplibregl-ctrl-bottom-right]:mr-[332px] xl:[&_.maplibregl-ctrl-bottom-right]:mr-[392px]" : ""}`}>
      <div ref={containerRef} className="h-full w-full" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-[#06090F]/75 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#06090F]/65 to-transparent" />
      {hoverInfo && displayMode === "contours" && (
        <div style={{ left: Math.min(hoverInfo.x + 14, 480), top: Math.max(16, hoverInfo.y + 14) }} className="pointer-events-auto absolute z-30 max-w-xs rounded-md border border-[#263445] bg-[#111925]/95 px-3 py-2 text-xs shadow-xl backdrop-blur-md">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-white">
              {hoverInfo.zone.risk_tier} Flood Risk · <span className="font-mono text-[#22C5E5]">{hoverInfo.zone.zone_id}</span>
            </p>
            <button type="button" aria-label="Close zone tooltip" onClick={() => setHoverInfo(null)} className="rounded px-1 text-[11px] leading-none text-[#94A3B8] hover:bg-[#151D29] hover:text-white">×</button>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-300">{hoverInfo.zone.diagnosis_headline}</p>
          <p className="mt-1 font-mono text-[10px] tabular-nums text-slate-400">
            1-hr Peak ~{hoverInfo.zone.est_ponding_cm} cm{stormMinute > 0 && stormMinute < 60 ? ` (T+${Math.round(stormMinute)}m: ~${Math.round(hoverInfo.zone.est_ponding_cm * stormProgress)} cm)` : ""} · {hoverInfo.zone.rain_to_flood_mm >= 150 ? "High-WSI onset >150 mm/hr" : `Floods at ≥${hoverInfo.zone.rain_to_flood_mm} mm/hr`}
          </p>
        </div>
      )}
    </div>
  );
}
