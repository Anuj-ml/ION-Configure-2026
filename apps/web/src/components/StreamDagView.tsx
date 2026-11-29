import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { CityId, DlqEvent, DispatchAction, PipelineMetrics } from '../types';
import { CornerArrow, PhaseTrio, ReticleBadge, Sticker, Window } from './ui';

const STAGES = [
  { id: 'gatekeeper', code: '01', label: 'GATEKEEPER', sub: 'DLQ · 15s watermark', bg: 'bg-sage', topicOut: 'ion.can.telemetry' },
  { id: 'swarm', code: '02', label: 'H3 SWARM', sub: 'res-9 · 3/3 consensus', bg: 'bg-stone', topicOut: 'ion.hazards.geofences' },
  { id: 'twin', code: '03', label: 'VEHICLE TWIN', sub: 'physics · manifest', bg: 'bg-amber', topicOut: 'ion.vehicle.twins' },
  { id: 'charger', code: '04', label: 'CHARGER TRUTH', sub: 'audit · 60m waves', bg: 'bg-stone', topicOut: 'ion.chargers.truth' },
  { id: 'dispatch', code: '05', label: 'DISPATCH JOIN', sub: 'ack lifecycle join', bg: 'bg-terracotta', topicOut: 'ion.actions.dispatch' },
] as const;

type StageId = (typeof STAGES)[number]['id'];

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 72;
  const h = 20;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke="#181A18" strokeWidth="1.75" strokeLinejoin="round" />
    </svg>
  );
}

