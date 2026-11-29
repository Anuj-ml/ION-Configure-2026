import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import { cellToLatLng } from 'h3-js';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowUpRight, Minus, Plus, Search, ShieldAlert, Zap } from 'lucide-react';
import type { ChargerTruth, CityId, DispatchAction, HazardGeofence, VehicleTwin } from '../types';
import { Barcode, Button, Chip, Sticker, Tile, Window } from './ui';

const SIM_BASE = import.meta.env.VITE_SIM_URL || 'http://localhost:8001';
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

const CITY_CAMERA: Record<
  CityId,
  { center: [number, number]; bounds: [[number, number], [number, number]]; zoom: number; label: string }
> = {
  bengaluru: {
    center: [77.676, 12.96],
    bounds: [
      [77.601, 12.911],
      [77.751, 13.009],
    ],
    zoom: 12.1,
    label: 'Bengaluru Corridor',
  },
  mumbai: {
    center: [72.861, 19.063],
    bounds: [
      [72.816, 18.995],
      [72.907, 19.131],
    ],
    zoom: 11.8,
    label: 'Mumbai Corridor',
  },
};

const CHAOS_BUTTONS = [
  { id: 'single-car-bump', label: '1-Car Bump', hint: 'A single spike is ignored.' },
  { id: 'swarm-hazard', label: 'Swarm Hazard', hint: '3 vans confirm a road hazard.' },
  { id: 'ghost-charger', label: 'Ghost Charger', hint: 'A charger says available but is dead, and the fleet catches it.' },
  { id: 'afternoon-charge-cliff', label: '2 PM Cliff', hint: 'A charging rush gets staggered.' },
  { id: 'corrupt-can-and-tunnel', label: 'Corrupt + Tunnel', hint: 'Bad and late data is quarantined.' },
];

interface LiveMapViewProps {
  city: CityId;
  twins: Record<string, VehicleTwin>;
  hazards: Record<string, HazardGeofence>;
  chargers: Record<string, ChargerTruth>;
  actions: DispatchAction[];
  onSelectVehicle: (vid: string) => void;
}

interface InterpPos {
  fromLat: number;
  fromLon: number;
  toLat: number;
  toLon: number;
  t0: number;
  twin: VehicleTwin;
}

function formatTtl(expiresMs: number): string {
  const sec = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
  const m = String(Math.floor(sec / 60)).padStart(2, '0');
  const s = String(sec % 60).padStart(2, '0');
  return `TTL ${m}:${s}`;
}

/** Build curved arc points between two [lon, lat] coords, optionally segmented into dashes. */
function buildCurvePaths(
  src: [number, number],
  dst: [number, number],
  dashed: boolean,
): [number, number][][] {
  const steps = 24;
  const dx = dst[0] - src[0];
  const dy = dst[1] - src[1];
  const lift = Math.min(0.014, Math.hypot(dx, dy) * 0.22);
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = src[0] + dx * t;
    const y = src[1] + dy * t + Math.sin(t * Math.PI) * lift;
    pts.push([x, y]);
  }
  if (!dashed) return [pts];
  const segs: [number, number][][] = [];
  for (let i = 0; i < pts.length - 1; i += 2) {
    segs.push([pts[i], pts[i + 1]]);
  }
  return segs;
}

