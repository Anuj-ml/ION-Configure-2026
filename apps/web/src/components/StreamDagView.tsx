import { useMemo } from 'react';
import { motion } from 'framer-motion';
import type { DlqEvent, DispatchAction, PipelineMetrics } from '../types';

// Stage definitions — static pipeline topology
const STAGES = [
  { id: 'gatekeeper', label: 'Gatekeeper', sub: 'DLQ · 15s watermark', color: '#7EC8A4', topicIn: 'raw_telemetry', topicOut: 'validated_events' },
  { id: 'swarm', label: 'H3 Swarm', sub: 'res-9 consensus · 60s', color: '#93C5FD', topicIn: 'validated_events', topicOut: 'hazard_geofences' },
  { id: 'twin', label: 'Vehicle Twin', sub: 'physics · manifest', color: '#F59E0B', topicIn: 'validated_events', topicOut: 'vehicle_twins' },
  { id: 'charger', label: 'Charger Truth', sub: 'audit · wave deconflict', color: '#C4B5FD', topicIn: 'raw_charger_status', topicOut: 'charger_truth' },
  { id: 'dispatch', label: 'Dispatch Join', sub: 'multi-stream decision', color: '#E05A2B', topicIn: 'vehicle_twins', topicOut: 'dispatch_actions' },
] as const;

type StageId = typeof STAGES[number]['id'];