function TopicRow({ name, rate, sparkValues }: { name: string; rate: number; sparkValues: number[] }) {
  const active = rate > 0;
  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-ink/20 last:border-0 font-mono text-[11px]">
      <span
        className={`h-2.5 w-2.5 rounded-[2px] border border-ink shrink-0 ${
          active ? 'bg-chartreuse animate-pulse' : 'bg-paper'
        }`}
      />
      <span className="text-ink w-48 truncate font-semibold">{name}</span>
      <div className="flex-1 h-2.5 border border-ink rounded-[3px] overflow-hidden bg-paper/60 relative">
        <motion.div
          className={`h-full ${active ? 'bg-ink' : 'bg-stone'}`}
          animate={{ width: `${Math.min(100, (rate / 50) * 100)}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>
      <Sparkline values={sparkValues} />
      <span className="text-ink font-bold w-14 text-right tabular-nums">{rate.toFixed(1)}/s</span>
    </div>
  );
}

const DLQ_BADGE: Record<string, string> = {
  BAD_SCHEMA: 'bg-terracotta text-ink',
  GPS_TELEPORT: 'bg-amber text-ink',
  LATE_TUNNEL_BACKFILL: 'bg-periwinkle text-ink',
  PHYSICS_OOB: 'bg-ink text-paper',
};

function DlqCard({ event, nowMs }: { event: DlqEvent; nowMs: number }) {
  const cls = DLQ_BADGE[event.reject_reason] ?? 'bg-stone text-ink';
  const refTs = event.event_ts_ms ?? event.rejected_ts_ms;
  const ageSec = Math.max(0, Math.floor((nowMs - refTs) / 1000));
  return (
    <div className="rounded-[10px] border-2 border-ink bg-paper p-2 shadow-[2px_2px_0_#181A18] font-mono text-[10px]">
      <div className="flex items-center justify-between gap-2">
        <span className={`rounded-[5px] px-1.5 py-0.5 text-[9px] font-bold border border-ink ${cls}`}>
          {event.reject_reason}
        </span>
        <span className="font-bold text-ink">{event.vehicle_id}</span>
        <span className="text-muted tabular-nums">{ageSec}s ago</span>
      </div>
    </div>
  );
}

function StagePlate({
  stage,
  rate,
  transformMs,
  stageIdx,
}: {
  stage: (typeof STAGES)[number];
  rate: number;
  transformMs: number | null | undefined;
  stageIdx: number;
}) {
  const passing = rate > 0;
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: stageIdx * 0.04 }}
      className={`ion-rugged p-3 text-ink flex flex-col justify-between gap-2 min-w-[155px] flex-1 ${stage.bg}`}
    >
      <div className="flex items-center justify-between gap-1 border-b border-ink pb-1.5">
        <span className="font-wide text-[10px] font-bold">
          {stage.code} {stage.label}
        </span>
        <span
          className={`h-2.5 w-2.5 rounded-full border border-ink ${
            passing ? 'bg-chartreuse animate-pulse' : 'bg-paper/60'
          }`}
          title={passing ? 'Real events passing' : 'Idle'}
        />
      </div>

      <p className="font-retro text-[12px] font-medium text-ink/85">{stage.sub}</p>

      <div className="border border-ink bg-paper/45 rounded-[6px] px-2 py-1 flex items-baseline justify-between">
        <span className="font-stencil text-[24px] text-ink tabular-nums">
          {rate.toFixed(0)}
          <span className="text-[11px] font-mono">/s</span>
        </span>
        <span
          className={`rounded border border-ink px-1 py-0.5 font-mono text-[9px] font-bold tabular-nums ${
            transformMs != null ? 'bg-chartreuse text-ink' : 'bg-paper text-muted'
          }`}
        >
          {transformMs != null ? `${transformMs.toFixed(2)}ms` : '— ms'}
        </span>
      </div>

      <span className="font-mono text-[8px] font-bold uppercase truncate text-ink/75">
        OUT → {stage.topicOut}
      </span>
    </motion.div>
  );
}

interface Props {
  city: CityId;
  metrics: PipelineMetrics;
  actions: DispatchAction[];
  dlqEvents: DlqEvent[];
  dlqTotal: number;
  topicHistory?: Record<string, number[]>;
}

export function StreamDagView({ city, metrics, actions, dlqEvents, dlqTotal, topicHistory = {} }: Props) {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedActionId, setSelectedActionId] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const topicNames = [
    'ion.can.telemetry',
    'ion.fleet.jobs',
    'ion.grid.chargers',
    'ion.actions.ack',
    'ion.hazards.geofences',
    'ion.vehicle.twins',
    'ion.chargers.truth',
    'ion.actions.dispatch',
    'ion.dlq.malformed',
  ];

  const sortedActions = useMemo(
    () => [...actions].sort((a, b) => b.created_ts_ms - a.created_ts_ms),
    [actions],
  );
  const activeAction =
    sortedActions.find((a) => a.action_id === selectedActionId) ?? sortedActions[0] ?? null;

  const stageRates: Record<StageId, number> = {
    gatekeeper: metrics.topic_rates['ion.can.telemetry'] ?? 0,
    swarm: metrics.topic_rates['ion.hazards.geofences'] ?? 0,
    twin: metrics.topic_rates['ion.vehicle.twins'] ?? 0,
    charger: metrics.topic_rates['ion.chargers.truth'] ?? 0,
    dispatch: metrics.topic_rates['ion.actions.dispatch'] ?? 0,
  };

  const visibleDlq = dlqEvents.slice(0, 60);

  return (
    <div className="flex h-full flex-col overflow-y-auto no-scrollbar gap-4 pr-1 pb-4">
      {/* Top Split Rugged Header */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 shrink-0">
        <div className="ion-rugged bg-stone text-ink p-4 lg:col-span-7 flex items-center justify-between gap-4">
          <div>
            <p className="font-retro text-[24px] font-medium text-ink">
              Condense stream DAG<br />5-stage telemetry · {city === 'bengaluru' ? 'BLR' : 'MUM'}
            </p>
            <p className="font-mono text-[10px] text-muted mt-1">
              5 stateful Condense stages · TRANSFORM ms vs END-TO-END Kafka + network
            </p>
          </div>
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="font-stencil text-[52px] text-ink tabular-nums">
              {metrics.events_per_sec.toFixed(0)}
            </span>
            <span className="font-stencil text-[24px] text-terracotta uppercase">EV/S</span>
          </div>
        </div>

        <div className="ion-rugged bg-amber text-ink p-4 lg:col-span-5 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between">
            <div>
              <span className="font-wide text-[14px]">KAFKA // 9/9 TOPICS</span>
              <p className="font-mono text-[10px] font-bold mt-0.5 tabular-nums">
                E2E LATENCY: {metrics.e2e_latency_ms} ms (Kafka + net)
              </p>
            </div>
            <CornerArrow size={26} />
          </div>
          <div className="flex items-center justify-between border-t border-ink pt-2">
            <Sticker tone={dlqTotal > 0 ? 'terracotta' : 'sage'} tilt={-2}>
              DLQ {dlqTotal}
            </Sticker>
            <PhaseTrio />
            <ReticleBadge size={22} />
          </div>
        </div>
      </div>

      {/* 5 Stage Plates joined by arrows */}
      <div className="flex flex-wrap xl:flex-nowrap items-stretch gap-2">
        {STAGES.map((stage, i) => (
          <div key={stage.id} className="flex items-center gap-2 flex-1 min-w-[165px]">
            <StagePlate
              stage={stage}
              rate={stageRates[stage.id]}
              transformMs={metrics.stage_transform_ms?.[stage.id]}
              stageIdx={i}
            />
            {i < STAGES.length - 1 && (
              <span className="hidden xl:inline-block shrink-0 font-mono text-xl font-bold text-ink">
                →
              </span>
            )}
          </div>
        ))}
      </div>

      {/* Topic Rates (left) + DLQ Stacked Dialog Cards (right) */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Window
          title="KAFKA_TOPIC_NODES (9/9 BUDGET)"
          headerTone="ink"
          className="lg:col-span-7"
          bodyClassName="p-4 bg-stone"
        >
          {topicNames.map((topic) => {
            const rate = metrics.topic_rates[topic] ?? 0;
            return <TopicRow key={topic} name={topic} rate={rate} sparkValues={topicHistory[topic] ?? [rate]} />;
          })}
        </Window>

        <Window
          title="DLQ_QUARANTINE"
          headerTone={dlqTotal > 0 ? 'terracotta' : 'stone'}
          badge={
            <span className="rounded-[6px] border border-current px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
              last {visibleDlq.length} of {dlqTotal}
            </span>
          }
          className="lg:col-span-5"
          bodyClassName="p-3 space-y-2 max-h-[300px] overflow-y-auto no-scrollbar bg-stone"
        >
          {visibleDlq.length === 0 ? (
            <p className="font-mono text-[11px] text-muted text-center py-6">
              :: no DLQ events this session
            </p>
          ) : (
            visibleDlq.map((e) => <DlqCard key={e.dlq_id} event={e} nowMs={nowMs} />)
          )}
        </Window>
      </div>

      {/* Clickable Causal Trace Ledger + Raw JSON Inspector */}
      {sortedActions.length > 0 && activeAction && (
        <Window
          title="CAUSAL_TRACE_LEDGER // CLICK ROW FOR RAW JSON"
          headerTone="ink"
          badge={
            <span className="font-mono text-[10px] text-chartreuse tabular-nums">
              E2E {metrics.e2e_latency_ms} ms
            </span>
          }
          bodyClassName="p-0 grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x-2 divide-ink"
        >
          <div className="lg:col-span-6 divide-y divide-ink/25 max-h-[260px] overflow-y-auto no-scrollbar bg-paper">
            {sortedActions.slice(0, 10).map((act) => {
              const selected = act.action_id === activeAction.action_id;
              const sumMs = act.causal_chain.reduce((s, c) => s + c.latency_ms, 0);
              return (
                <button
                  key={act.action_id}
                  type="button"
                  onClick={() => setSelectedActionId(act.action_id)}
                  className={`w-full px-3 py-2 text-left font-mono text-[10px] flex items-center justify-between gap-2 cursor-pointer ${
                    selected ? 'bg-chartreuse text-ink font-bold' : 'hover:bg-stone text-ink'
                  }`}
                >
                  <span className="truncate">
                    {act.action_id} · {act.action_type} ({act.primary_vehicle_id})
                  </span>
                  <span className="shrink-0 rounded border border-ink bg-paper px-1.5 py-0.5 tabular-nums">
                    {sumMs.toFixed(2)}ms
                  </span>
                </button>
              );
            })}
          </div>
          <div className="lg:col-span-6 p-3 bg-ink text-chartreuse font-mono text-[10px] max-h-[260px] overflow-auto no-scrollbar">
            <div className="mb-1 text-paper/70 uppercase text-[9px]">
              :: RAW JSON PAYLOAD ({activeAction.action_id})
            </div>
            <pre className="whitespace-pre-wrap break-all leading-relaxed">
              {JSON.stringify(activeAction, null, 2)}
            </pre>
          </div>
        </Window>
      )}
    </div>
  );
}
