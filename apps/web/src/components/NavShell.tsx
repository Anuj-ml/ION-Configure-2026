import { Activity, Map as MapIcon, Pause, Play, Truck, Waypoints, Zap } from 'lucide-react';
import type { PipelineMetrics, ViewId } from '../types';
import { JargonLegend } from './JargonLegend';

interface NavShellProps {
  view: ViewId;
  onViewChange: (v: ViewId) => void;
  paused: boolean;
  onTogglePause: () => void;
  connected: boolean;
  dlqCount: number;
  metrics: PipelineMetrics;
}

const VIEWS: { id: ViewId; label: string; subtitle?: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'Console', icon: MapIcon },
  { id: 'waves', label: 'Chargers', icon: Zap },
  { id: 'twin', label: 'Van Detail', icon: Truck },
  { id: 'dag', label: 'Under the Hood', subtitle: 'for judges / engineers', icon: Waypoints },
];

export function NavShell({
  view,
  onViewChange,
  paused,
  onTogglePause,
  connected,
  dlqCount,
  metrics,
}: NavShellProps) {
  return (
    <>
      {/* Top Bar: Persistent Operator Header + Nav + Telemetry */}
      <header className="pointer-events-none fixed inset-x-0 top-2.5 z-30 flex items-center justify-between gap-2 px-3">
        {/* Top-Left Product Identity + Sandbox Badge */}
        <div className="pointer-events-auto ion-paper flex items-center gap-2 px-3 py-1.5 shrink-0">
          <span className="font-display text-sm tracking-tight text-ink">ION</span>
          <span
            className={`h-2.5 w-2.5 rounded-full border border-ink transition-colors duration-150 ${
              connected ? 'bg-sage' : 'bg-terracotta'
            }`}
            title={connected ? 'Condense stream live' : 'Reconnecting'}
            aria-hidden="true"
          />
          <span className="hidden xl:inline font-mono text-[10px] font-semibold text-ink/85">
            DISPATCHER CONSOLE · Mumbai EV fleet · 18 vans · Monsoon shift (synthetic data)
          </span>
          <span className="xl:hidden font-mono text-[10px] font-semibold text-ink/85">
            DISPATCHER CONSOLE · Mumbai · 18 vans
          </span>
          <span
            className="rounded-[5px] border border-ink bg-amber px-1.5 py-0.5 font-mono text-[9px] font-bold uppercase text-ink"
            title="Synthetic telemetry only — no real vehicle control"
          >
            SANDBOX
          </span>
        </div>

        {/* Top-Right View Switcher + Live Condense HUD + Glossary */}
        <nav
          aria-label="Primary"
          className="pointer-events-auto ion-paper flex items-center gap-1 p-1 shrink-0"
        >
          {VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                title={v.subtitle ? `${v.label} (${v.subtitle})` : v.label}
                onClick={() => onViewChange(v.id)}
                className={`min-h-[28px] rounded-[9px] border-2 px-2.5 py-0.5 text-[11px] font-semibold transition-colors duration-150 cursor-pointer whitespace-nowrap ${
                  active
                    ? 'border-ink bg-chartreuse text-ink'
                    : 'border-transparent text-ink hover:bg-stone'
                }`}
              >
                {v.label}
              </button>
            );
          })}
          <span
            className="mx-0.5 h-5 w-0.5 bg-ink/20"
            role="separator"
            aria-orientation="vertical"
          />
          <div
            className="hidden md:flex items-center gap-1.5 px-2 font-mono text-[10px] font-semibold text-ink tabular-nums"
            title="Live Condense pipeline throughput, end-to-end latency, and quarantined DLQ count"
          >
            <Activity className="h-3.5 w-3.5 text-sage-ink" aria-hidden="true" />
            <span>{metrics.events_per_sec.toFixed(0)}/s</span>
            <span className="text-muted">·</span>
            <span>{metrics.e2e_latency_ms}ms</span>
            <span className="text-muted">·</span>
            <span
              className={`rounded-[5px] border border-ink px-1.5 py-0.5 ${
                dlqCount > 0 ? 'bg-terracotta text-ink' : 'bg-stone text-ink'
              }`}
            >
              DLQ {dlqCount}
            </span>
          </div>
          <JargonLegend compact />
        </nav>
      </header>

      {/* Left Paper Icon Rail (Mumbai-only V3; quick views + stream pause) */}
      <aside
        role="toolbar"
        aria-orientation="vertical"
        aria-label="Quick views and stream controls"
        className="ion-paper fixed left-3 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1.5 p-1.5"
      >
        <div
          className="rounded-[8px] border-2 border-ink bg-ink px-1.5 py-1 font-mono text-[9px] font-bold tracking-wider text-paper"
          title="Mumbai EV fleet corridor (18 vans)"
        >
          MUM
        </div>

        <span
          className="my-0.5 h-0.5 w-6 bg-ink/20"
          role="separator"
          aria-orientation="horizontal"
        />

        <div role="group" aria-label="Quick views" className="flex flex-col gap-1">
          {VIEWS.map((v) => {
            const Icon = v.icon;
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                aria-label={v.label}
                aria-pressed={active}
                title={v.subtitle ? `${v.label} — ${v.subtitle}` : v.label}
                onClick={() => onViewChange(v.id)}
                className={`flex min-h-[32px] min-w-[34px] items-center justify-center rounded-[10px] border-2 transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'border-ink bg-chartreuse text-ink'
                    : 'border-transparent text-ink hover:bg-stone'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <span
          className="my-0.5 h-0.5 w-6 bg-ink/20"
          role="separator"
          aria-orientation="horizontal"
        />

        <button
          type="button"
          aria-pressed={paused}
          aria-label={paused ? 'Resume live stream updates' : 'Pause live stream updates'}
          title={paused ? 'Resume stream' : 'Pause stream'}
          onClick={onTogglePause}
          className={`flex min-h-[32px] min-w-[34px] items-center justify-center rounded-[10px] border-2 transition-colors duration-150 cursor-pointer ${
            paused
              ? 'border-ink bg-terracotta text-ink'
              : 'border-transparent text-ink hover:bg-stone'
          }`}
        >
          {paused ? (
            <Play className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Pause className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </aside>
    </>
  );
}
