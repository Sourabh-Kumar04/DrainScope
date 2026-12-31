"use client";

import { useCatchment } from "@/lib/catchment-context";

import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl, { type GeoJSONSource, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { Layer } from "@deck.gl/core";
import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import type {
  BasemapMode, DisplayMode, FlowPathItem, GenericFeatureCollection, HexFeature,
  LandmarkTarget, MetricMode, MicroDrainProperties, ZoneFeatureCollection, ZoneProperties,
} from "@/lib/types";

interface CatchmentMapProps {
  boundary?: GenericFeatureCollection | null;
  defaultCenter?: [number, number];
  defaultZoom?: number;
  defaultBbox?: [number, number, number, number];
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
  h3DataLoading?: boolean;
  h3DataError?: string | null;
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
  sarMask?: GenericFeatureCollection | null;
  showSarMask?: boolean;
  showMicroDrains: boolean;
  selectedZone: ZoneProperties | null;
  rightPanelOpen?: boolean;
  flyTarget: LandmarkTarget | null;
  inspectPoint?: { lng: number; lat: number } | null;
  onInspectLocation?: (lng: number, lat: number) => void;
  onViewportChange?: (bbox: [number, number, number, number], zoom: number) => void;
  onSelectZone: (zone: ZoneProperties) => void;
  onSelectMicroDrain?: (drain: MicroDrainProperties) => void;
}

const EMPTY_FC: FeatureCollection = { type: "FeatureCollection", features: [] };

type DeckRuntime = {
  MapboxOverlay: typeof import("@deck.gl/mapbox").MapboxOverlay;
  H3HexagonLayer: typeof import("@deck.gl/geo-layers").H3HexagonLayer;
};
type MapboxOverlayInstance = InstanceType<DeckRuntime["MapboxOverlay"]>;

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
  if (mode === "terrain") {
    return {
      version: 8,
      sources: {
        esri_topo: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "Tiles &copy; Esri — Topographic &amp; Relief",
        },
      },
      layers: [{ id: "esri-topo-layer", type: "raster", source: "esri_topo" }],
    };
  }
  if (mode === "voyager") {
    return {
      version: 8,
      sources: {
        esri_streets: {
          type: "raster",
          tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"],
          tileSize: 256,
          attribution: "Tiles &copy; Esri — Street &amp; Urban Atlas",
        },
      },
      layers: [{ id: "esri-streets-layer", type: "raster", source: "esri_streets" }],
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
  const { activeCatchment } = useCatchment();
  const {
    boundary = null, defaultCenter, defaultZoom, defaultBbox,
    zones, hexes, drains, parks, underpasses, incidents, microDrains, flowPaths,
    metric, displayMode, h3DataLoading = false, h3DataError = null,
    basemap, is3D, showFlow, stormMinute, contourOpacity,
    showDrains, showParks, showIncidents, showUnderpasses = false, showMicroDrains, sarMask = null, showSarMask = false,
    selectedZone, rightPanelOpen = false, flyTarget,
    inspectPoint = null, onInspectLocation, onViewportChange,
    onSelectZone, onSelectMicroDrain,
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlayInstance | null>(null);
  const basemapInitRef = useRef<BasemapMode>(basemap);
  const hasCenteredRef = useRef(false);
  const [styleVersion, setStyleVersion] = useState(0);
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; zone: ZoneProperties; elevM?: number | null } | null>(null);
  const [cursorElevM, setCursorElevM] = useState<number | null>(null);
  const [deckRuntime, setDeckRuntime] = useState<DeckRuntime | null>(null);
  const [deckLoadError, setDeckLoadError] = useState<string | null>(null);
  const [deckLoadAttempt, setDeckLoadAttempt] = useState(0);

  const liveRef = useRef({
    boundary, basemap, defaultCenter, defaultZoom, defaultBbox, is3D, zones, drains, parks, underpasses, showUnderpasses, sarMask, showSarMask, incidents, microDrains,
    flowPaths, selectedZone, onSelectZone, onSelectMicroDrain, onInspectLocation, onViewportChange,
  });
  liveRef.current = {
    boundary, basemap, defaultCenter, defaultZoom, defaultBbox, is3D, zones, drains, parks, underpasses, showUnderpasses, sarMask, showSarMask, incidents, microDrains,
    flowPaths, selectedZone, onSelectZone, onSelectMicroDrain, onInspectLocation, onViewportChange,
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
    const layers = map.getStyle()?.layers ?? [];
    const firstSymbolId = layers.find((l) => l.type === "symbol")?.id;
    const waterLayerId = layers.find((l) => l.id === "water" || l.id === "waterway" || l.id.startsWith("water"))?.id;
    const cur = liveRef.current;
    const isLightBasemap = cur.basemap === "voyager" || cur.basemap === "terrain";

    try {
      map.setLight({
        anchor: "viewport",
        color: isLightBasemap ? "#ffffff" : "#f0f9ff",
        intensity: isLightBasemap ? 0.65 : 0.95,
        position: [1.35, 215, 32],
      });
    } catch { /* best-effort MapLibre lifecycle guard */ }
    try {
      (map as unknown as { setSky?: (s: Record<string, unknown>) => void }).setSky?.(
        isLightBasemap
          ? {
              "sky-color": "#93c5fd", "sky-horizon-blend": 0.25, "horizon-color": "#e2e8f0",
              "horizon-fog-blend": 0.0, "fog-color": "#e2e8f0", "fog-ground-blend": 0.0,
            }
          : {
              "sky-color": "#060d18", "sky-horizon-blend": 0.35, "horizon-color": "#0b1424",
              "horizon-fog-blend": 0.15, "fog-color": "#070c16", "fog-ground-blend": 0.08,
            },
      );
    } catch { /* best-effort MapLibre lifecycle guard */ }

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
          paint: isLightBasemap
            ? {
                "hillshade-exaggeration": 0.42,
                "hillshade-illumination-anchor": "viewport",
                "hillshade-shadow-color": "#1e293b",
                "hillshade-highlight-color": "#ffffff",
                "hillshade-accent-color": "#64748b",
              }
            : {
                "hillshade-exaggeration": 1.0,
                "hillshade-illumination-anchor": "viewport",
                "hillshade-shadow-color": "#02050a",
                "hillshade-highlight-color": "#38bdf8",
                "hillshade-accent-color": "#1e3a5f",
              },
        }, waterLayerId ?? firstSymbolId);
      }
    } catch { /* best-effort MapLibre lifecycle guard */ }

    const geoSources: Array<[string, FeatureCollection]> = [
      ["ds-parks", (cur.parks ?? EMPTY_FC) as FeatureCollection],
      ["ds-boundary", (cur.boundary ?? EMPTY_FC) as FeatureCollection],
      ["ds-zones", (cur.zones ?? EMPTY_FC) as FeatureCollection],
      ["ds-drains", (cur.drains ?? EMPTY_FC) as FeatureCollection],
      ["ds-flow-beds", buildFlowBedsFC(cur.flowPaths)],
      ["ds-underpasses", (cur.underpasses ?? EMPTY_FC) as FeatureCollection],
      ["ds-incidents", (cur.incidents ?? EMPTY_FC) as FeatureCollection],
      ["ds-micro-drains", (cur.microDrains ?? EMPTY_FC) as FeatureCollection],
      ["ds-sar-mask", (cur.sarMask ?? EMPTY_FC) as FeatureCollection],
      ["ds-sel-lines", EMPTY_FC],
      ["ds-sel-pts", EMPTY_FC],
      ["ds-inspect-pts", EMPTY_FC],
    ];
    for (const [id, data] of geoSources) {
      const existing = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (!existing) {
        map.addSource(id, { type: "geojson", data });
      } else if (id !== "ds-sel-lines" && id !== "ds-sel-pts") {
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
      paint: { "fill-color": ["interpolate", ["linear"], ["coalesce", ["get", "est_ponding_cm"], 20], 6, "#2dd4bf", 16, "#0ea5e9", 28, "#f59e0b", 40, "#f43f5e"], "fill-opacity": 0.56 },
    }, firstSymbolId);
    addSafe({
      id: "ds-zones-extrusion", type: "fill-extrusion", source: "ds-zones",
      paint: {
        "fill-extrusion-color": ["interpolate", ["linear"], ["coalesce", ["get", "est_ponding_cm"], 20], 6, "#2dd4bf", 16, "#0ea5e9", 28, "#f59e0b", 40, "#f43f5e"],
        "fill-extrusion-height": ["+", 18, ["*", ["coalesce", ["get", "est_ponding_cm"], 18], 2.6]],
        "fill-extrusion-base": 0,
        "fill-extrusion-opacity": 0.76,
        "fill-extrusion-vertical-gradient": true,
      },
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
      id: "ds-flow-pulses-glow", type: "line", source: "ds-flow-beds", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": ["match", ["get", "kind"], "road", "#0284c7", "drain", "#38bdf8", "#7dd3fc"], "line-width": ["match", ["get", "kind"], "road", 5.2, 4.2], "line-opacity": 0.36, "line-blur": 2.2 },
    });
    addSafe({
      id: "ds-flow-pulses-core", type: "line", source: "ds-flow-beds", layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#bae6fd", "line-width": ["match", ["get", "kind"], "road", 1.6, 1.2], "line-opacity": 0.72 },
    });

    try {
      const hasProtomaps = Boolean(map.getSource("protomaps"));
      if (!hasProtomaps && !map.getSource("openfreemap")) {
        map.addSource("openfreemap", { type: "vector", url: "https://tiles.openfreemap.org/planet" });
      }
      addSafe({
        id: "drainscope-3d-buildings",
        source: hasProtomaps ? "protomaps" : "openfreemap",
        "source-layer": hasProtomaps ? "buildings" : "building",
        type: "fill-extrusion",
        minzoom: 12.2,
        paint: {
          "fill-extrusion-color": isLightBasemap
            ? [
                "interpolate", ["linear"],
                ["coalesce", ["get", "height"], ["get", "render_height"], 14],
                0, "#94a3b8",
                16, "#64748b",
                36, "#475569",
                70, "#1e293b",
              ]
            : [
                "interpolate", ["linear"],
                ["coalesce", ["get", "height"], ["get", "render_height"], 14],
                0, "#1c2b45",
                16, "#294066",
                36, "#3b5b8c",
                70, "#60a5fa",
              ],
          "fill-extrusion-height": ["*", ["coalesce", ["get", "height"], ["get", "render_height"], 12], 1.8],
          "fill-extrusion-base": ["coalesce", ["get", "min_height"], ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": isLightBasemap ? 0.68 : 0.78,
          "fill-extrusion-vertical-gradient": true,
        },
      }, firstSymbolId);
    } catch { /* best-effort MapLibre lifecycle guard */ }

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
        "circle-color": ["match", ["get", "condition"], "blocked", "#f43f5e", "silted", "#f59e0b", "needs_review", "#94a3b8", "#10b981"],
        "circle-stroke-width": 2, "circle-stroke-color": "#0E1116",
      },
    });
    addSafe({ id: "ds-sar-mask-fill", type: "fill", source: "ds-sar-mask", layout: { visibility: cur.showSarMask ? "visible" : "none" }, paint: { "fill-color": "#6366F1", "fill-opacity": 0.28 } });
    addSafe({ id: "ds-sar-mask-line", type: "line", source: "ds-sar-mask", layout: { visibility: cur.showSarMask ? "visible" : "none" }, paint: { "line-color": "#818CF8", "line-width": 1.5, "line-dasharray": [3, 2] } });
    addSafe({ id: "ds-sel-lines-layer", type: "line", source: "ds-sel-lines", paint: { "line-color": ["get", "color"], "line-width": 2.5, "line-dasharray": [2, 1.5] } });
    addSafe({ id: "ds-sel-pts-layer", type: "circle", source: "ds-sel-pts", paint: { "circle-radius": 6.5, "circle-color": ["get", "color"], "circle-stroke-width": 2, "circle-stroke-color": "#080b10" } });
    addSafe({
      id: "ds-inspect-pts-glow", type: "circle", source: "ds-inspect-pts",
      paint: { "circle-radius": 14, "circle-color": "#5BB4F8", "circle-opacity": 0.18, "circle-blur": 1.2 },
    });
    addSafe({
      id: "ds-inspect-pts-layer", type: "circle", source: "ds-inspect-pts",
      paint: { "circle-radius": 6, "circle-color": "#F8FAFC", "circle-stroke-width": 2.5, "circle-stroke-color": "#5BB4F8" },
    });
  };

  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: resolveBasemapStyle(basemapInitRef.current),
      center: liveRef.current.defaultCenter ?? [77.2248, 28.625],
      zoom: liveRef.current.defaultZoom ?? 13.4,
      minZoom: 8.5,
      maxZoom: 17,
      pitch: liveRef.current.is3D ? 56 : 0,
      bearing: liveRef.current.is3D ? -24 : 0,
      maxPitch: 75,
      antialias: true,
      attributionControl: { compact: true, customAttribution: "Elevation: AWS Terrarium tiles" },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "bottom-right");
    map.on("style.load", () => { installNative3DLayers(map); setStyleVersion((v) => v + 1); });
    map.on("load", () => {
      const b = map.getBounds();
      if (b) {
        liveRef.current.onViewportChange?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom());
      }
    });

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
      for (const layerId of ["ds-zones-extrusion", "ds-zones-fill"] as const) {
        if (map.getLayer(layerId) && map.getLayoutProperty(layerId, "visibility") !== "none") {
          const zHits = map.queryRenderedFeatures(pt, { layers: [layerId] });
          if (zHits.length > 0) return { layerId, feature: zHits[0] };
        }
      }
      return null;
    };

    const showPopup = (
      lngLat: maplibregl.LngLatLike,
      title: string,
      accent: string,
      sub: string,
      evidence?: { imageUrl?: string; imageCredit?: string; sourceUrl?: string },
    ) => {
      closePopup();
      const content = document.createElement("div");
      content.style.cssText = "background:rgba(7,11,18,0.94);backdrop-filter:blur(12px);color:#E5E7EB;padding:10px 26px 10px 12px;border-radius:12px;font-size:11px;line-height:1.45;border:1px solid rgba(255,255,255,0.12);box-shadow:0 16px 40px rgba(0,0,0,0.7);";
      const heading = document.createElement("div");
      heading.style.cssText = `font-weight:700;color:${accent};`;
      heading.textContent = title;
      const detail = document.createElement("div");
      detail.style.cssText = "color:#94A3B8;margin-top:2px;";
      detail.textContent = sub;
      content.append(heading, detail);
      if (evidence?.imageUrl?.startsWith("https://")) {
        const image = document.createElement("img");
        image.src = evidence.imageUrl;
        image.alt = `Approved flood evidence at ${title}`;
        image.referrerPolicy = "no-referrer";
        image.loading = "lazy";
        image.style.cssText = "display:block;max-height:150px;max-width:230px;object-fit:cover;border-radius:4px;margin-top:7px;";
        content.append(image);
        if (evidence.imageCredit) {
          const credit = document.createElement("div");
          credit.style.cssText = "color:#94A3B8;font-size:10px;margin-top:3px;";
          credit.textContent = `Photo: ${evidence.imageCredit}`;
          content.append(credit);
        }
        if (evidence.sourceUrl?.startsWith("https://")) {
          const source = document.createElement("a");
          source.href = evidence.sourceUrl;
          source.target = "_blank";
          source.rel = "noreferrer";
          source.textContent = "Open source report";
          source.style.cssText = "display:inline-block;color:#7DD3FC;font-size:10px;margin-top:4px;";
          content.append(source);
        }
      }
      activePopup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "260px", className: "ds-map-popup" })
        .setLngLat(lngLat)
        .setDOMContent(content)
        .addTo(map);
    };

    let vpTimer: ReturnType<typeof setTimeout> | null = null;
    map.on("moveend", () => {
      if (vpTimer) clearTimeout(vpTimer);
      vpTimer = setTimeout(() => {
        const b = map.getBounds();
        if (!b) return;
        liveRef.current.onViewportChange?.([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], map.getZoom());
      }, 280);
    });

    map.on("click", (e) => {
      setHoverInfo(null);
      // Click-anywhere inspection: every map click (feature or bare terrain) opens
      // the location inspector drawer for the picked WGS84 coordinate.
      liveRef.current.onInspectLocation?.(e.lngLat.lng, e.lngLat.lat);
      const hit = queryPriority(e.point, 16);
      if (!hit) return closePopup();
      const p = (hit.feature.properties ?? {}) as Record<string, unknown>;
      if (hit.layerId === "ds-micro-drains-pts") {
        closePopup();
        const full = typeof p.id === "string" ? microDrainsByIdRef.current.get(p.id) : undefined;
        if (full) liveRef.current.onSelectMicroDrain?.(full);
      } else if (hit.layerId === "ds-incidents-pts") {
        const reported = typeof p.reported_at_utc === "string"
          ? ` · Reported ${p.reported_at_utc.slice(0, 10)}`
          : "";
        const observedAt = typeof p.observed_at_utc === "string"
          ? ` · Observed ${new Date(p.observed_at_utc).toLocaleString()}`
          : "";
        const observed = !reported && p.date ? ` · ${String(p.date)}` : "";
        const sourceReference = typeof p.source_reference === "string" && p.source_reference
          ? ` · Reference: ${p.source_reference}`
          : "";
        showPopup(
          e.lngLat,
          String(p.name || p.location || "Historical Waterlogging Incident"),
          "#FBBF24",
          `Source: ${String(p.source || "Public Monsoon Record")}${observedAt}${reported || observed}${sourceReference}`,
          {
            imageUrl: typeof p.image_url === "string" ? p.image_url : undefined,
            imageCredit: typeof p.image_credit === "string" ? p.image_credit : undefined,
            sourceUrl: typeof p.source_reference === "string" ? p.source_reference : undefined,
          },
        );
      } else if (hit.layerId === "ds-underpasses-pts") {
        showPopup(e.lngLat, String(p.name || "Sunken Road Underpass / DEM Dip"), "#FB7185", "Road Underpass / Low-Lying Dip (OSM / DEM)");
      } else if (hit.layerId === "ds-zones-fill" || hit.layerId === "ds-zones-extrusion") {
        closePopup();
        const full = typeof p.zone_id === "string" ? zonesByIdRef.current.get(p.zone_id) : undefined;
        if (full) liveRef.current.onSelectZone(full);
      }
    });

    map.on("mousemove", (e) => {
      let elevM: number | null = null;
      try {
        const q = map.queryTerrainElevation(e.lngLat);
        if (typeof q === "number" && Number.isFinite(q) && q > 5) elevM = Math.round(q);
      } catch { /* best-effort MapLibre lifecycle guard */ }
      setCursorElevM(elevM);
      const hit = queryPriority(e.point, 10);
      map.getCanvas().style.cursor = hit ? "pointer" : "";
      if ((hit?.layerId === "ds-zones-fill" || hit?.layerId === "ds-zones-extrusion") && typeof hit.feature.properties?.zone_id === "string") {
        const full = zonesByIdRef.current.get(hit.feature.properties.zone_id);
        if (full) return setHoverInfo({ x: e.point.x, y: e.point.y, zone: full, elevM });
      }
      setHoverInfo(null);
    });

    for (const ev of ["dragstart", "zoomstart"] as const) map.on(ev, () => setHoverInfo(null));
    const canvas = map.getCanvas();
    const onCanvasLeave = () => setHoverInfo(null);
    canvas.addEventListener("mouseleave", onCanvasLeave);
    mapRef.current = map;

    const ro = new ResizeObserver(() => { try { map.resize(); } catch { /* best-effort MapLibre lifecycle guard */ } });
    if (containerRef.current) ro.observe(containerRef.current);
    const onEsc = (e: KeyboardEvent) => { if (e.key === "Escape") closePopup(); };
    window.addEventListener("keydown", onEsc);
    return () => {
      ro.disconnect();
      canvas.removeEventListener("mouseleave", onCanvasLeave);
      window.removeEventListener("keydown", onEsc);
      if (overlayRef.current) {
        try { map.removeControl(overlayRef.current as unknown as maplibregl.IControl); } catch { /* best-effort MapLibre lifecycle guard */ }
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
    const onIdle = () => {
      if (!use3DTerrain) return;
      try {
        if (map.getSource("aws-terrarium-terrain") && !map.getTerrain()) {
          map.setTerrain({ source: "aws-terrarium-terrain", exaggeration: 2.4 });
          map.triggerRepaint();
        }
      } catch { /* best-effort MapLibre lifecycle guard */ }
    };
    if (!use3DTerrain && map.getTerrain()) {
      try { map.setTerrain(null); } catch { /* best-effort MapLibre lifecycle guard */ }
    } else if (use3DTerrain && map.loaded() && map.areTilesLoaded()) {
      onIdle();
    }
    map.on("idle", onIdle);
    const targetPitch = is3D ? 56 : 0;
    if (Math.abs(map.getPitch() - targetPitch) > 1) map.easeTo({ pitch: targetPitch, bearing: is3D ? -24 : 0, duration: 650 });
    return () => { map.off("idle", onIdle); };
  }, [styleVersion, is3D, displayMode]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    if (!map.getLayer("ds-zones-fill")) {
      try { installNative3DLayers(map); } catch { /* best-effort MapLibre lifecycle guard */ }
    }
    const showContours = displayMode === "contours";
    const visMap: Record<string, boolean> = {
      "terrain-hillshade": is3D && showContours && basemap !== "satellite",
      "building": !is3D,
      "building-top": !is3D,
      "drainscope-3d-buildings": is3D,
      "ds-zones-fill": showContours && !is3D,
      "ds-zones-extrusion": showContours && is3D,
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

    if (map.getLayer("ds-zones-extrusion")) {
      map.setFilter("ds-zones-extrusion", stormFilter);
      map.setPaintProperty("ds-zones-extrusion", "fill-extrusion-color", [
        "interpolate", ["linear"], activeDepthExpr,
        6, "#2dd4bf", 16, "#0ea5e9", 28, "#f59e0b", 40, "#f43f5e",
      ]);
      map.setPaintProperty("ds-zones-extrusion", "fill-extrusion-height", [
        "+", 18, ["*", ["coalesce", ["get", "est_ponding_cm"], 18], displayProgress, 2.6],
      ]);
      map.setPaintProperty("ds-zones-extrusion", "fill-extrusion-opacity", Math.max(0.68, Math.min(0.86, contourOpacity * 0.85)));
    }
    if (map.getLayer("ds-zones-fill")) {
      map.setFilter("ds-zones-fill", stormFilter);
      map.setPaintProperty("ds-zones-fill", "fill-color", [
        "interpolate", ["linear"], activeDepthExpr,
        6, "#2dd4bf", 16, "#0ea5e9", 28, "#f59e0b", 40, "#f43f5e",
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
      try { installNative3DLayers(map); } catch { /* best-effort MapLibre lifecycle guard */ }
    }
    const updates: Array<[string, FeatureCollection]> = [
      ["ds-boundary", (boundary ?? EMPTY_FC) as FeatureCollection],
      ["ds-zones", (zones ?? EMPTY_FC) as FeatureCollection],
      ["ds-drains", (drains ?? EMPTY_FC) as FeatureCollection],
      ["ds-parks", (parks ?? EMPTY_FC) as FeatureCollection],
      ["ds-underpasses", (underpasses ?? EMPTY_FC) as FeatureCollection],
      ["ds-incidents", (incidents ?? EMPTY_FC) as FeatureCollection],
      ["ds-micro-drains", (microDrains ?? EMPTY_FC) as FeatureCollection],
      ["ds-flow-beds", buildFlowBedsFC(flowPaths)],
    ];
    for (const [id, data] of updates) (map.getSource(id) as GeoJSONSource | undefined)?.setData(data);
  }, [styleVersion, boundary, zones, drains, parks, underpasses, incidents, microDrains, flowPaths]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || styleVersion === 0) return;
    const { lines, points } = buildSelectionOverlay(selectedZone, stormMinute <= 0 ? 1.0 : stormProgress);
    (map.getSource("ds-sel-lines") as GeoJSONSource | undefined)?.setData(showFlow ? lines : (EMPTY_FC as FeatureCollection<LineString>));
    (map.getSource("ds-sel-pts") as GeoJSONSource | undefined)?.setData(points);
    if (!map.getSource("ds-inspect-pts")) {
      try { installNative3DLayers(map); } catch { /* best-effort MapLibre lifecycle guard */ }
    }
    const inspectFc: FeatureCollection<Point> = inspectPoint
      ? {
          type: "FeatureCollection",
          features: [{
            type: "Feature",
            geometry: { type: "Point", coordinates: [inspectPoint.lng, inspectPoint.lat] },
            properties: {},
          }],
        }
      : (EMPTY_FC as FeatureCollection<Point>);
    (map.getSource("ds-inspect-pts") as GeoJSONSource | undefined)?.setData(inspectFc);
    (map.getSource("ds-sar-mask") as GeoJSONSource | undefined)?.setData((sarMask ?? EMPTY_FC) as FeatureCollection);
    for (const lid of ["ds-sar-mask-fill", "ds-sar-mask-line"]) {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", showSarMask ? "visible" : "none");
    }
  }, [styleVersion, selectedZone, stormProgress, stormMinute, showFlow, inspectPoint, sarMask, showSarMask]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !showFlow || flowPaths.length === 0 || styleVersion === 0) return;
    let phase = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (!map.getLayer("ds-flow-pulses-glow") || !map.getLayer("ds-flow-pulses-core")) return;
      phase = (phase + 0.12) % (Math.PI * 2);
      const pulse = (Math.sin(phase) + 1) / 2;
      map.setPaintProperty("ds-flow-pulses-glow", "line-opacity", 0.16 + pulse * 0.26);
      map.setPaintProperty("ds-flow-pulses-core", "line-opacity", 0.3 + pulse * 0.42);
    }, 180);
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
      map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: { top: 64, bottom: 64, left: 64, right: 64 }, maxZoom: 14.8, pitch: liveRef.current.is3D ? 56 : 0, duration: 750 });
    } else if (!selectedZoneId && !flyTarget && !hasCenteredRef.current && activeCatchment?.center_wgs84) {
      hasCenteredRef.current = true;
    }
  }, [selectedZoneId, flyTarget, activeCatchment]);

  useEffect(() => {
    if (mapRef.current && flyTarget) {
      mapRef.current.flyTo({ center: [flyTarget.lng, flyTarget.lat], zoom: flyTarget.zoom, pitch: liveRef.current.is3D ? 56 : 0, bearing: liveRef.current.is3D ? -24 : 0, duration: 850 });
    }
  }, [flyTarget]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !flyTarget || styleVersion === 0) return;

    const el = document.createElement("div");
    el.style.cssText = "display:flex;flex-direction:column;align-items:center;pointer-events:none;transform:translateY(-6px)";
    const pill = document.createElement("div");
    pill.textContent = flyTarget.label;
    pill.style.cssText =
      "padding:3px 8px;border-radius:9999px;background:rgba(6,11,19,0.92);border:1px solid rgba(251,191,36,0.75);color:#fef3c7;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:10px;font-weight:600;white-space:nowrap;box-shadow:0 6px 20px rgba(0,0,0,0.65);margin-bottom:4px";
    const dot = document.createElement("div");
    dot.style.cssText =
      "width:12px;height:12px;border-radius:9999px;background:#f59e0b;border:2px solid #fef3c7;box-shadow:0 0 0 4px rgba(245,158,11,0.28)";
    el.appendChild(pill);
    el.appendChild(dot);

    const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
      .setLngLat([flyTarget.lng, flyTarget.lat])
      .addTo(map);
    return () => {
      marker.remove();
    };
  }, [flyTarget, styleVersion]);

  useEffect(() => {
    if (displayMode !== "h3") {
      setDeckLoadError(null);
      return;
    }
    if (hexes.length === 0 || deckRuntime) return;
    let active = true;
    setDeckLoadError(null);
    Promise.all([import("@deck.gl/mapbox"), import("@deck.gl/geo-layers")])
      .then(([mapbox, geoLayers]) => {
        if (active) {
          setDeckRuntime({ MapboxOverlay: mapbox.MapboxOverlay, H3HexagonLayer: geoLayers.H3HexagonLayer });
        }
      })
      .catch(() => {
        if (active) setDeckLoadError("The H3 grid renderer could not be loaded.");
      });
    return () => { active = false; };
  }, [displayMode, hexes.length, deckRuntime, deckLoadAttempt]);

  const deckLayers = useMemo<Layer[]>(() => {
    if (displayMode !== "h3" || hexes.length === 0 || !deckRuntime) return [];
    return [new deckRuntime.H3HexagonLayer<HexFeature>({
      id: "catchment-h3-unsmoothed-layer", data: hexes, extruded: is3D, elevationScale: is3D ? 1250 * stormProgress : 0,
      getElevation: (d) => Math.max(0.08, d[metric]), filled: true, stroked: true, lineWidthMinPixels: 1.0,
      getHexagon: (d) => d.h3_id, getFillColor: (d) => hexFillColor(d[metric], Math.max(0.82, contourOpacity)), getLineColor: [125, 211, 252, 95],
      updateTriggers: { getFillColor: [metric, contourOpacity], getElevation: [metric, is3D, stormProgress] },
    })];
  }, [displayMode, hexes, deckRuntime, is3D, metric, contourOpacity, stormProgress]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (displayMode === "h3") {
      if (!deckRuntime) return;
      if (!overlayRef.current) {
        const ov = new deckRuntime.MapboxOverlay({ interleaved: false, layers: deckLayers });
        map.addControl(ov as unknown as maplibregl.IControl);
        overlayRef.current = ov;
      } else {
        overlayRef.current.setProps({ layers: deckLayers });
      }
    } else if (overlayRef.current) {
      try { map.removeControl(overlayRef.current as unknown as maplibregl.IControl); } catch { /* best-effort MapLibre lifecycle guard */ }
      overlayRef.current = null;
      setStyleVersion((v) => v + 1);
    }
  }, [displayMode, deckRuntime, deckLayers]);

  return (
    <div className={`relative h-full w-full ${(rightPanelOpen || Boolean(selectedZone)) ? "[&_.maplibregl-ctrl-bottom-right]:mr-[332px] xl:[&_.maplibregl-ctrl-bottom-right]:mr-[392px]" : ""}`}>
      <div ref={containerRef} className="h-full w-full" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-[#06090F]/75 to-transparent" />
      <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#06090F]/65 to-transparent" />
      {styleVersion === 0 && (
        <div role="status" className="pointer-events-none absolute bottom-[112px] left-3.5 z-20 rounded-xl border border-white/[0.1] bg-[#06090F]/90 px-2.5 py-1 font-mono text-[9px] text-slate-300 backdrop-blur-xl">
          Initializing 3D map &amp; click inspector…
        </div>
      )}
      {is3D && (
        <div className="pointer-events-none absolute bottom-[78px] left-3.5 z-20 hidden items-center gap-2 rounded-xl border border-sky-400/20 bg-[#06090F]/85 px-2.5 py-1 font-mono text-[9px] text-slate-300 backdrop-blur-xl sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-sky-400" />
          <span className="text-sky-300">TERRAIN 3D</span>
          <span className="text-slate-400">·</span>
          <span>{cursorElevM !== null ? `${cursorElevM} m ASL` : displayMode === "h3" ? "3D H3 COLUMNS" : "3D BUILDINGS + DEM"}</span>
        </div>
      )}
      {displayMode === "h3" && hexes.length === 0 && h3DataLoading && !h3DataError && (
        <div role="status" className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/[0.1] bg-[#070B12]/95 px-3.5 py-2 font-mono text-[10px] text-slate-200 shadow-2xl backdrop-blur-xl">
          Loading H3 grid data…
        </div>
      )}
      {displayMode === "h3" && hexes.length === 0 && h3DataError && (
        <div role="alert" className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-rose-400/40 bg-[#251318]/95 px-3.5 py-2.5 text-center text-[10px] text-rose-100 shadow-2xl backdrop-blur-xl">
          <p>H3 grid data failed to load: {h3DataError}</p>
          <p className="mt-1 text-rose-200/75">Switch to Zones, then retry H3 Grid.</p>
        </div>
      )}
      {displayMode === "h3" && hexes.length > 0 && !deckRuntime && !deckLoadError && (
        <div role="status" className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-white/[0.1] bg-[#070B12]/95 px-3.5 py-2 font-mono text-[10px] text-slate-200 shadow-2xl backdrop-blur-xl">
          Loading H3 grid renderer…
        </div>
      )}
      {displayMode === "h3" && deckLoadError && (
        <div role="alert" className="absolute left-1/2 top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-rose-400/40 bg-[#251318]/95 px-3.5 py-2.5 text-center text-[10px] text-rose-100 shadow-2xl backdrop-blur-xl">
          <p>{deckLoadError}</p>
          <button type="button" onClick={() => setDeckLoadAttempt((attempt) => attempt + 1)} className="mt-1 underline underline-offset-2 hover:text-white">
            Retry H3 layer
          </button>
        </div>
      )}
      {hoverInfo && displayMode === "contours" && (
        <div style={{ left: Math.min(hoverInfo.x + 14, 480), top: Math.max(16, hoverInfo.y + 14) }} className="pointer-events-auto absolute z-30 max-w-xs rounded-xl border border-white/[0.12] bg-[#070B12]/94 px-3.5 py-2.5 text-xs shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_18px_40px_rgba(0,0,0,0.7)] backdrop-blur-2xl">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-white">
              {hoverInfo.zone.risk_tier} Flood Risk · <span className="font-mono text-[#22C5E5]">{hoverInfo.zone.zone_id}</span>
            </p>
            <button type="button" aria-label="Close zone tooltip" onClick={() => setHoverInfo(null)} className="rounded-md px-1.5 py-0.5 text-[11px] leading-none text-slate-400 hover:bg-white/[0.08] hover:text-white">×</button>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-300">{hoverInfo.zone.diagnosis_headline}</p>
          <p className="mt-1 font-mono text-[10px] tabular-nums text-slate-400">
            1-hr Peak ~{hoverInfo.zone.est_ponding_cm} cm{stormMinute > 0 && stormMinute < 60 ? ` (T+${Math.round(stormMinute)}m: ~${Math.round(hoverInfo.zone.est_ponding_cm * stormProgress)} cm)` : ""} · {hoverInfo.zone.rain_to_flood_mm >= 150 ? "High-WSI onset >150 mm/hr" : `Floods at ≥${hoverInfo.zone.rain_to_flood_mm} mm/hr`}{typeof hoverInfo.elevM === "number" ? ` · DEM ${hoverInfo.elevM}m` : ""}
          </p>
        </div>
      )}
    </div>
  );
}
