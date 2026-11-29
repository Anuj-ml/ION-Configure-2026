import { useEffect, useRef, useState } from 'react';
import type {
  ChargerTruth,
  CityId,
  DispatchAction,
  DlqEvent,
  HazardGeofence,
  PipelineMetrics,
  SessionTotals,
  VehicleTwin,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';
const WS_BASE = import.meta.env.VITE_WS_URL || 'ws://localhost:8000/ws/stream';

export interface IonStreamState {
  connected: boolean;
  twins: Record<string, VehicleTwin>;
  hazards: Record<string, HazardGeofence>;
  chargers: Record<string, ChargerTruth>;
  actions: DispatchAction[];
  dlq: DlqEvent[];
  dlqTotal: number;
  sessionTotals: SessionTotals;
  topicHistory: Record<string, number[]>;
  metrics: PipelineMetrics;
}

const DEFAULT_TOTALS: SessionTotals = {
  actions: 0,
  realized_inr: 0,
  cost_of_inaction_inr: 0,
  sla_min_saved: 0,
  wasted_trips_avoided: 0,
};

const DEFAULT_METRICS: PipelineMetrics = {
  events_per_sec: 0,
  e2e_latency_ms: 0,
  dlq_count: 0,
  dlq_count_by_city: {},
  topic_rates: {},
  stage_transform_ms: {},
  active_clients: 0,
};

export function useIonStream(city: CityId, paused: boolean): IonStreamState {
  const [connected, setConnected] = useState(false);
  const [twins, setTwins] = useState<Record<string, VehicleTwin>>({});
  const [hazards, setHazards] = useState<Record<string, HazardGeofence>>({});
  const [chargers, setChargers] = useState<Record<string, ChargerTruth>>({});
  const [actions, setActions] = useState<DispatchAction[]>([]);
  const [dlq, setDlq] = useState<DlqEvent[]>([]);
  const [dlqTotal, setDlqTotal] = useState<number>(0);
  const [sessionTotals, setSessionTotals] = useState<SessionTotals>(DEFAULT_TOTALS);
  const [topicHistory, setTopicHistory] = useState<Record<string, number[]>>({});
  const [metrics, setMetrics] = useState<PipelineMetrics>(DEFAULT_METRICS);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    let alive = true;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;

    // Clear previous city state immediately on switch so markers never bleed across corridors
    setTwins({});
    setHazards({});
    setChargers({});
    setActions([]);
    setDlq([]);
    setDlqTotal(0);

    // Instant snapshot hydration on load or city change
    fetch(`${API_BASE}/api/snapshot?city=${city}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((snap) => {
        if (!alive || !snap) return;
        const tMap: Record<string, VehicleTwin> = {};
        for (const t of snap.twins || []) tMap[t.vehicle_id] = t;
        const hMap: Record<string, HazardGeofence> = {};
        for (const h of snap.hazards || []) hMap[h.h3_index] = h;
        const cMap: Record<string, ChargerTruth> = {};
        for (const c of snap.chargers || []) cMap[c.charger_id] = c;
        setTwins(tMap);
        setHazards(hMap);
        setChargers(cMap);
        setActions(snap.actions || []);
        setDlq((snap.dlq || []).slice(0, 60));
        setDlqTotal(typeof snap.dlq_total === 'number' ? snap.dlq_total : (snap.dlq || []).length);
        if (snap.session_totals) setSessionTotals(snap.session_totals);
        if (snap.metrics) setMetrics(snap.metrics);
      })
      .catch(() => {
        /* wait for WS reconnect */
      });

    const connect = () => {
      if (!alive) return;
      ws = new WebSocket(`${WS_BASE}?city=${city}`);
      ws.onopen = () => {
        if (alive) setConnected(true);
      };
      ws.onclose = () => {
        if (!alive) return;
        setConnected(false);
        retryTimer = window.setTimeout(connect, 1500);
      };
      ws.onerror = () => ws?.close();
      ws.onmessage = (ev) => {
        if (!alive || pausedRef.current) return;
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type !== 'PIPELINE_METRICS' && msg.payload?.city && msg.payload.city !== city) {
            return;
          }
          switch (msg.type) {
            case 'TWIN_UPDATE': {
              const t: VehicleTwin = msg.payload;
              setTwins((prev) => ({ ...prev, [t.vehicle_id]: t }));
              break;
            }
            case 'HAZARD_UPDATE': {
              const h: HazardGeofence = msg.payload;
              setHazards((prev) => {
                if (h.status === 'EXPIRED') {
                  const next = { ...prev };
                  delete next[h.h3_index];
                  return next;
                }
                return { ...prev, [h.h3_index]: h };
              });
              if (h.status === 'EXPIRED_UNCONFIRMED') {
                window.setTimeout(() => {
                  if (!alive) return;
                  setHazards((prev) => {
                    if (prev[h.h3_index]?.status !== 'EXPIRED_UNCONFIRMED') return prev;
                    const next = { ...prev };
                    delete next[h.h3_index];
                    return next;
                  });
                }, 12000);
              }
              break;
            }
            case 'CHARGER_UPDATE': {
              const c: ChargerTruth = msg.payload;
              setChargers((prev) => ({ ...prev, [c.charger_id]: c }));
              break;
            }
            case 'DISPATCH_ACTION': {
              const a: DispatchAction = msg.payload;
              if (a.session_totals) setSessionTotals(a.session_totals);
              setActions((prev) => {
                const idx = prev.findIndex((x) => x.action_id === a.action_id);
                if (idx >= 0) {
                  const next = [...prev];
                  next[idx] = a;
                  return next;
                }
                return [a, ...prev].slice(0, 30);
              });
              break;
            }
            case 'DLQ_EVENT': {
              const d: DlqEvent = msg.payload;
              setDlq((prev) => [d, ...prev].slice(0, 60));
              setDlqTotal((n) => n + 1);
              break;
            }
            case 'PIPELINE_METRICS': {
              const m: PipelineMetrics = msg.payload;
              setMetrics(m);
              if (m.session_totals) setSessionTotals(m.session_totals);
              if (typeof m.dlq_count_by_city?.[city] === 'number') {
                setDlqTotal(m.dlq_count_by_city[city]);
              }
              if (m.topic_rates) {
                setTopicHistory((prev) => {
                  const next = { ...prev };
                  for (const [k, v] of Object.entries(m.topic_rates)) {
                    const arr = next[k] ? [...next[k], v] : [v];
                    next[k] = arr.slice(-24);
                  }
                  return next;
                });
              }
              break;
            }
          }
        } catch {
          /* ignore malformed WS frame */
        }
      };
    };

    connect();
    return () => {
      alive = false;
      if (retryTimer) window.clearTimeout(retryTimer);
      ws?.close();
    };
  }, [city]);

  return { connected, twins, hazards, chargers, actions, dlq, dlqTotal, sessionTotals, topicHistory, metrics };
}
