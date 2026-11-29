import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { CityId, DlqEvent, DispatchAction, PipelineMetrics } from '../types';
import { Window, Tile, Sticker } from './ui';

const STAGES = [
  { id: 'gatekeeper', label: 'Gatekeeper',   sub: 'DLQ · 15s watermark',      color: '#6E9E75', topicOut: 'ion.can.telemetry' },
  { id: 'swarm',      label: 'H3 Swarm',      sub: 'res-9 consensus · 60s',    color: '#8D84F2', topicOut: 'ion.hazards.geofences' },
  { id: 'twin',       label: 'Vehicle Twin',  sub: 'physics · manifest',       color: '#F2B544', topicOut: 'ion.vehicle.twins' },
  { id: 'charger',    label: 'Charger Truth', sub: 'audit · wave deconflict',  color: '#F5F4EF', topicOut: 'ion.chargers.truth' },
  { id: 'dispatch',   label: 'Dispatch Join', sub: 'multi-stream decision',    color: '#E46A4D', topicOut: 'ion.actions.dispatch' },
] as const;

type StageId = (typeof STAGES)[number]['id'];

function Sparkline({ values, color = '#6E9E75' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 80, h = 24;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * h}`).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function TopicRow({ name, rate, sparkValues, color }: { name: string; rate: number; sparkValues: number[]; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-ink/10 last:border-0">
      <span className="font-mono text-[11px] text-ink w-48 truncate">{name}</span>
      <div className="flex-1 h-2 border border-ink/20 rounded overflow-hidden bg-stone">
        <motion.div
          className="h-full"
          style={{ backgroundColor: color }}
          animate={{ width: `${Math.min(100, (rate / 50) * 100)}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>
      <Sparkline values={sparkValues} color={color} />
      <span className="font-mono text-[11px] text-ink font-semibold w-14 text-right tabular-nums">{rate.toFixed(1)}/s</span>
    </div>
  );
}

const DLQ_BADGE: Record<string, string> = {
  BAD_SCHEMA:          'bg-terracotta text-ink',
  GPS_TELEPORT:        'bg-amber text-ink',
  LATE_TUNNEL_BACKFILL:'bg-periwinkle text-ink',
  PHYSICS_OOB:         'bg-ink text-paper',
};

function DlqRow({ event, nowMs }: { event: DlqEvent; nowMs: number }) {
  const cls = DLQ_BADGE[event.reject_reason] ?? 'bg-stone text-ink';
  const refTs = event.event_ts_ms ?? event.rejected_ts_ms;
  const ageSec = Math.max(0, Math.floor((nowMs - refTs) / 1000));
  return (
    <div className="flex items-center gap-2 border-b border-ink/10 py-1.5 last:border-0 font-mono text-[11px]">
      <span className={`rounded-[6px] px-1.5 py-0.5 text-[10px] font-bold shrink-0 border border-ink/30 ${cls}`}>
        {event.reject_reason}
      </span>
      <span className="text-ink">{event.vehicle_id}</span>
      <span className="flex-1" />
      <span className="text-muted tabular-nums">{ageSec}s ago</span>
    </div>
  );
}

function LatencyWaterfall({ action, e2eMs }: { action: DispatchAction; e2eMs: number }) {
  const totalTransform = action.causal_chain.reduce((s, c) => s + c.latency_ms, 0) || 0.01;
  let cumulative = 0;
  return (
    <div className="space-y-1.5">
      {action.causal_chain.map((step, i) => {
        const pct = (step.latency_ms / totalTransform) * 100;
        const offset = (cumulative / totalTransform) * 100;
        cumulative += step.latency_ms;
        return (
          <div key={i} className="flex items-center gap-2 font-mono text-[11px]">
            <span className="text-ink w-32 shrink-0 truncate">{step.stage}</span>
            <div className="relative flex-1 h-4 bg-stone border border-ink/20 rounded">
              <motion.div
                className="absolute h-full rounded bg-chartreuse border border-ink/30"
                initial={{ width: 0, left: `${offset}%` }}
                animate={{ width: `${Math.max(4, pct)}%`, left: `${offset}%` }}
                transition={{ delay: i * 0.04, duration: 0.3 }}
              />
            </div>
            <span className="text-ink w-16 text-right tabular-nums">{step.latency_ms.toFixed(2)} ms</span>
          </div>
        );
      })}
      <div className="flex items-center justify-between pt-1 border-t border-ink/10 font-mono text-[11px]">
        <span className="text-muted">END-TO-END (Kafka + network)</span>
        <span className="text-ink font-semibold tabular-nums">{e2eMs} ms</span>
      </div>
    </div>
  );
}