// SVG sparkline from last N values
function Sparkline({ values, color = '#7EC8A4' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const max = Math.max(...values, 1);
  const w = 80;
  const h = 24;
  const pts = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - (v / max) * h}`)
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

// Topic rate row
function TopicRow({ name, rate, sparkValues, color }: { name: string; rate: number; sparkValues: number[]; color: string }) {
  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-muted/5 last:border-0">
      <span className="font-mono text-[10px] text-muted w-36 truncate">{name}</span>
      <div className="flex-1 h-1 bg-plinth rounded-full overflow-hidden">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: color }}
          animate={{ width: `${Math.min(100, (rate / 50) * 100)}%` }}
          transition={{ duration: 0.4 }}
        />
      </div>
      <Sparkline values={sparkValues} color={color} />
      <span className="font-mono text-[11px] text-ink w-12 text-right">{rate.toFixed(1)}/s</span>
    </div>
  );
}

// DLQ event row
function DlqRow({ event }: { event: DlqEvent }) {
  const reason_color: Record<string, string> = {
    BAD_SCHEMA: 'text-ember',
    GPS_TELEPORT: 'text-amber-600',
    LATE_TUNNEL_BACKFILL: 'text-sky-600',
    PHYSICS_OOB: 'text-purple-600',
  };
  const color = reason_color[event.reject_reason] ?? 'text-muted';
  const age = Math.floor((Date.now() - event.rejected_ts_ms) / 1000);

  return (
    <div className="flex items-center gap-2 border-b border-muted/5 py-1.5 last:border-0 text-[10px]">
      <span className={`font-mono font-bold w-28 shrink-0 ${color}`}>{event.reject_reason}</span>
      <span className="text-muted font-mono">{event.vehicle_id}</span>
      <span className="flex-1" />
      <span className="text-muted">{age}s ago</span>
    </div>
  );
}

// Latency waterfall from causal chain
function LatencyWaterfall({ action }: { action: DispatchAction }) {
  const total = action.causal_chain.reduce((s, c) => s + c.latency_ms, 0) || 1;
  let cumulative = 0;

  return (
    <div className="space-y-1">
      {action.causal_chain.map((step, i) => {
        const pct = (step.latency_ms / total) * 100;
        const offset = (cumulative / total) * 100;
        cumulative += step.latency_ms;
        return (
          <div key={i} className="flex items-center gap-2 text-[10px]">
            <span className="font-mono text-muted w-16 shrink-0">{step.stage}</span>
            <div className="relative flex-1 h-4 bg-plinth rounded">
              <motion.div
                className="absolute h-full rounded bg-chartreuse"
                initial={{ width: 0, left: `${offset}%` }}
                animate={{ width: `${pct}%`, left: `${offset}%` }}
                transition={{ delay: i * 0.05, duration: 0.4 }}
              />
            </div>
            <span className="font-mono text-ink w-10 text-right">{step.latency_ms}ms</span>
          </div>
        );
      })}
    </div>
  );
}

// Stage node card for the pipeline DAG
function StageCard({
  stage,
  rate,
  stageIdx,
}: {
  stage: (typeof STAGES)[number];
  rate: number;
  stageIdx: number;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: stageIdx * 0.07 }}
      className="ion-paper flex flex-col gap-1 p-3 min-w-[140px] flex-1"
    >
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full" style={{ backgroundColor: stage.color }} />
        <span className="font-mono text-[11px] font-semibold text-ink">{stage.label}</span>
      </div>
      <span className="text-[10px] text-muted leading-tight">{stage.sub}</span>
      <div className="mt-1 flex items-end justify-between">
        <span className="font-mono text-xs text-muted">{stage.topicOut}</span>
        <motion.span
          key={rate}
          initial={{ scale: 1.2 }}
          animate={{ scale: 1 }}
          className="font-mono text-sm font-semibold"
          style={{ color: stage.color }}
        >
          {rate.toFixed(0)}/s
        </motion.span>
      </div>
      {/* Mini bar */}
      <div className="h-1 w-full overflow-hidden rounded-full bg-plinth">
        <motion.div
          className="h-full rounded-full"
          style={{ backgroundColor: stage.color }}
          animate={{ width: `${Math.min(100, (rate / 30) * 100)}%` }}
          transition={{ duration: 0.5 }}
        />
      </div>
    </motion.div>
  );
}

interface Props {
  metrics: PipelineMetrics;
  actions: DispatchAction[];
  dlqEvents: DlqEvent[];
  // Fake sparkline history — just use last 20 values derived from current rate + noise
  topicHistory?: Record<string, number[]>;
}

export function StreamDagView({ metrics, actions, dlqEvents, topicHistory = {} }: Props) {
  const topicNames = [
    'raw_telemetry',
    'validated_events',
    'vehicle_twins',
    'hazard_geofences',
    'raw_charger_status',
    'charger_truth',
    'dispatch_actions',
    'dlq_events',
  ];

  const latestAction = useMemo(
    () => actions.sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions]
  );

  const stageRates: Record<StageId, number> = {
    gatekeeper: metrics.events_per_sec,
    swarm: (metrics.topic_rates['hazard_geofences'] ?? 0),
    twin: (metrics.topic_rates['vehicle_twins'] ?? 0),
    charger: (metrics.topic_rates['charger_truth'] ?? 0),
    dispatch: (metrics.topic_rates['dispatch_actions'] ?? 0),
  };

  return (
    <div className="flex h-full flex-col overflow-hidden pt-14">
      {/* Sub-header */}
      <div className="flex items-center gap-4 border-b border-muted/10 bg-plinth/90 px-6 py-3 backdrop-blur-sm">
        <p className="font-mono text-[11px] tracking-[0.12em] text-muted uppercase">⬡ Stream DAG · 5-stage Condense Pipeline</p>
        <div className="ml-auto flex gap-4 font-mono text-[11px]">
          <span className="text-ink">{metrics.events_per_sec.toFixed(0)} ev/s</span>
          <span className="text-muted">{metrics.e2e_latency_ms}ms e2e</span>
          <span className={metrics.dlq_count > 0 ? 'text-ember' : 'text-muted'}>DLQ {metrics.dlq_count}</span>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-4 overflow-auto p-6">
        {/* Pipeline flow */}
        <div>
          <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-2">Pipeline Stages</p>
          <div className="flex items-stretch gap-2">
            {STAGES.map((stage, i) => (
              <div key={stage.id} className="flex items-center gap-2 flex-1 min-w-0">
                <StageCard stage={stage} rate={stageRates[stage.id]} stageIdx={i} />
                {i < STAGES.length - 1 && (
                  <div className="shrink-0 font-mono text-muted text-lg">→</div>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Topic throughput */}
          <div className="ion-paper p-4 lg:col-span-2">
            <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-3">Topic Throughput</p>
            {topicNames.map((topic) => {
              const rate = metrics.topic_rates[topic] ?? 0;
              const color = STAGES.find((s) => s.topicOut === topic)?.color ?? '#A09C95';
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
          <div className="ion-paper p-4 flex flex-col">
            <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-3">
              DLQ Events <span className="text-ember">{dlqEvents.length}</span>
            </p>
            {dlqEvents.length === 0 ? (
              <p className="text-[11px] text-muted text-center mt-4">no events</p>
            ) : (
              <div className="flex-1 overflow-y-auto">
                {dlqEvents.slice(-10).reverse().map((e) => (
                  <DlqRow key={e.dlq_id} event={e} />
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Latency waterfall */}
        {latestAction && (
          <div className="ion-paper p-4">
            <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-3">
              Latency Waterfall · {latestAction.action_type}
            </p>
            <LatencyWaterfall action={latestAction} />
            <p className="mt-2 font-mono text-[10px] text-muted text-right">
              Total {latestAction.causal_chain.reduce((s, c) => s + c.latency_ms, 0)}ms
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
