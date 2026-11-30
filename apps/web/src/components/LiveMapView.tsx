import { useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { H3HexagonLayer } from '@deck.gl/geo-layers';
import { cellToLatLng } from 'h3-js';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpRight,
  Minus,
  Plus,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import type {
  AgentAutopilotState,
  AgentBriefing,
  AgentDraftResult,
  AgentEvidence,
  ChargerTruth,
  CityId,
  DispatchAction,
  HazardGeofence,
  SessionTotals,
  VehicleTwin,
} from '../types';
import type { AskTurn } from '../hooks/useIonAgent';
import { CommsDraftModal } from './CommsDraftModal';
import { Button, Sticker, Tile, Window } from './ui';

const SIM_BASE = import.meta.env.VITE_SIM_URL || 'http://localhost:8001';
const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const MAP_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const OVERRIDE_REASONS = ['Driver unavailable', 'Charger known bad', 'Customer priority', 'Other'];

const MUMBAI_CAMERA = {
  center: [72.861, 19.063] as [number, number],
  bounds: [
    [72.816, 18.995],
    [72.907, 19.131],
  ] as [[number, number], [number, number]],
  zoom: 11.8,
};

const CHAOS_BUTTONS = [
  { id: 'single-car-bump', label: '1-Car Bump', hint: 'A single spike is ignored.' },
  { id: 'swarm-hazard', label: 'Swarm Hazard', hint: '3 vans confirm a road hazard.' },
  { id: 'ghost-charger', label: 'Ghost Charger', hint: 'Charger lies available; fleet catches 0 A dwell.' },
  { id: 'afternoon-charge-cliff', label: '2 PM Cliff', hint: 'Charging rush gets staggered.' },
  { id: 'corrupt-can-and-tunnel', label: 'Corrupt + Tunnel', hint: 'Bad & late data quarantined to DLQ.' },
];

const URGENCY_RANK: Record<string, number> = {
  CRITICAL: 0,
  HIGH: 1,
  NORMAL: 2,
};

const URGENCY_TONE: Record<string, 'terracotta' | 'amber' | 'stone'> = {
  CRITICAL: 'terracotta',
  HIGH: 'amber',
  NORMAL: 'stone',
};

interface LiveMapViewProps {
  city: CityId;
  twins: Record<string, VehicleTwin>;
  hazards: Record<string, HazardGeofence>;
  chargers: Record<string, ChargerTruth>;
  actions: DispatchAction[];
  sessionTotals: SessionTotals;
  briefing: AgentBriefing | null;
  briefingBusy: boolean;
  onRefreshBriefing: () => void;
  askHistory: AskTurn[];
  onAskIon: (q: string) => void;
  onDraftComms: (actionId: string, lang: 'en' | 'hi' | 'mr') => Promise<AgentDraftResult | null>;
  autopilot: AgentAutopilotState;
  onToggleAutopilot: (enabled: boolean) => void;
  onLogActivity: (payload: { kind: string; action_id?: string; vehicle_id?: string; message: string }) => void;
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

function CountdownRing({ deadlineMs, nowMs }: { deadlineMs: number; nowMs: number }) {
  const totalSec = 120;
  const remSec = Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
  const frac = Math.min(1, remSec / totalSec);
  const r = 10;
  const c = 2 * Math.PI * r;
  return (
    <div className="inline-flex items-center gap-1" title={`${remSec}s until decision expires`}>
      <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r={r} fill="#F5F4EF" stroke="#181A18" strokeWidth="2" />
        <circle
          cx="12"
          cy="12"
          r={r - 2}
          fill="none"
          stroke={remSec <= 25 ? '#E46A4D' : '#181A18'}
          strokeWidth="2.5"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - frac)}
          transform="rotate(-90 12 12)"
        />
      </svg>
      <span className="font-mono text-[10px] font-bold tabular-nums">{remSec}s</span>
    </div>
  );
}