function StageCard({
  stage, rate, transformMs, stageIdx,
}: {
  stage: (typeof STAGES)[number];
  rate: number;
  transformMs: number | null | undefined;
  stageIdx: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: stageIdx * 0.05 }}
      className="ion-paper flex flex-col gap-1.5 p-3 min-w-[140px] flex-1"
    >
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 rounded-sm border-2 border-ink/50" style={{ backgroundColor: stage.color }} />
        <span className="font-mono text-[11px] font-semibold text-ink uppercase">{stage.label}</span>
      </div>
      <span className="font-mono text-[10px] text-muted leading-tight">{stage.sub}</span>
      <div className="flex items-end justify-between gap-1 mt-auto">
        <span
          className={`rounded-[6px] border-2 border-ink px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums ${
            transformMs != null ? 'bg-chartreuse text-ink' : 'bg-stone text-muted'
          }`}
        >
          {transformMs != null ? `${transformMs.toFixed(2)} ms` : '— ms'}
        </span>
        <span className="font-['Archivo_Black'] text-sm text-ink tabular-nums">{rate.toFixed(1)}/s</span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded border border-ink/20 bg-stone">
        <motion.div
          className="h-full"
          style={{ backgroundColor: stage.color }}
          animate={{ width: `${Math.min(100, (rate / 40) * 100)}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>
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

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const topicNames = [
    'ion.can.telemetry', 'ion.fleet.jobs', 'ion.grid.chargers', 'ion.actions.ack',
    'ion.hazards.geofences', 'ion.vehicle.twins', 'ion.chargers.truth',
    'ion.actions.dispatch', 'ion.dlq.malformed',
  ];

  const latestAction = useMemo(
    () => [...actions].sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions]
  );

  const stageRates: Record<StageId, number> = {
    gatekeeper: metrics.topic_rates['ion.can.telemetry'] ?? 0,
    swarm:      metrics.topic_rates['ion.hazards.geofences'] ?? 0,
    twin:       metrics.topic_rates['ion.vehicle.twins'] ?? 0,
    charger:    metrics.topic_rates['ion.chargers.truth'] ?? 0,
    dispatch:   metrics.topic_rates['ion.actions.dispatch'] ?? 0,
  };

  const visibleDlq = dlqEvents.slice(0, 60);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-night">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center gap-4 border-b-2 border-ink/30 bg-night px-6 py-3">
        <p className="font-mono text-[11px] tracking-[0.14em] text-paper uppercase font-semibold">
          :: STREAM_DAG · 5-Stage Condense ({city === 'bengaluru' ? 'BLR' : 'MUM'})
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums text-paper/70">
          <span>{metrics.events_per_sec.toFixed(1)} out/s</span>
          <span className="text-paper/40">E2E {metrics.e2e_latency_ms} ms (Kafka + net)</span>
          {dlqTotal > 0 ? (
            <Sticker tone="terracotta" tilt={-2} className="text-[10px]">DLQ {dlqTotal}</Sticker>
          ) : (
            <span className="text-paper/30">DLQ 0</span>
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-auto p-6">
        {/* Pipeline stages */}
        <Tile tone="paper" className="p-4">
          <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-3">
            Pipeline Stages — measured transform ms vs Kafka rates
          </p>
          <div className="flex items-stretch gap-2">
            {STAGES.map((stage, i) => (
              <div key={stage.id} className="flex items-center gap-2 flex-1 min-w-0">
                <StageCard
                  stage={stage}
                  rate={stageRates[stage.id]}
                  transformMs={metrics.stage_transform_ms?.[stage.id]}
                  stageIdx={i}
                />
                {i < STAGES.length - 1 && (
                  <span className="shrink-0 font-mono font-bold text-ink text-xl">→</span>
                )}
              </div>
            ))}
          </div>
        </Tile>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Topic throughput */}
          <Window title="KAFKA_TOPICS (9/9 budget)" headerTone="ink" collapsible bodyClassName="p-4" className="lg:col-span-2">
            {topicNames.map((topic) => {
              const rate = metrics.topic_rates[topic] ?? 0;
              const color = STAGES.find((s) => s.topicOut === topic)?.color ?? '#4D504B';
              return (
                <TopicRow
                  key={topic}
                  name={topic}
                  rate={rate}
                  sparkValues={topicHistory[topic] ?? [rate]}
                  color={color}
                />
              );
            })}
          </Window>

          {/* DLQ quarantine */}
          <Window
            title="DLQ_QUARANTINE"
            headerTone={dlqTotal > 0 ? 'terracotta' : 'stone'}
            badge={
              <span className="rounded-[6px] border border-current px-1.5 py-0.5 font-mono text-[10px] tabular-nums">
                {visibleDlq.length}/{dlqTotal}
              </span>
            }
            collapsible
            bodyClassName="p-3 max-h-[300px] overflow-y-auto"
          >
            {visibleDlq.length === 0 ? (
              <p className="font-mono text-[11px] text-muted text-center py-4">no DLQ events this session</p>
            ) : (
              visibleDlq.map((e) => <DlqRow key={e.dlq_id} event={e} nowMs={nowMs} />)
            )}
          </Window>
        </div>

        {/* Latency waterfall */}
        {latestAction && (
          <Window
            title="TRANSFORM_WATERFALL"
            headerTone="stone"
            badge={
              <span className="font-mono text-[10px] opacity-70 tabular-nums">
                {latestAction.action_type} · {latestAction.causal_chain.reduce((s, c) => s + c.latency_ms, 0).toFixed(2)} ms transform
              </span>
            }
            bodyClassName="p-4"
          >
            <LatencyWaterfall action={latestAction} e2eMs={metrics.e2e_latency_ms} />
          </Window>
        )}
      </div>
    </div>
  );
}