export function LiveMapView({
  city,
  twins,
  hazards,
  chargers,
  actions,
  onSelectVehicle,
}: LiveMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const interpRef = useRef<Record<string, InterpPos>>({});
  const trailsRef = useRef<Record<string, [number, number][]>>({});

  const [search, setSearch] = useState('');
  const [layers, setLayers] = useState({
    hazards: true,
    deficits: true,
    chargers: true,
    handoffs: true,
  });
  const [chaosOpen, setChaosOpen] = useState(false);
  const [chaosBusy, setChaosBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');

  const twinList = useMemo(() => Object.values(twins), [twins]);
  const hazardList = useMemo(
    () => Object.values(hazards).filter((h) => h.status !== 'EXPIRED'),
    [hazards],
  );
  const chargerList = useMemo(() => Object.values(chargers), [chargers]);

  // Track latest vehicle positions for smooth 60fps rAF interpolation + short motion trails
  useEffect(() => {
    const now = performance.now();
    const map = interpRef.current;
    const trails = trailsRef.current;
    for (const t of twinList) {
      const prev = map[t.vehicle_id];
      const trail = trails[t.vehicle_id] ?? [];
      const lastPt = trail[trail.length - 1];
      if (!lastPt || Math.abs(lastPt[0] - t.lon) > 0.00005 || Math.abs(lastPt[1] - t.lat) > 0.00005) {
        trails[t.vehicle_id] = [...trail, [t.lon, t.lat] as [number, number]].slice(-8);
      }
      if (!prev) {
        map[t.vehicle_id] = {
          fromLat: t.lat,
          fromLon: t.lon,
          toLat: t.lat,
          toLon: t.lon,
          t0: now,
          twin: t,
        };
      } else {
        const elapsed = Math.min(1, (now - prev.t0) / 480);
        const curLat = prev.fromLat + (prev.toLat - prev.fromLat) * elapsed;
        const curLon = prev.fromLon + (prev.toLon - prev.fromLon) * elapsed;
        map[t.vehicle_id] = {
          fromLat: curLat,
          fromLon: curLon,
          toLat: t.lat,
          toLon: t.lon,
          t0: now,
          twin: t,
        };
      }
    }
    for (const id of Object.keys(map)) {
      if (!twins[id]) {
        delete map[id];
        delete trails[id];
      }
    }
  }, [twinList, twins]);

  const fitCityCorridor = (map: maplibregl.Map, targetCity: CityId, duration = 900) => {
    const cam = CITY_CAMERA[targetCity];
    map.fitBounds(cam.bounds, {
      padding: { top: 88, bottom: 108, left: 376, right: 380 },
      pitch: 42,
      bearing: -10,
      duration,
    });
  };

  // Initialize CARTO Dark Matter MapLibre + deck.gl overlay once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const cam = CITY_CAMERA[city];
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: cam.center,
      zoom: cam.zoom,
      pitch: 42,
      bearing: -10,
      maxPitch: 65,
      attributionControl: { compact: true },
    });

    map.on('style.load', () => {
      const style = map.getStyle();
      for (const layer of style?.layers || []) {
        const lid = layer.id.toLowerCase();
        // Hide POI labels and minor place labels; keep major roads & attribution
        if (
          lid.includes('poi') ||
          lid.includes('place_suburb') ||
          lid.includes('place_neighbourhood') ||
          lid.includes('place_village') ||
          lid.includes('place_hamlet') ||
          lid.includes('place_other') ||
          lid.includes('airport') ||
          lid.includes('water_name')
        ) {
          map.setLayoutProperty(layer.id, 'visibility', 'none');
          continue;
        }
        if (layer.type === 'background') {
          map.setPaintProperty(layer.id, 'background-color', '#101211');
        } else if (lid.includes('water') && layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#161A19');
        } else if (lid.includes('building') && layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#181B19');
        }
      }
      // Subtle 3D building extrusion on CARTO vector source if present
      if (style?.sources?.carto && !map.getLayer('ion-buildings-3d')) {
        try {
          map.addLayer({
            id: 'ion-buildings-3d',
            source: 'carto',
            'source-layer': 'building',
            type: 'fill-extrusion',
            minzoom: 12,
            paint: {
              'fill-extrusion-color': '#1D211F',
              'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 12],
              'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
              'fill-extrusion-opacity': 0.72,
            },
          });
        } catch {
          /* ignore if building source-layer differs */
        }
      }
      fitCityCorridor(map, city, 0);
    });

    const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
    map.addControl(overlay as unknown as maplibregl.IControl);
    mapRef.current = map;
    overlayRef.current = overlay;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Smooth camera transition on city switch (fit corridor bounds so all 18 vans show)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    trailsRef.current = {};
    fitCityCorridor(map, city, 950);
  }, [city]);

  // 60fps deck.gl render loop (vans + trails + H3 hazards + proposed/approved arcs)
  useEffect(() => {
    let rafId = 0;
    const renderFrame = () => {
      const overlay = overlayRef.current;
      if (overlay) {
        const now = performance.now();
        const q = search.trim().toLowerCase();
        const vansData = Object.values(interpRef.current)
          .map((item) => {
            const p = Math.min(1, (now - item.t0) / 480);
            const lon = item.fromLon + (item.toLon - item.fromLon) * p;
            const lat = item.fromLat + (item.toLat - item.fromLat) * p;
            return { ...item.twin, lon, lat };
          })
          .filter((v) => !q || v.vehicle_id.toLowerCase().includes(q));

        const partnerIds = new Set(actions.slice(0, 5).map((a) => a.partner_vehicle_id).filter(Boolean));

        const proposedSegments: { path: [number, number][] }[] = [];
        const approvedPaths: { path: [number, number][] }[] = [];
        if (layers.handoffs) {
          for (const act of actions.slice(0, 5)) {
            if (Date.now() - act.created_ts_ms > 120_000) continue;
            const pv = twins[act.primary_vehicle_id];
            if (!pv) continue;
            const isApproved = false; // Phase C wires APPROVED lifecycle
            const pairs: [[number, number], [number, number]][] = [];
            if (act.partner_vehicle_id && twins[act.partner_vehicle_id]) {
              const partner = twins[act.partner_vehicle_id];
              pairs.push([[pv.lon, pv.lat], [partner.lon, partner.lat]]);
            }
            if (act.target_charger_id && chargers[act.target_charger_id]) {
              const ch = chargers[act.target_charger_id];
              pairs.push([[pv.lon, pv.lat], [ch.lon, ch.lat]]);
            }
            for (const [s, d] of pairs) {
              const curves = buildCurvePaths(s, d, !isApproved);
              for (const c of curves) {
                if (isApproved) approvedPaths.push({ path: c });
                else proposedSegments.push({ path: c });
              }
            }
          }
        }

        const trailData = vansData
          .map((v) => ({
            id: v.vehicle_id,
            status: v.status,
            path: [...(trailsRef.current[v.vehicle_id] ?? []), [v.lon, v.lat] as [number, number]],
          }))
          .filter((t) => t.path.length >= 2);

        const deckLayers = [
          layers.hazards &&
            new H3HexagonLayer<HazardGeofence>({
              id: 'ion-h3-hazards',
              data: hazardList,
              pickable: true,
              wireframe: true,
              filled: true,
              extruded: true,
              getHexagon: (d) => d.h3_index,
              getFillColor: (d) => (d.status === 'CLEARING' ? [228, 106, 77, 90] : [228, 106, 77, 165]),
              getLineColor: [24, 26, 24, 255],
              getElevation: (d) => (d.status === 'CLEARING' ? 75 : 165),
              lineWidthMinPixels: 2,
            }),
          new PathLayer({
            id: 'ion-van-trails',
            data: trailData,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: (d: { status: VehicleTwin['status'] }) =>
              d.status === 'DEFICIT_RISK' ? [228, 106, 77, 180] : [245, 244, 239, 110],
            getWidth: 3,
            widthMinPixels: 2.5,
            capRounded: true,
            jointRounded: true,
          }),
          layers.handoffs &&
            new PathLayer({
              id: 'ion-arcs-proposed',
              data: proposedSegments,
              getPath: (d: { path: [number, number][] }) => d.path,
              getColor: [141, 132, 242, 215],
              getWidth: 3,
              widthMinPixels: 2.5,
              capRounded: true,
            }),
          layers.handoffs &&
            new PathLayer({
              id: 'ion-arcs-approved',
              data: approvedPaths,
              getPath: (d: { path: [number, number][] }) => d.path,
              getColor: [220, 243, 118, 255],
              getWidth: 4,
              widthMinPixels: 3.5,
              capRounded: true,
            }),
          // Status-colored outer ring
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-ring',
            data: vansData,
            radiusUnits: 'meters',
            radiusMinPixels: 11,
            stroked: true,
            filled: true,
            lineWidthMinPixels: 2,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 78,
            getLineColor: [24, 26, 24, 255],
            getFillColor: (d) => {
              if (d.status === 'DEFICIT_RISK' && layers.deficits) return [228, 106, 77, 255];
              if (partnerIds.has(d.vehicle_id)) return [141, 132, 242, 255];
              if (d.is_charging) return [220, 243, 118, 255];
              return [110, 158, 117, 255];
            },
          }),
          // Paper dot core with ink outline (>= 14px total marker)
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-core',
            data: vansData,
            pickable: true,
            radiusUnits: 'meters',
            radiusMinPixels: 7,
            stroked: true,
            lineWidthMinPixels: 2,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 48,
            getLineColor: [24, 26, 24, 255],
            getFillColor: [245, 244, 239, 255],
            onClick: (info) => {
              if (info.object) onSelectVehicle(info.object.vehicle_id);
            },
          }),
        ].filter(Boolean);

        overlay.setProps({ layers: deckLayers });
      }
      rafId = requestAnimationFrame(renderFrame);
    };
    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [actions, chargers, hazardList, layers, onSelectVehicle, search, twins]);

  // Square paper-label badge caps for chargers & H3 hazard TTL markers
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    if (layers.chargers) {
      for (const ch of chargerList) {
        const el = document.createElement('div');
        el.className = 'flex flex-col items-center pointer-events-auto select-none';
        const badgeColor =
          ch.verified_status === 'GHOST'
            ? 'bg-terracotta text-ink'
            : ch.verified_status === 'DERATED'
              ? 'bg-amber text-ink'
              : ch.verified_status === 'SUSPECT'
                ? 'bg-periwinkle text-ink'
                : 'bg-sage text-ink';
        const label =
          ch.verified_status === 'GHOST'
            ? '✕ GHOST'
            : ch.verified_status === 'DERATED'
              ? `${Math.round(ch.effective_kw)}kW DERATED`
              : `${Math.round(ch.effective_kw)} kW`;

        el.innerHTML = `
          <div class="px-2 py-1 rounded-[8px] text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18] ${badgeColor}">${label}</div>
          <div class="w-0.5 h-4 bg-paper"></div>
          <div class="w-2.5 h-2.5 rounded-[3px] bg-paper border-2 border-ink"></div>
        `;
        el.title = `${ch.name} (${ch.verified_status})`;
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([ch.lon, ch.lat])
          .addTo(map);
        markersRef.current.push(marker);
      }
    }

    if (layers.hazards) {
      for (const haz of hazardList) {
        const [lat, lon] = cellToLatLng(haz.h3_index);
        const el = document.createElement('div');
        el.className = 'flex flex-col items-center pointer-events-none select-none';
        el.innerHTML = `
          <div class="px-2 py-0.5 rounded-[8px] bg-paper text-ink text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18]">${formatTtl(haz.expires_ts_ms)}</div>
          <div class="w-0.5 h-6 bg-terracotta"></div>
          <div class="w-2.5 h-2.5 rounded-[3px] bg-terracotta border-2 border-ink"></div>
        `;
        const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
          .setLngLat([lon, lat])
          .addTo(map);
        markersRef.current.push(marker);
      }
    }
  }, [chargerList, hazardList, layers.chargers, layers.hazards]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = search.trim().toLowerCase();
    if (!q || !mapRef.current) return;
    const hitVan = twinList.find((v) => v.vehicle_id.toLowerCase().includes(q));
    if (hitVan) {
      mapRef.current.flyTo({ center: [hitVan.lon, hitVan.lat], zoom: 14.5, duration: 750 });
      return;
    }
    const hitHaz = hazardList.find((h) => h.h3_index.toLowerCase().includes(q));
    if (hitHaz) {
      const [lat, lon] = cellToLatLng(hitHaz.h3_index);
      mapRef.current.flyTo({ center: [lon, lat], zoom: 14.8, duration: 750 });
    }
  };

  const triggerChaos = async (id: string, label: string) => {
    setChaosBusy(id);
    try {
      const res = await fetch(`${SIM_BASE}/chaos/${id}?city=${city}`, { method: 'POST' });
      const data = await res.json();
      setStatusMsg(`${label} injected into Condense (${city})`);
      if (data.lat && data.lon && mapRef.current) {
        mapRef.current.flyTo({ center: [data.lon, data.lat], zoom: 13.2, duration: 750 });
      }
    } catch {
      setStatusMsg(`Simulator unreachable at ${SIM_BASE}`);
    } finally {
      setChaosBusy(null);
    }
  };

  const deficitCount = twinList.filter((v) => v.status === 'DEFICIT_RISK').length;
  const visibleActions = actions.slice(0, 4);

  return (
    <main className="relative h-full w-full overflow-hidden bg-night">
      {/* Night City MapLibre Canvas */}
      <div ref={containerRef} className="h-full w-full" aria-label="Live fleet 3D map" />

      {/* Top-Right Map Zoom + Fit Controls */}
      <Tile
        tone="paper"
        shadowOn="night"
        className="fixed right-4 top-[72px] z-20 flex items-center gap-0.5 rounded-[12px] p-1"
      >
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => mapRef.current?.zoomOut()}
          className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => mapRef.current?.zoomIn()}
          className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Fit corridor bounds"
          title="Fit all 18 vans in corridor"
          onClick={() => mapRef.current && fitCityCorridor(mapRef.current, city, 650)}
          className="flex min-h-[28px] min-w-[28px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
            <path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" />
          </svg>
        </button>
      </Tile>

      {/* Left Paper Label Stack */}
      <section
        aria-label="Fleet pulse overview"
        className="pointer-events-none fixed left-[84px] top-[72px] z-20 flex w-[276px] flex-col gap-3"
      >
        <Tile tone="paper" shadowOn="night" className="pointer-events-auto p-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h1 className="font-display text-[26px] leading-none text-ink uppercase">
                Fleet Pulse
              </h1>
              <p className="mt-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-muted">
                :: {CITY_CAMERA[city].label}
              </p>
            </div>
            <Sticker tone="chartreuse" tilt={3}>
              LIVE
            </Sticker>
          </div>

          <form onSubmit={handleSearchSubmit} className="mt-3.5">
            <label htmlFor="ion-map-search" className="visually-hidden">
              Search vehicle ID or H3 hex
            </label>
            <div className="ion-stone flex items-center gap-2 px-2.5 py-1.5">
              <Search className="h-3.5 w-3.5 text-ink" aria-hidden="true" />
              <input
                id="ion-map-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="SEARCH VAN OR HEX"
                className="w-full bg-transparent font-mono text-[11px] font-semibold uppercase tracking-wider text-ink placeholder:text-muted focus:outline-none"
              />
            </div>
          </form>
        </Tile>

        <Tile tone="paper" shadowOn="night" className="pointer-events-auto p-3.5">
          <p className="font-mono text-[10px] font-bold tracking-[0.12em] text-muted uppercase">
            :: ACTIVE LAYERS
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(
              [
                { key: 'hazards', label: 'HAZARDS', tone: 'terracotta' },
                { key: 'deficits', label: 'DEFICITS', tone: 'chartreuse' },
                { key: 'chargers', label: 'CHARGERS', tone: 'sage' },
                { key: 'handoffs', label: 'HANDOFFS', tone: 'periwinkle' },
              ] as const
            ).map((chip) => (
              <Chip
                key={chip.key}
                interactive
                tone={chip.tone}
                active={layers[chip.key]}
                onClick={() => setLayers((prev) => ({ ...prev, [chip.key]: !prev[chip.key] }))}
              >
                {chip.label}
              </Chip>
            ))}
          </div>
        </Tile>

        <div className="pointer-events-auto grid grid-cols-2 gap-2.5">
          <Tile tone="paper" shadowOn="night" className="p-3.5">
            <span className="font-mono text-[10px] font-bold tracking-[0.1em] text-muted uppercase">
              :: ACTIVE VANS
            </span>
            <p className="mt-1 font-display text-[28px] leading-none text-ink tabular-nums">
              {twinList.length || 18}
            </p>
            <span className="mt-1 inline-block font-mono text-[10px] font-semibold text-muted tabular-nums">
              {deficitCount} deficit risk
            </span>
          </Tile>
          <Tile tone="paper" shadowOn="night" className="p-3.5">
            <span className="font-mono text-[10px] font-bold tracking-[0.1em] text-muted uppercase">
              :: LIVE HAZARDS
            </span>
            <p
              className={`mt-1 font-display text-[28px] leading-none tabular-nums ${
                hazardList.length > 0 ? 'text-terracotta-ink' : 'text-ink'
              }`}
            >
              {hazardList.length}
            </p>
            <span className="mt-1 inline-block font-mono text-[10px] font-semibold text-muted">
              H3 res-9
            </span>
          </Tile>
        </div>
      </section>

      {/* Bottom-Center Chaos Bench Trigger + Paper Tray (stays clear of right DISPATCH_QUEUE) */}
      <div className="pointer-events-none fixed left-[84px] right-[372px] bottom-4 z-20 flex flex-col items-center gap-2.5">
        <AnimatePresence>
          {chaosOpen && (
            <motion.div
              initial={{ opacity: 0, y: 10, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ duration: 0.15 }}
              className="pointer-events-auto max-w-full"
              role="region"
              aria-label="Chaos bench fault injectors"
            >
              <Tile
                tone="paper"
                shadowOn="night"
                className="flex flex-wrap items-stretch justify-center gap-2 p-2.5"
              >
                {CHAOS_BUTTONS.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={chaosBusy !== null}
                    onClick={() => triggerChaos(btn.id, btn.label)}
                    title={btn.hint}
                    className="flex w-[168px] flex-col items-start gap-0.5 rounded-[10px] border-2 border-ink bg-stone px-2.5 py-2 text-left text-ink shadow-[2px_2px_0_#181A18] hover:bg-chartreuse active:translate-x-[1px] active:translate-y-[1px] transition-all duration-150 cursor-pointer disabled:opacity-50"
                  >
                    <span className="flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-terracotta-ink" aria-hidden="true" />
                      <span>{chaosBusy === btn.id ? 'INJECTING…' : btn.label}</span>
                    </span>
                    <span className="text-[11px] leading-tight text-muted">{btn.hint}</span>
                  </button>
                ))}
              </Tile>
            </motion.div>
          )}
        </AnimatePresence>

        <Button
          variant="primary"
          shadowOn="night"
          aria-expanded={chaosOpen}
          onClick={() => setChaosOpen((o) => !o)}
          className="pointer-events-auto"
        >
          <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
          <span>SIMULATE FAULT {chaosOpen ? '▾' : '▸'}</span>
        </Button>
      </div>

      {/* Right Collapsible System Window: DISPATCH_QUEUE */}
      <div className="pointer-events-none fixed right-4 bottom-4 z-20 w-[348px] max-h-[calc(100vh-140px)] flex flex-col">
        <Window
          title="DISPATCH_QUEUE"
          headerTone="ink"
          badge={
            <span className="rounded-[6px] bg-chartreuse px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink tabular-nums">
              {visibleActions.length}
            </span>
          }
          className="pointer-events-auto"
          bodyClassName="p-3 space-y-2.5 max-h-[58vh] overflow-y-auto"
        >
          {visibleActions.length === 0 ? (
            <p className="py-4 text-center font-mono text-[11px] text-muted">
              :: awaiting Condense dispatch events
            </p>
          ) : (
            visibleActions.map((act) => (
              <div
                key={act.action_id}
                className="rounded-[12px] border-2 border-ink bg-chartreuse p-3 text-ink shadow-[3px_3px_0_#181A18]"
              >
                <div className="flex items-center justify-between gap-2">
                  <Sticker tone="ink" tilt={-2}>
                    {act.action_type.replaceAll('_', ' ')}
                  </Sticker>
                  <span className="font-mono text-[10px] font-bold tabular-nums">
                    {act.primary_vehicle_id}
                  </span>
                </div>
                <p className="mt-2 text-[13px] font-semibold leading-snug">{act.summary}</p>
                <div className="mt-2 flex flex-wrap gap-1">
                  {act.causal_chain.map((c, idx) => (
                    <span
                      key={idx}
                      className="rounded-[6px] border border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-semibold tabular-nums"
                    >
                      {c.stage.slice(0, 6)} {c.latency_ms}ms
                    </span>
                  ))}
                </div>
                <div className="mt-2.5 flex items-center justify-between gap-2">
                  <Barcode code={act.action_id} height={16} />
                  <div className="flex items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-[6px] border border-ink bg-paper px-2 py-0.5 font-mono text-[10px] font-bold tabular-nums">
                      <Zap className="h-3 w-3" aria-hidden="true" />
                      {act.est_sla_saved_min}m · ₹{act.est_cost_avoided_inr}
                    </span>
                    <Button
                      variant="ink"
                      size="sm"
                      onClick={() => {
                        const v = twins[act.primary_vehicle_id];
                        if (v && mapRef.current) {
                          mapRef.current.flyTo({ center: [v.lon, v.lat], zoom: 14.4, duration: 750 });
                        }
                        onSelectVehicle(act.primary_vehicle_id);
                      }}
                    >
                      <span>TWIN</span>
                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </div>
                </div>
              </div>
            ))
          )}
        </Window>
      </div>

      {/* Single polite live-region announcer for Chaos triggers */}
      <p role="status" aria-live="polite" className="visually-hidden">
        {statusMsg}
      </p>
    </main>
  );
}