export function LiveMapView({
  city,
  twins,
  hazards,
  chargers,
  actions,
  sessionTotals,
  briefing,
  briefingBusy,
  onRefreshBriefing,
  askHistory,
  onAskIon,
  onDraftComms,
  autopilot,
  onToggleAutopilot,
  onLogActivity,
  onSelectVehicle,
}: LiveMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const overlayRef = useRef<MapboxOverlay | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const interpRef = useRef<Record<string, InterpPos>>({});
  const trailsRef = useRef<Record<string, [number, number][]>>({});

  const [demoOpen, setDemoOpen] = useState(false);
  const [chaosBusy, setChaosBusy] = useState<string | null>(null);
  const [ackBusyId, setAckBusyId] = useState<string | null>(null);
  const [overrideMenuId, setOverrideMenuId] = useState<string | null>(null);
  const [expandedChains, setExpandedChains] = useState<Record<string, boolean>>({});
  const [showAllActions, setShowAllActions] = useState(false);
  const [selectedChargerId, setSelectedChargerId] = useState<string | null>(null);
  const [swarmType, setSwarmType] = useState<'waterlogging' | 'pothole' | 'brake_zone'>('waterlogging');
  const [askInput, setAskInput] = useState('');
  const [askExpanded, setAskExpanded] = useState(false);
  const [draftAction, setDraftAction] = useState<DispatchAction | null>(null);
  const [approvedOfferAction, setApprovedOfferAction] = useState<DispatchAction | null>(null);
  const [rightTab, setRightTab] = useState<'queue' | 'activity'>('queue');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [statusMsg, setStatusMsg] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const twinList = useMemo(() => Object.values(twins), [twins]);
  const allProofHazards = useMemo(
    () =>
      Object.values(hazards)
        .filter((h) => h.status !== 'EXPIRED')
        .sort((a, b) => b.spawned_ts_ms - a.spawned_ts_ms),
    [hazards],
  );
  const liveHazards = useMemo(
    () => allProofHazards.filter((h) => h.status === 'ACTIVE' || h.status === 'CLEARING'),
    [allProofHazards],
  );
  const mapHazards = useMemo(
    () => allProofHazards.filter((h) => h.status !== 'EXPIRED_UNCONFIRMED'),
    [allProofHazards],
  );
  const chargerList = useMemo(() => Object.values(chargers), [chargers]);

  // Open actions sorted by urgency then deadline
  const sortedActions = useMemo(() => {
    const rankStatus = (s?: string) => (s === 'PROPOSED' ? 0 : s === 'APPROVED' ? 1 : 2);
    return [...actions].sort((a, b) => {
      const sa = rankStatus(a.status);
      const sb = rankStatus(b.status);
      if (sa !== sb) return sa - sb;
      const ua = URGENCY_RANK[a.urgency ?? 'HIGH'] ?? 1;
      const ub = URGENCY_RANK[b.urgency ?? 'HIGH'] ?? 1;
      if (ua !== ub) return ua - ub;
      const da = a.decision_deadline_ts_ms ?? a.created_ts_ms + 120_000;
      const db = b.decision_deadline_ts_ms ?? b.created_ts_ms + 120_000;
      return da - db;
    });
  }, [actions]);

  const openActionVids = useMemo(
    () =>
      new Set(
        actions
          .filter((a) => !a.status || a.status === 'PROPOSED' || a.status === 'APPROVED')
          .map((a) => a.primary_vehicle_id),
      ),
    [actions],
  );

  // Classify every van: NEEDS ACTION / WATCH / ON TRACK
  const fleetCounts = useMemo(() => {
    let needsAction = 0;
    let watch = 0;
    let onTrack = 0;
    for (const t of twinList) {
      if (openActionVids.has(t.vehicle_id) || t.manifest_deficit_kwh <= -1.0) {
        needsAction++;
      } else if (t.manifest_deficit_kwh < 0.0 || t.hazard_ahead) {
        watch++;
      } else {
        onTrack++;
      }
    }
    return { needsAction, watch, onTrack, total: twinList.length || 18 };
  }, [twinList, openActionVids]);

  // Local deterministic briefing fallback (replaced by ION Agent SSE in P1)
  const localBriefing = useMemo(() => {
    const proposed = sortedActions.filter((a) => !a.status || a.status === 'PROPOSED');
    const watchVans = twinList.filter(
      (t) => !openActionVids.has(t.vehicle_id) && t.manifest_deficit_kwh > -1.0 && t.manifest_deficit_kwh < 0.0,
    );
    const priorities: {
      rank: number;
      headline: string;
      why: string;
      entity: AgentEvidence;
    }[] = [];

    for (const act of proposed.slice(0, 3)) {
      priorities.push({
        rank: priorities.length + 1,
        headline: `${act.primary_vehicle_id}: ${act.action_type.replaceAll('_', ' ')}`,
        why: act.if_ignored?.text ?? act.summary,
        entity: { type: 'van', id: act.primary_vehicle_id },
      });
    }
    if (priorities.length < 3) {
      for (const h of liveHazards.slice(0, 3 - priorities.length)) {
        priorities.push({
          rank: priorities.length + 1,
          headline: `${h.place_name || h.h3_index.slice(0, 8)} · ${h.hazard_type}`,
          why: `Confirmed by ${h.confirming_vehicles.length} vans; active geofence.`,
          entity: { type: 'hazard', id: h.h3_index },
        });
      }
    }
    if (priorities.length < 3) {
      for (const w of watchVans.slice(0, 3 - priorities.length)) {
        priorities.push({
          rank: priorities.length + 1,
          headline: `${w.vehicle_id} on watch (${w.manifest_deficit_kwh.toFixed(1)} kWh)`,
          why: 'Near zero margin — monitoring before dispatch.',
          entity: { type: 'van', id: w.vehicle_id },
        });
      }
    }

    let tone: 'OK' | 'WATCH' | 'ACTION' = 'OK';
    let headline = `All ${fleetCounts.total} vans on track across Mumbai.`;
    if (proposed.length > 0) {
      tone = 'ACTION';
      const top = proposed[0];
      const eta = top.if_ignored?.breach_eta_min;
      headline = `${fleetCounts.onTrack} of ${fleetCounts.total} vans on track. ${top.primary_vehicle_id} needs action${eta ? ` (~${Math.round(eta)}m)` : ''}.`;
    } else if (fleetCounts.watch > 0 || liveHazards.length > 0) {
      tone = 'WATCH';
      headline = `${fleetCounts.onTrack} of ${fleetCounts.total} vans on track; ${fleetCounts.watch || liveHazards.length} watch item${(fleetCounts.watch || liveHazards.length) === 1 ? '' : 's'}.`;
    }

    return { tone, headline, priorities };
  }, [fleetCounts, liveHazards, openActionVids, sortedActions, twinList]);

  const sortedFleet = useMemo(() => {
    const score = (t: VehicleTwin) => {
      if (openActionVids.has(t.vehicle_id) || t.manifest_deficit_kwh <= -1.0) return 0;
      if (t.manifest_deficit_kwh < 0.0 || t.hazard_ahead) return 1;
      if (t.is_charging) return 2;
      return 3;
    };
    return [...twinList].sort((a, b) => {
      const sa = score(a);
      const sb = score(b);
      if (sa !== sb) return sa - sb;
      return a.manifest_deficit_kwh - b.manifest_deficit_kwh;
    });
  }, [twinList, openActionVids]);

  const flyToEntity = (entity: AgentEvidence) => {
    const map = mapRef.current;
    if (!map) return;
    if (entity.type === 'van') {
      const v = twins[entity.id];
      if (v) map.flyTo({ center: [v.lon, v.lat], zoom: 14.3, duration: 700 });
    } else if (entity.type === 'hazard') {
      const h = hazards[entity.id] ?? Object.values(hazards).find((x) => x.hazard_id === entity.id);
      if (h) {
        const [lat, lon] = cellToLatLng(h.h3_index);
        map.flyTo({ center: [lon, lat], zoom: 14.5, duration: 700 });
      }
    } else if (entity.type === 'charger') {
      const c = chargers[entity.id];
      if (c) {
        setSelectedChargerId(c.charger_id);
        map.flyTo({ center: [c.lon, c.lat], zoom: 14.5, duration: 700 });
      }
    }
  };

  // Track vehicle interpolation & short motion trails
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

  const fitCorridor = (map: maplibregl.Map, duration = 800) => {
    map.fitBounds(MUMBAI_CAMERA.bounds, {
      padding: { top: 82, bottom: 72, left: 396, right: 382 },
      pitch: 40,
      bearing: -10,
      duration,
    });
  };

  // Initialize CARTO Dark Matter MapLibre + deck.gl overlay once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: MAP_STYLE,
      center: MUMBAI_CAMERA.center,
      zoom: MUMBAI_CAMERA.zoom,
      pitch: 40,
      bearing: -10,
      maxPitch: 65,
      attributionControl: { compact: true },
    });

    map.on('style.load', () => {
      const style = map.getStyle();
      for (const layer of style?.layers || []) {
        const lid = layer.id.toLowerCase();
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
          /* ignore */
        }
      }
      fitCorridor(map, 0);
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
  }, []);

  // 60fps deck.gl render loop (vans + pulsing action rings + trails + H3 hazards + arcs)
  useEffect(() => {
    let rafId = 0;
    const renderFrame = () => {
      const overlay = overlayRef.current;
      if (overlay) {
        const now = performance.now();
        const pulse = (Math.sin(now / 260) + 1) * 0.5;
        const vansData = Object.values(interpRef.current).map((item) => {
          const p = Math.min(1, (now - item.t0) / 480);
          const lon = item.fromLon + (item.toLon - item.fromLon) * p;
          const lat = item.fromLat + (item.toLat - item.fromLat) * p;
          return { ...item.twin, lon, lat };
        });

        const partnerIds = new Set(sortedActions.slice(0, 8).map((a) => a.partner_vehicle_id).filter(Boolean));
        const actionVans = vansData.filter(
          (v) => openActionVids.has(v.vehicle_id) || v.manifest_deficit_kwh <= -1.0,
        );

        const proposedSegments: { path: [number, number][] }[] = [];
        const approvedPaths: { path: [number, number][] }[] = [];
        for (const act of sortedActions.slice(0, 8)) {
          if (act.status === 'OVERRIDDEN' || act.status === 'EXPIRED_UNACTIONED') continue;
          if (act.status === 'RESOLVED' && Date.now() - act.created_ts_ms > 240_000) continue;
          const pv = twins[act.primary_vehicle_id];
          if (!pv) continue;
          const isSolid = act.status === 'APPROVED' || act.status === 'RESOLVED';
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
            const curves = buildCurvePaths(s, d, !isSolid);
            for (const c of curves) {
              if (isSolid) approvedPaths.push({ path: c });
              else proposedSegments.push({ path: c });
            }
          }
        }

        const trailData = vansData
          .map((v) => ({
            id: v.vehicle_id,
            urgent: openActionVids.has(v.vehicle_id) || v.manifest_deficit_kwh <= -1.0,
            path: [...(trailsRef.current[v.vehicle_id] ?? []), [v.lon, v.lat] as [number, number]],
          }))
          .filter((t) => t.path.length >= 2);

        const pendingHexes = mapHazards.filter((h) => h.status === 'PENDING');
        const activeHexes = mapHazards.filter((h) => h.status !== 'PENDING');

        const deckLayers = [
          new H3HexagonLayer<HazardGeofence>({
            id: 'ion-h3-pending',
            data: pendingHexes,
            pickable: true,
            wireframe: true,
            filled: true,
            extruded: false,
            getHexagon: (d) => d.h3_index,
            getFillColor: [141, 132, 242, 40],
            getLineColor: [242, 181, 68, 255],
            lineWidthMinPixels: 2.5,
          }),
          new H3HexagonLayer<HazardGeofence>({
            id: 'ion-h3-hazards',
            data: activeHexes,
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
            getColor: (d: { urgent: boolean }) => (d.urgent ? [228, 106, 77, 220] : [245, 244, 239, 75]),
            getWidth: (d: { urgent: boolean }) => (d.urgent ? 4 : 2),
            widthMinPixels: 2,
            capRounded: true,
            jointRounded: true,
          }),
          new PathLayer({
            id: 'ion-arcs-proposed',
            data: proposedSegments,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: [141, 132, 242, 185],
            getWidth: 3,
            widthMinPixels: 2.5,
            capRounded: true,
          }),
          new PathLayer({
            id: 'ion-arcs-approved',
            data: approvedPaths,
            getPath: (d: { path: [number, number][] }) => d.path,
            getColor: [220, 243, 118, 255],
            getWidth: 4.5,
            widthMinPixels: 4,
            capRounded: true,
          }),
          // Pulsing halo for vans needing action
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-pulse',
            data: actionVans,
            radiusUnits: 'pixels',
            stroked: true,
            filled: false,
            lineWidthMinPixels: 2.5,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 14 + pulse * 10,
            getLineColor: [228, 106, 77, Math.round(230 - pulse * 140)],
          }),
          // Status-colored outer ring (dim nominal vans so action vans stand out)
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-ring',
            data: vansData,
            radiusUnits: 'meters',
            radiusMinPixels: 9,
            stroked: true,
            filled: true,
            lineWidthMinPixels: 2,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: (d) => (openActionVids.has(d.vehicle_id) || d.manifest_deficit_kwh <= -1.0 ? 96 : 64),
            getLineColor: [24, 26, 24, 255],
            getFillColor: (d) => {
              if (openActionVids.has(d.vehicle_id) || d.manifest_deficit_kwh <= -1.0) return [228, 106, 77, 255];
              if (d.manifest_deficit_kwh < 0) return [242, 181, 68, 235];
              if (partnerIds.has(d.vehicle_id)) return [141, 132, 242, 240];
              if (d.is_charging) return [220, 243, 118, 240];
              return [110, 158, 117, 150];
            },
          }),
          // Paper dot core
          new ScatterplotLayer<VehicleTwin>({
            id: 'ion-vans-core',
            data: vansData,
            pickable: true,
            radiusUnits: 'meters',
            radiusMinPixels: 5.5,
            stroked: true,
            lineWidthMinPixels: 1.5,
            getPosition: (d) => [d.lon, d.lat],
            getRadius: 42,
            getLineColor: [24, 26, 24, 255],
            getFillColor: (d) =>
              openActionVids.has(d.vehicle_id) || d.manifest_deficit_kwh <= -1.0
                ? [245, 244, 239, 255]
                : [245, 244, 239, 175],
            onClick: (info) => {
              if (info.object) onSelectVehicle(info.object.vehicle_id);
            },
          }),
        ];

        overlay.setProps({ layers: deckLayers });
      }
      rafId = requestAnimationFrame(renderFrame);
    };
    rafId = requestAnimationFrame(renderFrame);
    return () => cancelAnimationFrame(rafId);
  }, [chargers, mapHazards, onSelectVehicle, openActionVids, sortedActions, twins]);

  // DOM Markers: Charger pins, Hazard labels (name + type + TTL), and Action-van labels
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    for (const ch of chargerList) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'flex flex-col items-center pointer-events-auto select-none cursor-pointer focus:outline-none';
      const isGhost = ch.verified_status === 'GHOST';
      const badgeColor =
        isGhost
          ? 'bg-terracotta text-ink'
          : ch.verified_status === 'DERATED'
            ? 'bg-amber text-ink'
            : ch.verified_status === 'SUSPECT'
              ? 'bg-periwinkle text-ink'
              : 'bg-sage text-ink';
      const label =
        isGhost
          ? `<span class="line-through opacity-75">API: AVAIL</span> · GHOST`
          : ch.verified_status === 'DERATED'
            ? `${Math.round(ch.effective_kw)}kW DERATED`
            : `${Math.round(ch.effective_kw)} kW ✓`;

      el.innerHTML = `
        <div class="px-2 py-0.5 rounded-[7px] text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18] ${badgeColor}">${label}</div>
        <div class="w-0.5 h-3 bg-paper"></div>
        <div class="w-2 h-2 rounded-[2px] bg-paper border-2 border-ink"></div>
      `;
      el.title = `${ch.name} (${ch.verified_status}) — click for fleet truth evidence`;
      el.onclick = () => setSelectedChargerId(ch.charger_id);
      markersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([ch.lon, ch.lat]).addTo(map),
      );
    }

    for (const haz of mapHazards) {
      const [lat, lon] = cellToLatLng(haz.h3_index);
      const el = document.createElement('div');
      el.className = 'flex flex-col items-center pointer-events-none select-none';
      const namePart = haz.place_name ? `${haz.place_name} · ` : '';
      if (haz.status === 'PENDING') {
        const cnt = haz.confirming_count ?? haz.confirming_vehicles.length;
        el.innerHTML = `
          <div class="px-2 py-0.5 rounded-[7px] bg-amber text-ink text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18]">${namePart}${cnt}/3 PENDING</div>
          <div class="w-0.5 h-3 bg-amber"></div>
          <div class="w-2 h-2 rounded-[2px] bg-amber border-2 border-ink"></div>
        `;
      } else {
        el.innerHTML = `
          <div class="px-2 py-0.5 rounded-[7px] bg-paper text-ink text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18]">${namePart}${haz.hazard_type} · ${formatTtl(haz.expires_ts_ms)}</div>
          <div class="w-0.5 h-5 bg-terracotta"></div>
          <div class="w-2.5 h-2.5 rounded-[2px] bg-terracotta border-2 border-ink"></div>
        `;
      }
      markersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([lon, lat]).addTo(map),
      );
    }

    // Label vans needing action directly on the map
    for (const v of twinList) {
      if (!openActionVids.has(v.vehicle_id) && v.manifest_deficit_kwh > -1.0) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pointer-events-auto cursor-pointer select-none -translate-y-4';
      el.innerHTML = `
        <div class="px-1.5 py-0.5 rounded-[6px] bg-terracotta text-ink text-[10px] font-mono font-bold border-2 border-ink shadow-[2px_2px_0_#181A18] animate-pulse">
          ${v.vehicle_id} · ${v.manifest_deficit_kwh.toFixed(1)}kWh
        </div>
      `;
      el.onclick = () => onSelectVehicle(v.vehicle_id);
      markersRef.current.push(
        new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([v.lon, v.lat]).addTo(map),
      );
    }
  }, [chargerList, mapHazards, nowMs, onSelectVehicle, openActionVids, twinList]);

  const triggerChaos = async (id: string, label: string) => {
    setChaosBusy(id);
    try {
      const qs = id === 'swarm-hazard' ? `city=${city}&type=${swarmType}` : `city=${city}`;
      const res = await fetch(`${SIM_BASE}/chaos/${id}?${qs}`, { method: 'POST' });
      const data = await res.json();
      setStatusMsg(`${label} injected into Condense (${city})`);
      if (data.lat && data.lon && mapRef.current) {
        mapRef.current.flyTo({ center: [data.lon, data.lat], zoom: 13.4, duration: 750 });
      }
    } catch {
      setStatusMsg(`Simulator unreachable at ${SIM_BASE}`);
    } finally {
      setChaosBusy(null);
    }
  };

  const handleAck = async (act: DispatchAction, decision: 'APPROVED' | 'OVERRIDDEN', reason?: string) => {
    const actionId = act.action_id;
    setAckBusyId(actionId);
    setOverrideMenuId(null);
    try {
      await fetch(`${API_BASE}/api/actions/${actionId}/ack`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision, reason: reason ?? null, decided_by: 'dispatcher' }),
      });
      setStatusMsg(`Action ${actionId} -> ${decision}`);
      onLogActivity({
        kind: decision === 'APPROVED' ? 'DISPATCHER_APPROVE' : 'DISPATCHER_OVERRIDE',
        action_id: actionId,
        vehicle_id: act.primary_vehicle_id,
        message:
          decision === 'APPROVED'
            ? `Dispatcher approved ${act.action_type} for ${act.primary_vehicle_id}.`
            : `Dispatcher overrode ${act.primary_vehicle_id} (${reason || 'Other'}).`,
      });
      if (decision === 'APPROVED') {
        setApprovedOfferAction(act);
      }
    } catch {
      setStatusMsg(`ws-bridge unreachable at ${API_BASE}`);
    } finally {
      setAckBusyId(null);
    }
  };

  const atRiskInr =
    sessionTotals.cost_of_inaction_inr +
    actions
      .filter((a) => !a.status || a.status === 'PROPOSED')
      .reduce((s, a) => s + a.est_cost_avoided_inr, 0);
  const selectedCharger = selectedChargerId ? chargers[selectedChargerId] : null;
  const prioritizedActions = useMemo(() => {
    return [...sortedActions].sort((a, b) => {
      const ea = autopilot.decisions[a.action_id]?.decision === 'ESCALATE' && a.status === 'PROPOSED' ? 0 : 1;
      const eb = autopilot.decisions[b.action_id]?.decision === 'ESCALATE' && b.status === 'PROPOSED' ? 0 : 1;
      return ea - eb;
    });
  }, [autopilot.decisions, sortedActions]);
  const visibleActions = showAllActions ? prioritizedActions : prioritizedActions.slice(0, 3);
  const hiddenActionCount = Math.max(0, prioritizedActions.length - 3);

  const activeBriefing = briefing ?? {
    headline: localBriefing.headline,
    tone: localBriefing.tone,
    counts: {
      needs_action: fleetCounts.needsAction,
      watch: fleetCounts.watch,
      on_track: fleetCounts.onTrack,
    },
    priorities: localBriefing.priorities.map((p) => ({
      ...p,
      consequence_if_ignored: p.why,
      action_id: null,
      deadline_ts_ms: null,
    })),
    all_clear_note: null,
    evidence: [],
    model_chip: 'RULES · LLM offline',
    generated_ts_ms: nowMs,
  };

  return (
    <main className="relative h-full w-full overflow-hidden bg-night">
      {/* Night City MapLibre Canvas */}
      <div ref={containerRef} className="h-full w-full" aria-label="Mumbai fleet dispatch map" />

      {/* Top-Right Totals Strip + Map Controls + DEMO CONTROLS Drawer Toggle */}
      <div className="pointer-events-none fixed right-4 top-[62px] z-20 flex flex-wrap items-center justify-end gap-2">
        <Tile
          tone="paper"
          shadowOn="night"
          className="pointer-events-auto hidden lg:flex items-center gap-3 px-3 py-1.5"
        >
          <div className="flex flex-col" title="Realized savings today from approved & resolved interventions">
            <span className="font-mono text-[8px] font-bold tracking-wider text-muted uppercase">SAVED TODAY</span>
            <span className="font-mono text-[12px] font-bold text-sage-ink tabular-nums">
              ₹{sessionTotals.realized_inr}
            </span>
          </div>
          <span className="h-5 w-[1.5px] bg-ink/20" aria-hidden="true" />
          <div className="flex flex-col" title="Estimated SLA & tow loss if open actions are ignored">
            <span className="font-mono text-[8px] font-bold tracking-wider text-muted uppercase">AT RISK</span>
            <span className="font-mono text-[12px] font-bold text-terracotta-ink tabular-nums">
              ₹{atRiskInr}
            </span>
          </div>
          <span className="h-5 w-[1.5px] bg-ink/20" aria-hidden="true" />
          <div className="flex flex-col" title="Total customer delivery SLA minutes preserved today">
            <span className="font-mono text-[8px] font-bold tracking-wider text-muted uppercase">SLA MIN SAVED</span>
            <span className="font-mono text-[12px] font-bold text-ink tabular-nums">
              {sessionTotals.sla_min_saved}m
            </span>
          </div>
          <span className="h-5 w-[1.5px] bg-ink/20" aria-hidden="true" />
          <div className="flex flex-col" title="Dead/ghost chargers caught by fleet probes before a van drove there">
            <span className="font-mono text-[8px] font-bold tracking-wider text-muted uppercase">BAD-CHARGER TRIPS AVOIDED</span>
            <span className="font-mono text-[12px] font-bold text-ink tabular-nums">
              {sessionTotals.wasted_trips_avoided}
            </span>
          </div>
        </Tile>

        <Tile
          tone="paper"
          shadowOn="night"
          className="pointer-events-auto flex items-center gap-0.5 rounded-[12px] p-1"
        >
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => mapRef.current?.zoomOut()}
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => mapRef.current?.zoomIn()}
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            aria-label="Fit corridor bounds"
            title="Fit all 18 Mumbai vans"
            onClick={() => mapRef.current && fitCorridor(mapRef.current, 650)}
            className="flex min-h-[26px] min-w-[26px] items-center justify-center rounded-[8px] text-ink hover:bg-stone cursor-pointer"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
              <path d="M2 5V2h3M11 2h3v3M14 11v3h-3M5 14H2v-3" />
            </svg>
          </button>
        </Tile>

        <Button
          variant={autopilot.enabled ? 'terracotta' : 'stone'}
          size="sm"
          shadowOn="night"
          aria-pressed={autopilot.enabled}
          onClick={() => onToggleAutopilot(!autopilot.enabled)}
          title={autopilot.enabled ? 'Kill switch: disable ION Agent Autopilot immediately' : 'Enable ION Agent Autopilot (auto-approves low-risk advisories & verified splash charges <= ₹2,000)'}
          className="pointer-events-auto"
        >
          <span className={`h-2 w-2 rounded-full border border-ink ${autopilot.enabled ? 'bg-chartreuse animate-pulse' : 'bg-paper'}`} />
          <span>{autopilot.enabled ? 'AUTOPILOT ON · STOP' : 'AUTOPILOT OFF'}</span>
        </Button>

        <Button
          variant={demoOpen ? 'ink' : 'stone'}
          size="sm"
          shadowOn="night"
          aria-expanded={demoOpen}
          onClick={() => setDemoOpen((o) => !o)}
          className="pointer-events-auto"
        >
          <span className="font-mono text-[11px] leading-none" aria-hidden="true">⚙</span>
          <span>DEMO CONTROLS</span>
        </Button>
      </div>

      {/* Collapsed DEMO CONTROLS Drawer (docked over right rail, never covers center map) */}
      <AnimatePresence>
        {demoOpen && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.15 }}
            className="fixed right-4 top-[112px] z-30 w-[356px]"
            role="region"
            aria-label="Demo scenario fault injectors"
          >
            <Window
              title="DEMO_CONTROLS // SANDBOX INJECTORS"
              headerTone="ink"
              titleFont="wide"
              collapsible={false}
              onClose={() => setDemoOpen(false)}
              bodyClassName="p-3 space-y-2.5 bg-paper"
            >
              <div className="grid grid-cols-1 gap-1.5">
                {CHAOS_BUTTONS.map((btn) => (
                  <button
                    key={btn.id}
                    type="button"
                    disabled={chaosBusy !== null}
                    onClick={() => triggerChaos(btn.id, btn.label)}
                    className="flex items-start justify-between gap-2 rounded-[9px] border-2 border-ink bg-stone px-2.5 py-1.5 text-left text-ink shadow-[2px_2px_0_#181A18] hover:bg-chartreuse transition-colors duration-150 cursor-pointer disabled:opacity-50"
                  >
                    <div>
                      <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase">
                        <ShieldAlert className="h-3 w-3 shrink-0 text-terracotta-ink" aria-hidden="true" />
                        <span>{chaosBusy === btn.id ? 'INJECTING…' : btn.label}</span>
                      </div>
                      <p className="text-[10px] text-muted leading-tight mt-0.5">{btn.hint}</p>
                    </div>
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-ink/20 pt-2 font-mono text-[9px]">
                <span className="uppercase font-bold text-muted">Swarm type:</span>
                <div className="flex gap-1">
                  {(['waterlogging', 'pothole', 'brake_zone'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSwarmType(t)}
                      className={`rounded border border-ink px-1.5 py-0.5 font-bold uppercase cursor-pointer ${
                        swarmType === t ? 'bg-ink text-paper' : 'bg-stone text-ink'
                      }`}
                    >
                      {t.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            </Window>
          </motion.div>
        )}
      </AnimatePresence>

      {/* LEFT COLUMN: BRIEFING + COMPACT FLEET BOARD + COLLAPSIBLE SWARM_PROOF */}
      <section
        aria-label="Shift briefing and fleet board"
        className="pointer-events-none fixed left-[72px] top-[62px] bottom-3 z-20 flex w-[310px] flex-col gap-2 overflow-hidden"
      >
        {/* BRIEFING Card (P1 Agent Shift Briefing) */}
        <Tile tone="paper" shadowOn="night" className="pointer-events-auto p-3 space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[11px] font-bold text-ink" aria-hidden="true">✦</span>
              <span className="font-wide text-[10px] font-bold">
                SHIFT BRIEFING
              </span>
            </div>
            <div className="flex items-center gap-1">
              <span
                className={`rounded-[5px] border border-ink px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase ${
                  activeBriefing.model_chip.includes('FALLBACK')
                    ? 'bg-amber text-ink'
                    : activeBriefing.model_chip.includes('RULES')
                      ? 'bg-stone text-ink'
                      : 'bg-sage text-ink'
                }`}
              >
                {activeBriefing.model_chip}
              </span>
              <button
                type="button"
                disabled={briefingBusy}
                onClick={onRefreshBriefing}
                title="Refresh Shift Briefing"
                className="rounded-[5px] border border-ink bg-stone px-1.5 py-0.5 font-mono text-[9px] font-bold hover:bg-chartreuse cursor-pointer disabled:opacity-50"
              >
                {briefingBusy ? '…' : '↻'}
              </button>
            </div>
          </div>

          <p className="text-[13px] font-bold leading-snug text-ink">
            {activeBriefing.headline}
          </p>

          {/* Counters: NEEDS ACTION / WATCH / ON TRACK */}
          <div className="grid grid-cols-3 gap-1.5 font-mono text-center">
            <div className={`rounded-[8px] border border-ink px-1.5 py-1 ${activeBriefing.counts.needs_action > 0 ? 'bg-terracotta' : 'bg-stone'}`}>
              <div className="text-[15px] font-bold leading-none tabular-nums">{activeBriefing.counts.needs_action}</div>
              <div className="text-[8px] font-bold uppercase mt-0.5">NEEDS ACTION</div>
            </div>
            <div className={`rounded-[8px] border border-ink px-1.5 py-1 ${activeBriefing.counts.watch > 0 ? 'bg-amber' : 'bg-stone'}`}>
              <div className="text-[15px] font-bold leading-none tabular-nums">{activeBriefing.counts.watch}</div>
              <div className="text-[8px] font-bold uppercase mt-0.5">WATCH</div>
            </div>
            <div className="rounded-[8px] border border-ink bg-sage/75 px-1.5 py-1">
              <div className="text-[15px] font-bold leading-none tabular-nums">{activeBriefing.counts.on_track}</div>
              <div className="text-[8px] font-bold uppercase mt-0.5">ON TRACK</div>
            </div>
          </div>

          {/* Up to 3 Clickable Priorities */}
          {activeBriefing.priorities.length > 0 && (
            <div className="space-y-1 border-t border-ink/15 pt-1.5">
              {activeBriefing.priorities.slice(0, 3).map((p) => (
                <button
                  key={`${p.rank}-${p.entity.id}`}
                  type="button"
                  onClick={() => flyToEntity(p.entity)}
                  className="w-full rounded-[8px] border border-ink bg-stone px-2 py-1 text-left hover:bg-chartreuse transition-colors duration-150 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[10px] font-bold">
                    <span className="truncate">#{p.rank} {p.headline}</span>
                    <span className="text-[9px] text-muted shrink-0">FLY →</span>
                  </div>
                  <p className="text-[10px] text-muted leading-tight truncate">{p.why}</p>
                </button>
              ))}
            </div>
          )}
        </Tile>

        {/* Compact Fleet Board (18 vans with status pill, margin, manifest progress bar) */}
        <Window
          title={`FLEET_BOARD (${sortedFleet.length}/18)`}
          headerTone="stone"
          titleFont="wide"
          collapsible={false}
          className="pointer-events-auto flex-1 flex flex-col min-h-0"
          bodyClassName="p-0 flex-1 overflow-y-auto no-scrollbar divide-y divide-ink/15"
        >
          {sortedFleet.length === 0 ? (
            <p className="py-6 text-center font-mono text-[10px] text-muted">:: awaiting van telemetry…</p>
          ) : (
            sortedFleet.map((t) => {
              const isAction = openActionVids.has(t.vehicle_id) || t.manifest_deficit_kwh <= -1.0;
              const isWatch = !isAction && (t.manifest_deficit_kwh < 0.0 || t.hazard_ahead);
              const pillCls = isAction
                ? 'bg-terracotta text-ink'
                : isWatch
                  ? 'bg-amber text-ink'
                  : t.is_charging
                    ? 'bg-chartreuse text-ink'
                    : 'bg-sage text-ink';
              const pillLabel = isAction ? 'ACTION' : isWatch ? 'WATCH' : t.is_charging ? 'CHRG' : 'OK';
              const done = t.manifest_progress?.stops_done ?? 2;
              const total = Math.max(1, t.manifest_progress?.stops_total ?? 7);
              const pct = Math.min(100, Math.round((done / total) * 100));

              return (
                <div
                  key={t.vehicle_id}
                  onClick={() => flyToEntity({ type: 'van', id: t.vehicle_id })}
                  className="flex items-center gap-2 px-2.5 py-1.5 hover:bg-stone cursor-pointer"
                >
                  <span className="font-mono text-[11px] font-bold w-14 shrink-0">{t.vehicle_id}</span>
                  <span className={`rounded-[4px] border border-ink px-1 py-0.5 font-mono text-[8px] font-bold w-12 text-center shrink-0 ${pillCls}`}>
                    {pillLabel}
                  </span>
                  <span
                    className={`font-mono text-[10px] font-bold tabular-nums w-16 text-right shrink-0 ${
                      t.manifest_deficit_kwh < 0 ? 'text-terracotta-ink' : 'text-sage-ink'
                    }`}
                    title="Energy margin (kWh)"
                  >
                    {t.manifest_deficit_kwh >= 0 ? '+' : ''}
                    {t.manifest_deficit_kwh.toFixed(1)}
                  </span>
                  <div className="flex-1 flex items-center gap-1 min-w-0" title={`Stops completed: ${done}/${total}`}>
                    <div className="h-2 flex-1 rounded-[3px] border border-ink bg-stone overflow-hidden">
                      <div className="h-full bg-ink" style={{ width: `${pct}%` }} />
                    </div>
                    <span className="font-mono text-[8px] text-muted tabular-nums">{done}/{total}</span>
                  </div>
                  <button
                    type="button"
                    aria-label={`Open ${t.vehicle_id} detail`}
                    title="Open Van Detail"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectVehicle(t.vehicle_id);
                    }}
                    className="rounded border border-ink/40 p-0.5 hover:bg-ink hover:text-paper cursor-pointer"
                  >
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </Window>

        {/* Compact SWARM_PROOF (collapsed by default unless hazard active/pending) */}
        {allProofHazards.length > 0 && (
          <Window
            title="SWARM_PROOF"
            headerTone={liveHazards.length > 0 ? 'terracotta' : 'stone'}
            titleFont="wide"
            defaultCollapsed={false}
            badge={
              <span className="rounded-[5px] border border-current px-1 py-0.5 font-mono text-[9px] font-bold tabular-nums">
                {allProofHazards.length}
              </span>
            }
            className="pointer-events-auto shrink-0"
            bodyClassName="p-2 space-y-1.5 max-h-[160px] overflow-y-auto no-scrollbar"
          >
            {allProofHazards.slice(0, 3).map((h) => {
              const cnt = h.confirming_count ?? h.confirming_vehicles.length;
              const isLocked = h.status === 'ACTIVE' || h.status === 'CLEARING';
              const isExpiredUnconf = h.status === 'EXPIRED_UNCONFIRMED';
              return (
                <div
                  key={h.h3_index}
                  onClick={() => flyToEntity({ type: 'hazard', id: h.h3_index })}
                  className="cursor-pointer rounded-[8px] border border-ink bg-stone p-1.5 text-ink"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-bold truncate">
                      {h.place_name || h.h3_index.slice(0, 10)}
                    </span>
                    <Sticker
                      tone={isLocked ? 'terracotta' : isExpiredUnconf ? 'ink' : 'amber'}
                      tilt={0}
                      className="text-[8px] shrink-0"
                    >
                      {isLocked ? `${h.hazard_type}` : isExpiredUnconf ? 'EXPIRED 1/3' : `${Math.min(cnt, 3)}/3`}
                    </Sticker>
                  </div>
                  <div className="mt-1 flex items-center justify-between font-mono text-[8px] text-muted tabular-nums">
                    <span>{isExpiredUnconf ? 'UNCONFIRMED' : formatTtl(h.expires_ts_ms)}</span>
                    <span>{h.confirming_vehicles.join(', ')}</span>
                  </div>
                </div>
              );
            })}
          </Window>
        )}
      </section>

      {/* Selected Charger Evidence Card */}
      {selectedCharger && (
        <div className="pointer-events-none fixed left-[396px] top-[62px] z-20 w-[300px]">
          <Window
            title="CHARGER_TRUTH"
            headerTone={selectedCharger.verified_status === 'GHOST' ? 'terracotta' : 'ink'}
            titleFont="wide"
            onClose={() => setSelectedChargerId(null)}
            collapsible={false}
            className="pointer-events-auto"
            bodyClassName="p-3 space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-mono text-[12px] font-bold text-ink">{selectedCharger.name}</p>
                <p className="font-mono text-[10px] text-muted">{selectedCharger.charger_id}</p>
              </div>
              <Sticker tone={selectedCharger.verified_status === 'GHOST' ? 'terracotta' : 'sage'} tilt={0}>
                {selectedCharger.verified_status}
              </Sticker>
            </div>
            <div className="rounded-[8px] border border-ink bg-stone px-2.5 py-1.5 font-mono text-[10px]">
              {selectedCharger.verified_status === 'GHOST' ? (
                <span>
                  <span className="line-through opacity-60">API: {selectedCharger.api_status}</span>{' '}
                  <strong className="text-terracotta-ink">→ FLEET: GHOST (0 A)</strong>
                </span>
              ) : (
                <span>
                  API: {selectedCharger.api_status} · {selectedCharger.effective_kw} kW ({selectedCharger.bays_occupied}/{selectedCharger.bays_total} bays)
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {selectedCharger.ghost_evidence_vehicles.length > 0 ? (
                selectedCharger.ghost_evidence_vehicles.map((vid) => (
                  <span key={vid} className="rounded border border-ink bg-terracotta px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
                    probe {vid} · &gt;6s dwell · 0 A
                  </span>
                ))
              ) : (
                <span className="rounded border border-ink bg-sage px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink">
                  fleet telemetry healthy
                </span>
              )}
            </div>
            <p className="font-mono text-[9px] text-muted">
              Fleet behavior overrides the charger&apos;s own API.
            </p>
          </Window>
        </div>
      )}

      {/* RIGHT COLUMN: ACTION QUEUE / ACTIVITY FEED (P3 + P4) */}
      <div className="pointer-events-none fixed right-4 top-[114px] bottom-3 z-20 w-[356px] flex flex-col">
        <Window
          title="DISPATCH_OPS"
          headerTone="ink"
          titleFont="wide"
          badge={
            <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                onClick={() => setRightTab('queue')}
                className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[9px] font-bold cursor-pointer ${
                  rightTab === 'queue' ? 'bg-chartreuse text-ink' : 'bg-paper/15 text-paper hover:bg-paper/25'
                }`}
              >
                QUEUE ({prioritizedActions.length})
              </button>
              <button
                type="button"
                onClick={() => setRightTab('activity')}
                className={`rounded-[5px] px-1.5 py-0.5 font-mono text-[9px] font-bold cursor-pointer ${
                  rightTab === 'activity' ? 'bg-chartreuse text-ink' : 'bg-paper/15 text-paper hover:bg-paper/25'
                }`}
              >
                FEED ({autopilot.activity.length})
              </button>
            </div>
          }
          className="pointer-events-auto flex flex-col max-h-full"
          bodyClassName="p-2.5 space-y-2 overflow-y-auto no-scrollbar"
        >
          {approvedOfferAction && rightTab === 'queue' && (
            <div className="rounded-[10px] border-2 border-ink bg-chartreuse p-2.5 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-bold uppercase text-ink">
                  Approved {approvedOfferAction.primary_vehicle_id}
                </p>
                <p className="text-[11px] font-semibold text-ink/85 truncate">
                  Send driver &amp; customer notice now?
                </p>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <Button
                  variant="ink"
                  size="sm"
                  onClick={() => {
                    setDraftAction(approvedOfferAction);
                    setApprovedOfferAction(null);
                  }}
                >
                  <span>DRAFT</span>
                </Button>
                <button
                  type="button"
                  onClick={() => setApprovedOfferAction(null)}
                  className="px-1 font-mono text-[12px] font-bold text-ink cursor-pointer"
                >
                  ×
                </button>
              </div>
            </div>
          )}

          {rightTab === 'activity' ? (
            autopilot.activity.length === 0 ? (
              <p className="py-5 text-center font-mono text-[11px] text-muted">
                No activity yet. Approvals, autopilot logs, and sent comms appear here.
              </p>
            ) : (
              autopilot.activity.map((ev) => (
                <div
                  key={ev.id}
                  className="rounded-[10px] border-2 border-ink bg-paper p-2.5 text-ink shadow-[2px_2px_0_#181A18] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 font-mono text-[9px]">
                    <Sticker
                      tone={
                        ev.kind === 'AUTO_APPROVE'
                          ? 'chartreuse'
                          : ev.kind === 'ESCALATE'
                            ? 'terracotta'
                            : ev.kind === 'COMMS_SENT'
                              ? 'sage'
                              : 'stone'
                      }
                      tilt={0}
                      className="text-[8px]"
                    >
                      {ev.kind.replaceAll('_', ' ')}
                    </Sticker>
                    <span className="text-muted tabular-nums">
                      {Math.max(0, Math.floor((nowMs - ev.ts_ms) / 1000))}s ago
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold leading-snug">{ev.message}</p>
                  {ev.model_chip && (
                    <span className="inline-block rounded border border-ink/40 bg-stone px-1 py-0.5 font-mono text-[8px] font-bold">
                      {ev.model_chip}
                    </span>
                  )}
                </div>
              ))
            )
          ) : visibleActions.length === 0 ? (
            <p className="py-5 text-center font-mono text-[11px] text-muted">
              No actions needed — fleet running smoothly.
            </p>
          ) : (
            <>
              {visibleActions.map((act) => {
                const status = act.status ?? 'PROPOSED';
                const isProposed = status === 'PROPOSED';
                const isApproved = status === 'APPROVED';
                const isResolved = status === 'RESOLVED';
                const isOverridden = status === 'OVERRIDDEN';
                const isExpired = status === 'EXPIRED_UNACTIONED';
                const urgency = act.urgency ?? 'HIGH';
                const deadlineMs = act.decision_deadline_ts_ms ?? act.created_ts_ms + 120_000;
                const slaDisplay = isResolved ? (act.realized_sla_saved_min ?? act.est_sla_saved_min) : act.est_sla_saved_min;
                const inrDisplay = isResolved ? (act.realized_cost_avoided_inr ?? act.est_cost_avoided_inr) : act.est_cost_avoided_inr;
                const chainOpen = Boolean(expandedChains[act.action_id]);
                const twin = twins[act.primary_vehicle_id];
                const autoDecision = autopilot.decisions[act.action_id];
                const ignoredText =
                  act.if_ignored?.text ??
                  (twin && twin.shortfall_km && twin.breach_eta_min
                    ? `${act.primary_vehicle_id} strands ~${twin.shortfall_km.toFixed(0)} km short in ~${Math.round(twin.breach_eta_min)} min (≈ ₹${act.est_cost_avoided_inr}).`
                    : `${act.primary_vehicle_id} risks SLA miss if unaddressed (≈ ₹${act.est_cost_avoided_inr}).`);

                const cardBg = isProposed
                  ? 'bg-chartreuse'
                  : isApproved
                    ? 'bg-sage'
                    : isResolved
                      ? 'bg-paper'
                      : 'bg-stone opacity-75';

                return (
                  <div
                    key={act.action_id}
                    onClick={() => flyToEntity({ type: 'van', id: act.primary_vehicle_id })}
                    className={`cursor-pointer rounded-[12px] border-2 border-ink p-2.5 text-ink shadow-[3px_3px_0_#181A18] ${cardBg}`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="flex items-center gap-1 flex-wrap">
                        <Sticker tone={URGENCY_TONE[urgency] ?? 'stone'} tilt={0} className="text-[8px]">
                          {urgency}
                        </Sticker>
                        <Sticker tone="ink" tilt={0} className="text-[8px]">
                          {act.action_type.replaceAll('_', ' ')}
                        </Sticker>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {isProposed && <CountdownRing deadlineMs={deadlineMs} nowMs={nowMs} />}
                        <span className="rounded border border-ink bg-paper px-1.5 py-0.5 font-mono text-[8px] font-bold uppercase">
                          {isApproved && act.decided_by === 'agent:autopilot'
                            ? 'AGENT APPROVED'
                            : isApproved
                              ? 'APPROVED'
                              : status}
                        </span>
                      </div>
                    </div>

                    {autoDecision?.decision === 'ESCALATE' && isProposed && (
                      <div className="mt-1.5 rounded-[6px] border border-ink bg-terracotta px-2 py-1 font-mono text-[9px] font-bold text-ink">
                        ESCALATED BY AGENT: {autoDecision.rationale}
                      </div>
                    )}

                    <p className="mt-1.5 text-[12px] font-semibold leading-snug">{act.summary}</p>

                    {/* IF IGNORED line */}
                    <div className="mt-1.5 rounded-[7px] border border-ink bg-paper/90 px-2 py-1 font-mono text-[10px] leading-snug">
                      <span className="font-bold text-terracotta-ink uppercase">IF IGNORED: </span>
                      <span className="text-ink">{ignoredText}</span>
                    </div>

                    {isOverridden && act.override_reason && (
                      <p className="mt-1 font-mono text-[9px] text-terracotta-ink font-semibold">
                        Overridden: {act.override_reason}
                      </p>
                    )}

                    {/* Collapsed causal chain toggle + savings badge */}
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedChains((prev) => ({ ...prev, [act.action_id]: !prev[act.action_id] }));
                        }}
                        className="inline-flex items-center gap-1 font-mono text-[9px] font-bold text-ink/80 hover:text-ink cursor-pointer"
                      >
                        <span>{chainOpen ? '▾' : '▸'}</span>
                        <span>Causal chain ({act.causal_chain.length})</span>
                      </button>

                      <span
                        className="inline-flex items-center gap-1 rounded-[6px] border border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-bold tabular-nums"
                        title={isResolved ? 'Realized savings (simulated)' : isExpired ? 'Cost of inaction' : 'Estimated savings'}
                      >
                        <Zap className="h-2.5 w-2.5" aria-hidden="true" />
                        {slaDisplay}m · ₹{inrDisplay}
                      </span>
                    </div>

                    {chainOpen && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {act.causal_chain.map((c, idx) => (
                          <span
                            key={idx}
                            title={c.label}
                            className="rounded-[5px] border border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-semibold tabular-nums"
                          >
                            {c.stage}: {c.label} ({c.latency_ms}ms)
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Approve / Override / Draft messages */}
                    <div
                      className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-ink/20 pt-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isProposed && (
                        <>
                          <Button
                            variant="ink"
                            size="sm"
                            disabled={ackBusyId === act.action_id}
                            onClick={() => handleAck(act, 'APPROVED')}
                          >
                            <span>APPROVE</span>
                          </Button>
                          <Button
                            variant="stone"
                            size="sm"
                            disabled={ackBusyId === act.action_id}
                            onClick={() =>
                              setOverrideMenuId((cur) => (cur === act.action_id ? null : act.action_id))
                            }
                          >
                            <span>OVERRIDE</span>
                          </Button>
                        </>
                      )}
                      <Button
                        variant="paper"
                        size="sm"
                        onClick={() => setDraftAction(act)}
                        title="Draft driver & customer messages"
                      >
                        <span>{autopilot.pre_drafts[act.action_id] ? 'DRAFT READY' : 'DRAFT'}</span>
                      </Button>
                      <button
                        type="button"
                        onClick={() => onSelectVehicle(act.primary_vehicle_id)}
                        className="ml-auto inline-flex items-center gap-0.5 font-mono text-[9px] font-bold underline cursor-pointer"
                        title="Open Van Detail"
                      >
                        <span>DETAIL</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    </div>

                    {isProposed && overrideMenuId === act.action_id && (
                      <div
                        className="mt-2 flex flex-wrap gap-1 rounded-[8px] border border-ink bg-paper p-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {OVERRIDE_REASONS.map((reason) => (
                          <button
                            key={reason}
                            type="button"
                            onClick={() => handleAck(act, 'OVERRIDDEN', reason)}
                            className="rounded border border-ink bg-stone px-1.5 py-0.5 font-mono text-[9px] font-semibold hover:bg-terracotta cursor-pointer"
                          >
                            {reason}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}

              {hiddenActionCount > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAllActions((s) => !s)}
                  className="w-full rounded-[8px] border border-ink bg-stone py-1.5 font-mono text-[10px] font-bold text-ink hover:bg-paper cursor-pointer"
                >
                  {showAllActions ? 'Show top 3 only' : `+${hiddenActionCount} more actions`}
                </button>
              )}
            </>
          )}
        </Window>
      </div>

      {/* BOTTOM CENTER: Ask ION Streaming Chat Dock (P2) */}
      <div className="pointer-events-none fixed left-[396px] right-[384px] bottom-3 z-20 flex flex-col items-center gap-2">
        <AnimatePresence>
          {askExpanded && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 10 }}
              transition={{ duration: 0.15 }}
              className="pointer-events-auto w-full max-w-[640px]"
            >
              <Window
                title="ASK_ION // GROUNDED DISPATCH COPILOT"
                headerTone="ink"
                titleFont="wide"
                collapsible={false}
                onClose={() => setAskExpanded(false)}
                bodyClassName="p-3 space-y-2.5 max-h-[250px] overflow-y-auto no-scrollbar bg-paper"
              >
                <div className="flex flex-wrap gap-1.5">
                  {[
                    'Why is VAN-32 at risk?',
                    'Which chargers can I trust right now?',
                    'What happens if I ignore the top action?',
                  ].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        onAskIon(preset);
                      }}
                      className="rounded-[7px] border border-ink bg-stone px-2 py-0.5 font-mono text-[9px] font-semibold hover:bg-chartreuse cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {askHistory.length === 0 ? (
                  <p className="font-mono text-[10px] text-muted">
                    Ask a question about Mumbai vans, chargers, hazards, or open dispatch actions.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {askHistory.map((turn) => (
                      <div key={turn.id} className="rounded-[10px] border border-ink bg-stone p-2.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[10px] font-bold text-ink">Q: {turn.question}</span>
                          <span className="rounded border border-ink bg-paper px-1.5 py-0.5 font-mono text-[8px] font-bold shrink-0">
                            {turn.modelChip}
                          </span>
                        </div>
                        {turn.toolTrace.length > 0 && (
                          <div className="font-mono text-[9px] text-muted">
                            checked {turn.toolTrace.join(' · ')}
                          </div>
                        )}
                        <p className="text-[12px] leading-snug text-ink">
                          {turn.answer || (turn.streaming ? 'Thinking & checking live state…' : '')}
                        </p>
                        {turn.evidence.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {turn.evidence.map((ev, idx) => (
                              <button
                                key={`${ev.type}-${ev.id}-${idx}`}
                                type="button"
                                onClick={() => flyToEntity(ev)}
                                className="rounded-[6px] border border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-bold hover:bg-chartreuse cursor-pointer"
                              >
                                {ev.type.toUpperCase()}: {ev.id} →
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </Window>
            </motion.div>
          )}
        </AnimatePresence>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!askInput.trim()) {
              setAskExpanded((x) => !x);
              return;
            }
            setAskExpanded(true);
            onAskIon(askInput);
            setAskInput('');
          }}
          className="pointer-events-auto ion-paper flex w-full max-w-[640px] items-center gap-2 px-3 py-1.5"
        >
          <span className="font-mono text-[11px] font-bold shrink-0 text-ink" aria-hidden="true">✦</span>
          <label htmlFor="ask-ion-input" className="visually-hidden">
            Ask ION dispatch assistant
          </label>
          <input
            id="ask-ion-input"
            type="text"
            value={askInput}
            onFocus={() => setAskExpanded(true)}
            onChange={(e) => setAskInput(e.target.value)}
            placeholder="Ask ION: why is VAN-32 at risk? Which chargers can I trust?"
            className="w-full bg-transparent font-mono text-[11px] text-ink placeholder:text-muted focus:outline-none"
          />
          <Button type="submit" variant="ink" size="sm">
            <span>ASK</span>
          </Button>
        </form>
      </div>

      {draftAction && (
        <CommsDraftModal
          action={draftAction}
          initialDraft={autopilot.pre_drafts[draftAction.action_id] ?? null}
          onGenerateDraft={onDraftComms}
          onMarkSent={(act, lang, draft) => {
            onLogActivity({
              kind: 'COMMS_SENT',
              action_id: act.action_id,
              vehicle_id: act.primary_vehicle_id,
              message: `Sent ${lang.toUpperCase()} driver note + ${draft.customer_notices.length} customer notice(s) for ${act.primary_vehicle_id} (sandbox).`,
            });
            setStatusMsg(`Logged simulated comms for ${act.primary_vehicle_id}`);
          }}
          onClose={() => setDraftAction(null)}
        />
      )}

      <p role="status" aria-live="polite" className="visually-hidden">
        {statusMsg}
      </p>
    </main>
  );
}
