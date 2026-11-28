import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { CityId, DlqEvent, DispatchAction, PipelineMetrics } from '../types';

const STAGES = [
  { id: 'gatekeeper', label: 'Gatekeeper', sub: 'DLQ · 15s watermark', color: '#6E9E75', topicIn: 'ion.can.telemetry', topicOut: 'ion.can.telemetry' },
  { id: 'swarm', label: 'H3 Swarm', sub: 'res-9 consensus · 60s', color: '#8D84F2', topicIn: 'ion.can.telemetry', topicOut: 'ion.hazards.geofences' },
  { id: 'twin', label: 'Vehicle Twin', sub: 'physics · manifest', color: '#F2B544', topicIn: 'ion.can.telemetry', topicOut: 'ion.vehicle.twins' },
  { id: 'charger', label: 'Charger Truth', sub: 'audit · wave deconflict', color: '#181A18', topicIn: 'ion.grid.chargers', topicOut: 'ion.chargers.truth' },
  { id: 'dispatch', label: 'Dispatch Join', sub: 'multi-stream decision', color: '#E46A4D', topicIn: 'ion.vehicle.twins', topicOut: 'ion.actions.dispatch' },
] as const;

type StageId = (typeof STAGES)[number]['id'];

function Sparkline({ values, color = '#6E9E75' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 80;
  const h = 24;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * h}`)
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.75" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

function TopicRow({ name, rate, sparkValues, color }: { name: string; rate: number; sparkValues: number[]; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-ink/10 last:border-0">
      <span className="font-mono text-[11px] text-ink w-44 truncate">{name}</span>
      <div className="flex-1 h-1.5 bg-stone rounded-full overflow-hidden">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: color }}
          animate={{ width: `${Math.min(100, (rate / 50) * 100)}%` }}
          transition={{ duration: 0.3 }}
        />
      </div>
      <Sparkline values={sparkValues} color={color} />
      <span className="font-mono text-[11px] text-ink font-medium w-14 text-right tabular-nums">{rate.toFixed(1)}/s</span>
    </div>
  );
}

function DlqRow({ event, nowMs }: { event: DlqEvent; nowMs: number }) {
  const reasonBadge: Record<string, string> = {
    BAD_SCHEMA: 'bg-terracotta text-ink',
    GPS_TELEPORT: 'bg-amber text-ink',
    LATE_TUNNEL_BACKFILL: 'bg-periwinkle text-ink',
    PHYSICS_OOB: 'bg-ink text-paper',
  };
  const cls = reasonBadge[event.reject_reason] ?? 'bg-stone text-ink';
  const refTs = event.event_ts_ms ?? event.rejected_ts_ms;
  const ageSec = Math.max(0, Math.floor((nowMs - refTs) / 1000));

  return (
    <div className="flex items-center gap-2 border-b border-ink/10 py-1.5 last:border-0 text-[11px]">
      <span className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${cls}`}>
        {event.reject_reason}
      </span>
      <span className="text-ink font-mono">{event.vehicle_id}</span>
      <span className="flex-1" />
      <span className="font-mono text-muted tabular-nums">{ageSec}s ago</span>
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
          <div key={i} className="flex items-center gap-2 text-[11px]">
            <span className="font-mono text-ink w-32 shrink-0 truncate">{step.stage}</span>
            <div className="relative flex-1 h-4 bg-stone rounded">
              <motion.div
                className="absolute h-full rounded bg-chartreuse border border-ink/30"
                initial={{ width: 0, left: `${offset}%` }}
                animate={{ width: `${Math.max(4, pct)}%`, left: `${offset}%` }}
                transition={{ delay: i * 0.04, duration: 0.3 }}
              />
            </div>
            <span className="font-mono text-ink w-16 text-right tabular-nums">{step.latency_ms.toFixed(2)} ms</span>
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
  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: stageIdx * 0.05 }}
      className="ion-paper flex flex-col gap-1 p-3 min-w-[140px] flex-1"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="h-2.5 w-2.5 rounded-full border border-ink/40" style={{ backgroundColor: stage.color }} />
          <span className="font-mono text-[11px] font-semibold text-ink">{stage.label}</span>
        </div>
        <span className="rounded bg-stone px-1.5 py-0.5 font-mono text-[10px] text-ink tabular-nums">
          {transformMs != null ? `${transformMs.toFixed(2)} ms` : '— ms'}
        </span>
      </div>
      <span className="text-[11px] text-muted leading-tight">{stage.sub}</span>
      <div className="mt-1 flex items-end justify-between gap-1">
        <span className="font-mono text-[10px] text-muted truncate">{stage.topicOut}</span>
        <span className="font-mono text-sm font-semibold text-ink tabular-nums">
          {rate.toFixed(1)}/s
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone">
        <motion.div
          className="h-full rounded-full"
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
    'ion.can.telemetry',
    'ion.fleet.jobs',
    'ion.grid.chargers',
    'ion.hazards.geofences',
    'ion.vehicle.twins',
    'ion.chargers.truth',
    'ion.actions.dispatch',
    'ion.dlq.malformed',
  ];

  const latestAction = useMemo(
    () => [...actions].sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions]
  );

  const stageRates: Record<StageId, number> = {
    gatekeeper: metrics.topic_rates['ion.can.telemetry'] ?? 0,
    swarm: metrics.topic_rates['ion.hazards.geofences'] ?? 0,
    twin: metrics.topic_rates['ion.vehicle.twins'] ?? 0,
    charger: metrics.topic_rates['ion.chargers.truth'] ?? 0,
    dispatch: metrics.topic_rates['ion.actions.dispatch'] ?? 0,
  };

  const visibleDlq = dlqEvents.slice(0, 60);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center gap-4 border-b border-ink/10 bg-paper/95 px-6 py-3">
        <p className="font-mono text-[11px] tracking-[0.12em] text-ink uppercase font-medium">
          :: Stream DAG · 5-Stage Condense Pipeline ({city === 'bengaluru' ? 'BLR' : 'MUM'})
        </p>
        <div className="ml-auto flex flex-wrap items-center gap-4 font-mono text-[11px] tabular-nums">
          <span className="text-ink">{metrics.events_per_sec.toFixed(1)} out/s</span>
          <span className="text-muted">E2E {metrics.e2e_latency_ms} ms (Kafka + net)</span>
          <span className={dlqTotal > 0 ? 'rounded bg-terracotta px-1.5 py-0.5 font-semibold text-ink' : 'text-muted'}>
            DLQ {dlqTotal}
          </span>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-auto p-6">
        {/* Pipeline flow */}
        <div>
          <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-2">
            Pipeline Stages (measured transform ms vs Kafka rates)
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
                  <div className="shrink-0 font-mono text-ink text-lg">→</div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Topic throughput */}
          <div className="ion-paper p-4 lg:col-span-2">
            <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-3">
              Kafka Topic Throughput (8 / 9 budget)
            </p>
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
          </div>

          {/* DLQ events */}
          <div className="ion-paper p-4 flex flex-col max-h-[340px]">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono text-[10px] tracking-widest text-muted uppercase">
                DLQ Quarantine
              </p>
              <span className="font-mono text-[10px] font-semibold text-ink tabular-nums">
                last {visibleDlq.length} of {dlqTotal}
              </span>
            </div>
            {visibleDlq.length === 0 ? (
              <p className="text-[11px] text-muted text-center mt-4">no DLQ events this session</p>
            ) : (
              <div className="flex-1 overflow-y-auto pr-1">
                {visibleDlq.map((e) => (
                  <DlqRow key={e.dlq_id} event={e} nowMs={nowMs} />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Latency waterfall */}
        {latestAction && (
          <div className="ion-paper p-4">
            <div className="flex items-center justify-between mb-3">
              <p className="font-mono text-[10px] tracking-widest text-muted uppercase">
                Transform Latency Waterfall · {latestAction.action_type}
              </p>
              <span className="font-mono text-[10px] text-muted tabular-nums">
                Transform sum {latestAction.causal_chain.reduce((s, c) => s + c.latency_ms, 0).toFixed(2)} ms
              </span>
            </div>
            <LatencyWaterfall action={latestAction} e2eMs={metrics.e2e_latency_ms} />
          </div>
        )}
      </div>
    </div>
  );
}
