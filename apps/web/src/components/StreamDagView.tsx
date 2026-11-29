import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { AgentHealth, AgentTraceEntry, CityId, DlqEvent, DispatchAction, PipelineMetrics } from '../types';
import { Button, Sticker, Window } from './ui';

const STAGES = [
  { id: 'gatekeeper', code: '01', label: 'GATEKEEPER', sub: 'DLQ · 15s watermark', bg: 'bg-paper', topicOut: 'ion.can.telemetry', eventDriven: false },
  { id: 'swarm', code: '02', label: 'H3 SWARM', sub: 'res-9 · 3/3 consensus', bg: 'bg-paper', topicOut: 'ion.hazards.geofences', eventDriven: true },
  { id: 'twin', code: '03', label: 'VEHICLE TWIN', sub: 'physics · manifest', bg: 'bg-paper', topicOut: 'ion.vehicle.twins', eventDriven: false },
  { id: 'charger', code: '04', label: 'CHARGER TRUTH', sub: 'audit · 60m waves', bg: 'bg-paper', topicOut: 'ion.chargers.truth', eventDriven: true },
  { id: 'dispatch', code: '05', label: 'DISPATCH JOIN', sub: 'ack lifecycle join', bg: 'bg-paper', topicOut: 'ion.actions.dispatch', eventDriven: true },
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

function TopicRow({ name, rate, lastEventMs, nowMs, sparkValues }: { name: string; rate: number; lastEventMs?: number; nowMs: number; sparkValues: number[] }) {
  const active = rate > 0;
  const agoSec = lastEventMs ? Math.max(0, Math.floor((nowMs - lastEventMs) / 1000)) : null;
  return (
    <div className="flex items-center gap-3 py-1.5 border-b border-ink/20 last:border-0 font-mono text-[11px]">
      <span
        className={`h-2.5 w-2.5 rounded-[2px] border border-ink shrink-0 ${
          active ? 'bg-sage animate-pulse' : 'bg-paper'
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
      <span className="text-ink font-bold w-24 text-right tabular-nums text-[10px]">
        {active ? `${rate.toFixed(1)}/s` : agoSec !== null ? `idle (${agoSec}s)` : 'idle'}
      </span>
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
  lastEventMs,
  nowMs,
  transformMs,
  stageIdx,
}: {
  stage: (typeof STAGES)[number];
  rate: number;
  lastEventMs?: number;
  nowMs: number;
  transformMs: number | null | undefined;
  stageIdx: number;
}) {
  const passing = rate > 0;
  const agoSec = lastEventMs ? Math.max(0, Math.floor((nowMs - lastEventMs) / 1000)) : null;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: stageIdx * 0.04 }}
      className={`ion-rugged p-3 text-ink flex flex-col justify-between gap-2 min-w-[165px] flex-1 ${stage.bg}`}
    >
      <div className="flex items-center justify-between gap-1 border-b border-ink/25 pb-1.5">
        <span className="font-wide text-[10px] font-bold">
          {stage.code} {stage.label}
        </span>
        <span
          className={`h-2.5 w-2.5 rounded-full border border-ink ${
            passing ? 'bg-sage animate-pulse' : 'bg-stone'
          }`}
          title={passing ? 'Real events passing' : 'Event-driven idle'}
        />
      </div>

      <p className="font-mono text-[10px] font-medium text-muted">{stage.sub}</p>

      <div className="border border-ink bg-stone rounded-[6px] px-2 py-1.5 flex items-baseline justify-between gap-1">
        {passing ? (
          <span className="font-stencil text-[22px] text-ink tabular-nums">
            {rate.toFixed(0)}
            <span className="text-[11px] font-mono">/s</span>
          </span>
        ) : (
          <span className="font-mono text-[10px] font-bold text-muted tabular-nums leading-tight">
            {agoSec !== null ? `idle — ${agoSec}s ago` : 'idle — awaiting event'}
          </span>
        )}
        <span
          className={`rounded border border-ink px-1.5 py-0.5 font-mono text-[9px] font-bold tabular-nums shrink-0 ${
            transformMs != null ? 'bg-paper text-ink' : 'bg-paper text-muted'
          }`}
        >
          {transformMs != null ? `${transformMs.toFixed(2)}ms` : '— ms'}
        </span>
      </div>

      <span className="font-mono text-[8px] font-bold uppercase truncate text-muted">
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
  agentHealth?: AgentHealth | null;
  agentTrace?: AgentTraceEntry[];
  onToggleForceFail?: (enabled: boolean) => void;
}

export function StreamDagView({
  metrics,
  actions,
  dlqEvents,
  dlqTotal,
  topicHistory = {},
  agentHealth,
  agentTrace = [],
  onToggleForceFail,
}: Props) {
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
    <div className="flex h-full flex-col overflow-y-auto no-scrollbar gap-3 pr-1 pb-4">
      {/* Header */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 shrink-0">
        <div className="ion-rugged bg-paper text-ink p-4 lg:col-span-7 flex items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <p className="font-display text-[22px] text-ink">Under the Hood</p>
              <span className="rounded-[6px] border border-ink bg-stone px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-ink">
                for judges / engineers
              </span>
            </div>
            <p className="font-mono text-[10px] text-muted mt-1">
              5 stateful Condense streaming stages · per-stage TRANSFORM ms vs END-TO-END Kafka + network latency
            </p>
          </div>
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="font-stencil text-[46px] text-ink tabular-nums">
              {metrics.events_per_sec.toFixed(0)}
            </span>
            <span className="font-stencil text-[22px] text-ink uppercase">EV/S</span>
          </div>
        </div>

        <div className="ion-rugged bg-stone text-ink p-4 lg:col-span-5 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between">
            <div>
              <span className="font-mono text-[12px] font-bold">KAFKA // 9 OF 9 TOPICS</span>
              <p className="font-mono text-[10px] font-bold mt-0.5 tabular-nums text-muted">
                E2E LATENCY: {metrics.e2e_latency_ms} ms (Kafka + network)
              </p>
            </div>
            <Sticker tone={dlqTotal > 0 ? 'terracotta' : 'sage'} tilt={0}>
              DLQ {dlqTotal}
            </Sticker>
          </div>
          <p className="font-mono text-[10px] text-muted border-t border-ink/20 pt-2">
            All stream logic executes inside Condense (`tensors-ion`). Event-driven stages show last-event age when quiet.
          </p>
        </div>
      </div>

      {/* 5 Stage Plates */}
      <div className="flex flex-wrap xl:flex-nowrap items-stretch gap-2">
        {STAGES.map((stage, i) => (
          <div key={stage.id} className="flex items-center gap-2 flex-1 min-w-[165px]">
            <StagePlate
              stage={stage}
              rate={stageRates[stage.id]}
              lastEventMs={metrics.topic_last_event_ms?.[stage.topicOut]}
              nowMs={nowMs}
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

      {/* Topic Rates + DLQ */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Window
          title="KAFKA_TOPIC_NODES (9/9 BUDGET)"
          headerTone="ink"
          className="lg:col-span-7"
          bodyClassName="p-4 bg-stone"
        >
          {topicNames.map((topic) => {
            const rate = metrics.topic_rates[topic] ?? 0;
            return (
              <TopicRow
                key={topic}
                name={topic}
                rate={rate}
                lastEventMs={metrics.topic_last_event_ms?.[topic]}
                nowMs={nowMs}
                sparkValues={topicHistory[topic] ?? [rate]}
              />
            );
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

      {/* Causal Trace Ledger */}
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
                    selected ? 'bg-ink text-paper font-bold' : 'hover:bg-stone text-ink'
                  }`}
                >
                  <span className="truncate">
                    {act.action_id} · {act.action_type} ({act.primary_vehicle_id})
                  </span>
                  <span className="shrink-0 rounded border border-ink bg-paper text-ink px-1.5 py-0.5 tabular-nums">
                    {sumMs.toFixed(2)}ms
                  </span>
                </button>
              );
            })}
          </div>
          <div className="lg:col-span-6 p-3 bg-ink text-paper font-mono text-[10px] max-h-[260px] overflow-auto no-scrollbar">
            <div className="mb-1 text-paper/70 uppercase text-[9px]">
              :: RAW JSON PAYLOAD ({activeAction.action_id})
            </div>
            <pre className="whitespace-pre-wrap break-all leading-relaxed">
              {JSON.stringify(activeAction, null, 2)}
            </pre>
          </div>
        </Window>
      )}

      {/* ION Agent Trace (Last 20 calls: model, latency, tokens, tool calls, fallback reason) */}
      <Window
        title="AGENT_TRACE // LAST 20 LLM CALLS"
        headerTone="ink"
        badge={
          <div className="flex items-center gap-2">
            <span className="rounded-[5px] border border-paper/30 bg-paper/15 px-1.5 py-0.5 font-mono text-[9px] font-bold">
              {agentHealth?.active_chip ?? 'OFFLINE'}
            </span>
            {onToggleForceFail && agentHealth && (
              <Button
                variant={agentHealth.force_primary_fail ? 'terracotta' : 'stone'}
                size="sm"
                onClick={() => onToggleForceFail(!agentHealth.force_primary_fail)}
                title="Simulate HTTP 429 on primary model (qwen/qwen3.8-27b) to test fallback"
              >
                <span>{agentHealth.force_primary_fail ? '429 FORCED (BACKUP)' : 'SIMULATE 429 FALLBACK'}</span>
              </Button>
            )}
          </div>
        }
        bodyClassName="p-0 overflow-x-auto bg-paper"
      >
        {agentTrace.length === 0 ? (
          <p className="p-4 text-center font-mono text-[11px] text-muted">
            :: no agent calls recorded yet
          </p>
        ) : (
          <table className="w-full text-left border-collapse font-mono text-[10px]">
            <thead>
              <tr className="border-b-2 border-ink bg-stone text-ink uppercase">
                <th className="px-3 py-2">SURFACE</th>
                <th className="px-3 py-2">MODEL CHIP</th>
                <th className="px-3 py-2">LATENCY</th>
                <th className="px-3 py-2">TOKENS</th>
                <th className="px-3 py-2">TOOL CALLS</th>
                <th className="px-3 py-2">FALLBACK REASON</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/20">
              {agentTrace.map((t, idx) => (
                <tr key={`${t.ts_ms}-${idx}`}>
                  <td className="px-3 py-1.5 font-bold uppercase">{t.surface}</td>
                  <td className="px-3 py-1.5">
                    <Sticker
                      tone={t.chip.includes('FALLBACK') ? 'amber' : t.chip.includes('RULES') ? 'terracotta' : 'sage'}
                      tilt={0}
                      className="text-[8px]"
                    >
                      {t.chip}
                    </Sticker>
                  </td>
                  <td className="px-3 py-1.5 tabular-nums font-bold">{t.latency_ms.toFixed(0)} ms</td>
                  <td className="px-3 py-1.5 tabular-nums">{t.tokens ?? '—'}</td>
                  <td className="px-3 py-1.5 text-muted">
                    {t.tool_calls.length > 0 ? t.tool_calls.join(' · ') : '—'}
                  </td>
                  <td className="px-3 py-1.5 text-terracotta-ink">{t.fallback_reason ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Window>
    </div>
  );
}
