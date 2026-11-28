import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { ArcLayer, PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import { cellToLatLng } from 'h3-js';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ArrowUpRight, Minus, Plus, Search, ShieldAlert, X, Zap } from 'lucide-react';
import type { ChargerTruth, CityId, DispatchAction, HazardGeofence, VehicleTwin } from '../types';

const SIM_BASE = import.meta.env.VITE_SIM_URL || 'http://localhost:8001';
const MAP_STYLE = 'https://tiles.openfreemap.org/styles/liberty';

const CITY_CAMERA: Record<
  CityId,
  { center: [number, number]; bounds: [[number, number], [number, number]]; zoom: number; label: string }
> = {
  bengaluru: {
    center: [77.676, 12.960],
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
  const [dismissedActionId, setDismissedActionId] = useState<string | null>(null);

  const twinList = useMemo(() => Object.values(twins), [twins]);
  const hazardList = useMemo(
    () => Object.values(hazards).filter((h) => h.status !== 'EXPIRED'),
    [hazards],
  );
  const chargerList = useMemo(() => Object.values(chargers), [chargers]);
  const latestAction = actions[0] && actions[0].action_id !== dismissedActionId ? actions[0] : null;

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
      padding: { top: 88, bottom: 108, left: 376, right: 64 },
      pitch: 42,
      bearing: -10,
      duration,
    });
  };

  // Initialize MapLibre + deck.gl overlay once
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
      try {
        map.setSky({
          'sky-color': '#DCE5E9',
          'horizon-color': '#F2F1EC',
          'fog-color': '#ECECE6',
          'fog-ground-blend': 0.72,
          'horizon-fog-blend': 0.5,
        });
      } catch {
        /* ignore if style sky unsupported */
      }
      const style = map.getStyle();
      for (const layer of style?.layers || []) {
        if (layer.type === 'fill-extrusion') {
          map.setPaintProperty(layer.id, 'fill-extrusion-color', '#E5E2D8');
          map.setPaintProperty(layer.id, 'fill-extrusion-opacity', 0.88);
        } else if (layer.id.includes('park') || layer.id.includes('grass')) {
          if (layer.type === 'fill') map.setPaintProperty(layer.id, 'fill-color', '#DCE4D6');
        } else if (layer.id.includes('water') && layer.type === 'fill') {
          map.setPaintProperty(layer.id, 'fill-color', '#CBDCE2');
        } else if (layer.id.includes('background') && layer.type === 'background') {
          map.setPaintProperty(layer.id, 'background-color', '#F1EFE9');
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
    fitCityCorridor(map, city, 1000);
  }, [city]);

  // 60fps deck.gl render loop (vans + H3 hazards + dispatch arcs)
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

        const partnerIds = new Set(actions.slice(0, 3).map((a) => a.partner_vehicle_id).filter(Boolean));
        const arcData: { src: [number, number]; dst: [number, number]; kind: 'handoff' | 'charge' }[] = [];
        if (layers.handoffs) {
          for (const act of actions.slice(0, 3)) {
            if (Date.now() - act.created_ts_ms > 45_000) continue;
            const pv = twins[act.primary_vehicle_id];
            if (!pv) continue;
            if (act.partner_vehicle_id && twins[act.partner_vehicle_id]) {
              const partner = twins[act.partner_vehicle_id];
              arcData.push({ src: [pv.lon, pv.lat], dst: [partner.lon, partner.lat], kind: 'handoff' });
            }
            if (act.target_charger_id && chargers[act.target_charger_id]) {
              const ch = chargers[act.target_charger_id];
              arcData.push({ src: [pv.lon, pv.lat], dst: [ch.lon, ch.lat], kind: 'charge' });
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
              getFillColor: (d) => (d.status === 'CLEARING' ? [228, 106, 77, 65] : [228, 106, 77, 130]),
              getLineColor: [228, 106, 77, 230],
              getElevation: (d) => (d.status === 'CLEARING' ? 75 : 165),
              lineWidthMinPixels: 1.5,
            }),
          new PathLayer({
            id: 'ion-van-trails',
            data: trailData,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: (d: { status: VehicleTwin['status'] }) =>
              d.status === 'DEFICIT_RISK' ? [228, 106, 77, 165] : [24, 26, 24, 110],
            getWidth: 3,
            widthMinPixels: 2.5,
            capRounded: true,
            jointRounded: true,
          }),
          layers.handoffs &&
            new ArcLayer({
              id: 'ion-dispatch-arcs',
              data: arcData,
              getSourcePosition: (d) => d.src,
              getTargetPosition: (d) => d.dst,
              getSourceColor: (d) => (d.kind === 'handoff' ? [141, 132, 242, 240] : [255, 255, 255, 240]),
              getTargetColor: (d) => (d.kind === 'handoff' ? [220, 243, 118, 240] : [110, 158, 117, 240]),
              getWidth: 3.2,
              greatCircle: false,
            }),
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-halo',
            data: vansData,
            radiusUnits: 'meters',
            radiusMinPixels: 11,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: (d) => (d.status === 'DEFICIT_RISK' && layers.deficits ? 130 : 80),
            getFillColor: (d) => {
              if (d.status === 'DEFICIT_RISK' && layers.deficits) return [228, 106, 77, 90];
              if (partnerIds.has(d.vehicle_id)) return [141, 132, 242, 95];
              if (d.is_charging) return [110, 158, 117, 95];
              return [24, 26, 24, 55];
            },
          }),
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-core',
            data: vansData,
            pickable: true,
            radiusUnits: 'meters',
            radiusMinPixels: 8,
            stroked: true,
            lineWidthMinPixels: 2.5,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 55,
            getLineColor: [24, 26, 24, 255],
            getFillColor: (d) => {
              if (d.status === 'DEFICIT_RISK' && layers.deficits) return [228, 106, 77, 255];
              if (partnerIds.has(d.vehicle_id)) return [141, 132, 242, 255];
              if (d.is_charging) return [110, 158, 117, 255];
              return [245, 244, 239, 255];
            },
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

  // Crisp HTML MapLibre stem-pin markers for chargers & H3 hazard TTL pills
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
            ? 'bg-terracotta text-white'
            : ch.verified_status === 'DERATED'
              ? 'bg-amber-400 text-ink'
              : ch.verified_status === 'SUSPECT'
                ? 'bg-periwinkle text-white'
                : 'bg-sage text-white';
        const label =
          ch.verified_status === 'GHOST'
            ? '✕ GHOST'
            : ch.verified_status === 'DERATED'
              ? `${Math.round(ch.effective_kw)}kW DERATED`
              : `${Math.round(ch.effective_kw)} kW`;

        el.innerHTML = `
          <div class="px-2.5 py-1 rounded-full text-[10px] font-mono font-medium shadow-md border border-white/80 ${badgeColor}">${label}</div>
          <div class="w-0.5 h-5 bg-ink/40"></div>
          <div class="w-2 h-2 rounded-full bg-ink border border-white"></div>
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
          <div class="px-2.5 py-1 rounded-full bg-paper text-ink text-[10px] font-mono font-medium shadow-md border border-black/10">${formatTtl(haz.expires_ts_ms)}</div>
          <div class="w-0.5 h-8 bg-terracotta"></div>
          <div class="w-2.5 h-2.5 rounded-full bg-terracotta border-2 border-white"></div>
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
      mapRef.current.flyTo({ center: [hitVan.lon, hitVan.lat], zoom: 14.5, duration: 900 });
      return;
    }
    const hitHaz = hazardList.find((h) => h.h3_index.toLowerCase().includes(q));
    if (hitHaz) {
      const [lat, lon] = cellToLatLng(hitHaz.h3_index);
      mapRef.current.flyTo({ center: [lon, lat], zoom: 14.8, duration: 900 });
    }
  };

  const triggerChaos = async (id: string, label: string) => {
    setChaosBusy(id);
    try {
      const res = await fetch(`${SIM_BASE}/chaos/${id}?city=${city}`, { method: 'POST' });
      const data = await res.json();
      setStatusMsg(`${label} injected into Condense (${city})`);
      if (data.lat && data.lon && mapRef.current) {
        mapRef.current.flyTo({ center: [data.lon, data.lat], zoom: 13.2, duration: 900 });
      }
    } catch {
      setStatusMsg(`Simulator unreachable at ${SIM_BASE}`);
    } finally {
      setChaosBusy(null);
    }
  };

  const deficitCount = twinList.filter((v) => v.status === 'DEFICIT_RISK').length;

  return (
    <main className="relative h-full w-full overflow-hidden">
      {/* Full-bleed Daylight 3D Map */}
      <div ref={containerRef} className="h-full w-full" aria-label="Live fleet 3D map" />

      {/* Top-Right Map Zoom + Fit Controls (clear of top nav bar) */}
      <div className="ion-glass fixed right-5 top-[72px] z-20 flex items-center gap-0.5 rounded-full p-1">
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => mapRef.current?.zoomOut()}
          className="flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full text-ink hover:bg-black/5 cursor-pointer"
        >
          <Minus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => mapRef.current?.zoomIn()}
          className="flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full text-ink hover:bg-black/5 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Fit corridor bounds"
          title="Fit all 18 vans in corridor"
          onClick={() => mapRef.current && fitCityCorridor(mapRef.current, city, 700)}
          className="flex min-h-[30px] min-w-[30px] items-center justify-center rounded-full text-ink hover:bg-black/5 cursor-pointer"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
            <path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" />
          </svg>
        </button>
      </div>

      {/* Left Airy Editorial Stack (reserves gutter for left nav rail) */}
      <section
        aria-label="Fleet pulse overview"
        className="pointer-events-none fixed left-[84px] top-[72px] z-20 flex w-[276px] flex-col gap-3"
      >
        {/* Header + Search Card */}
        <div className="pointer-events-auto ion-paper p-5">
          <h1 className="text-[28px] font-normal leading-tight tracking-[-0.02em] text-ink">
            Fleet Pulse
          </h1>
          <p className="mt-0.5 text-[15px] font-normal text-muted">{CITY_CAMERA[city].label}</p>

          <form onSubmit={handleSearchSubmit} className="mt-4">
            <label htmlFor="ion-map-search" className="visually-hidden">
              Search vehicle ID or H3 hex
            </label>
            <div className="ion-stone flex items-center gap-2 px-3 py-2">
              <Search className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
              <input
                id="ion-map-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="SEARCH VAN OR HEX"
                className="w-full bg-transparent font-mono text-[11px] uppercase tracking-wider text-ink placeholder:text-muted/80 focus:outline-none"
              />
            </div>
          </form>
        </div>

        {/* Active Layers Card */}
        <div className="pointer-events-auto ion-paper p-4">
          <p className="font-mono text-[10px] font-medium tracking-[0.12em] text-muted uppercase">
            :: ACTIVE LAYERS
          </p>
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {(
              [
                { key: 'hazards', label: 'HAZARDS', cls: 'bg-terracotta/20 text-ink border-terracotta/40' },
                { key: 'deficits', label: 'DEFICITS', cls: 'bg-chartreuse/70 text-ink border-ink/15' },
                { key: 'chargers', label: 'CHARGERS', cls: 'bg-sage/25 text-ink border-sage/40' },
                { key: 'handoffs', label: 'HANDOFFS', cls: 'bg-periwinkle/25 text-ink border-periwinkle/40' },
              ] as const
            ).map((chip) => {
              const on = layers[chip.key];
              return (
                <button
                  key={chip.key}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setLayers((prev) => ({ ...prev, [chip.key]: !prev[chip.key] }))}
                  className={`min-h-[28px] rounded-full border px-2.5 font-mono text-[10px] font-medium tracking-wider transition-all cursor-pointer ${
                    on ? chip.cls : 'border-black/10 bg-stone text-muted opacity-65'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 2 Quiet Stone KPI Tiles */}
        <div className="pointer-events-auto grid grid-cols-2 gap-2.5">
          <div className="ion-paper p-3.5">
            <span className="font-mono text-[10px] tracking-[0.1em] text-muted uppercase">
              ACTIVE VANS
            </span>
            <p className="mt-1 text-2xl font-normal text-ink tabular-nums">
              {twinList.length || 18}
            </p>
            <span className="font-mono text-[10px] text-muted tabular-nums">
              {deficitCount} deficit risk
            </span>
          </div>
          <div className="ion-paper p-3.5">
            <span className="font-mono text-[10px] tracking-[0.1em] text-muted uppercase">
              LIVE HAZARDS
            </span>
            <p
              className={`mt-1 text-2xl font-normal tabular-nums ${
                hazardList.length > 0 ? 'text-terracotta' : 'text-ink'
              }`}
            >
              {hazardList.length}
            </p>
            <span className="font-mono text-[10px] text-muted">H3 res-9</span>
          </div>
        </div>
      </section>

      {/* Bottom-Center Chaos Bench Trigger + Tray */}
      <div className="pointer-events-none fixed inset-x-0 bottom-5 z-20 flex flex-col items-center gap-2.5">
        <AnimatePresence>
          {chaosOpen && (
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className="pointer-events-auto ion-glass flex flex-wrap items-center justify-center gap-1.5 rounded-2xl p-2"
              role="region"
              aria-label="Chaos bench fault injectors"
            >
              {CHAOS_BUTTONS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  disabled={chaosBusy !== null}
                  onClick={() => triggerChaos(btn.id, btn.label)}
                  title={btn.hint}
                  className="flex max-w-[195px] flex-col items-start gap-0.5 rounded-xl bg-paper px-3 py-2 text-left text-ink border border-black/15 hover:bg-chartreuse transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold">
                    <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-terracotta-ink" aria-hidden="true" />
                    <span>{chaosBusy === btn.id ? 'Injecting…' : btn.label}</span>
                  </span>
                  <span className="text-[11px] leading-tight text-muted">{btn.hint}</span>
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        <button
          type="button"
          aria-expanded={chaosOpen}
          onClick={() => setChaosOpen((o) => !o)}
          className="pointer-events-auto flex min-h-[38px] items-center gap-2 rounded-full bg-ink px-4 py-2 font-mono text-[11px] font-medium tracking-[0.1em] text-paper shadow-lg hover:bg-black cursor-pointer"
        >
          <AlertTriangle className="h-3.5 w-3.5 text-chartreuse" aria-hidden="true" />
          <span>SIMULATE FAULT {chaosOpen ? '▾' : '▸'}</span>
        </button>
      </div>

      {/* Bottom-Right Chartreuse Spotlight Card (ONLY on live Condense dispatch) */}
      <AnimatePresence>
        {latestAction && (
          <motion.aside
            key={latestAction.action_id}
            initial={{ opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 340, damping: 26 }}
            aria-label="Latest live Condense dispatch"
            className="fixed bottom-5 right-5 z-20 w-[330px] rounded-[18px] border border-ink/15 bg-chartreuse p-4 text-ink shadow-xl"
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-[10px] font-medium tracking-[0.12em] uppercase">
                :: LIVE DISPATCH · {latestAction.action_type.replaceAll('_', ' ')}
              </span>
              <button
                type="button"
                aria-label="Dismiss dispatch card"
                onClick={() => setDismissedActionId(latestAction.action_id)}
                className="flex min-h-[24px] min-w-[24px] items-center justify-center rounded-full hover:bg-black/10 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1.5 text-[15px] font-medium leading-snug">{latestAction.summary}</p>
            <div className="mt-3 flex items-center justify-between">
              <span className="inline-flex items-center gap-1 rounded-full bg-ink/10 px-2.5 py-1 font-mono text-[10px] font-medium tabular-nums">
                <Zap className="h-3 w-3" aria-hidden="true" />
                {latestAction.est_sla_saved_min}m SLA · ₹{latestAction.est_cost_avoided_inr} saved
              </span>
              <button
                type="button"
                onClick={() => {
                  const v = twins[latestAction.primary_vehicle_id];
                  if (v && mapRef.current) {
                    mapRef.current.flyTo({ center: [v.lon, v.lat], zoom: 14.4, duration: 850 });
                  }
                  onSelectVehicle(latestAction.primary_vehicle_id);
                }}
                className="inline-flex min-h-[28px] items-center gap-1 rounded-full bg-ink px-3 py-1 font-mono text-[10px] font-medium text-paper hover:bg-black cursor-pointer"
              >
                <span>TWIN</span>
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>

      {/* Single polite live-region announcer for Chaos triggers */}
      <p role="status" aria-live="polite" className="visually-hidden">
        {statusMsg}
      </p>
    </main>
  );
}
