import { Activity, Map as MapIcon, Pause, Play, Truck, Waypoints, Zap } from 'lucide-react';
import type { CityId, PipelineMetrics, ViewId } from '../types';

interface NavShellProps {
  city: CityId;
  onCityChange: (c: CityId) => void;
  view: ViewId;
  onViewChange: (v: ViewId) => void;
  paused: boolean;
  onTogglePause: () => void;
  connected: boolean;
  dlqCount: number;
  metrics: PipelineMetrics;
}

const VIEWS: { id: ViewId; label: string; icon: typeof MapIcon }[] = [
  { id: 'map', label: 'Live Map', icon: MapIcon },
  { id: 'waves', label: 'Charge Waves', icon: Zap },
  { id: 'twin', label: 'Vehicle Twin', icon: Truck },
  { id: 'dag', label: 'Stream DAG', icon: Waypoints },
];

export function NavShell({
  city,
  onCityChange,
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
      {/* Top Bar: Brand + Primary Nav/Telemetry + Right Slot */}
      <header className="pointer-events-none fixed inset-x-0 top-3 z-30 flex items-center justify-between gap-3 px-3">
        {/* Top-Left Brand Paper Label */}
        <div className="pointer-events-auto ion-paper flex items-center gap-2.5 px-3.5 py-2 shrink-0">
          <span className="font-display text-sm tracking-tight text-ink">*</span>
          <span className="font-mono text-xs font-bold tracking-[0.14em] text-ink uppercase">
            :: ION
          </span>
          <span
            className={`h-2.5 w-2.5 rounded-full border border-ink transition-colors duration-150 ${
              connected ? 'bg-sage' : 'bg-terracotta'
            }`}
            title={connected ? 'Condense stream live' : 'Reconnecting'}
            aria-hidden="true"
          />
        </div>

        {/* Top-Center View Switcher + Live Condense HUD */}
        <nav
          aria-label="Primary"
          className="pointer-events-auto ion-paper flex items-center gap-1 p-1.5"
        >
          {VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onViewChange(v.id)}
                className={`min-h-[30px] rounded-[10px] border-2 px-3 py-1 text-[12px] font-semibold transition-colors duration-150 cursor-pointer ${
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
            className="mx-1 h-5 w-0.5 bg-ink/20"
            role="separator"
            aria-orientation="vertical"
          />
          <div
            className="flex items-center gap-2 px-2.5 font-mono text-[11px] font-semibold text-ink tabular-nums"
            title="Live Condense pipeline throughput, end-to-end latency, and quarantined DLQ count"
          >
            <Activity className="h-3.5 w-3.5 text-sage-ink" aria-hidden="true" />
            <span>{metrics.events_per_sec.toFixed(0)} ev/s</span>
            <span className="text-muted">·</span>
            <span>{metrics.e2e_latency_ms}ms</span>
            <span className="text-muted">·</span>
            <span
              className={`rounded-[6px] border border-ink px-1.5 py-0.5 ${
                dlqCount > 0 ? 'bg-terracotta text-ink' : 'bg-stone text-ink'
              }`}
            >
              DLQ {dlqCount}
            </span>
          </div>
        </nav>

        {/* Right spacer matching brand width */}
        <div className="w-28 shrink-0" aria-hidden="true" />
      </header>

      {/* Left Paper Icon Rail (reserves its own gutter) */}
      <aside
        role="toolbar"
        aria-orientation="vertical"
        aria-label="Corridor and stream controls"
        className="ion-paper fixed left-3 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1.5 p-1.5"
      >
        <div role="group" aria-label="City corridor" className="flex flex-col gap-1">
          {(['bengaluru', 'mumbai'] as CityId[]).map((c) => {
            const active = city === c;
            const code = c === 'bengaluru' ? 'BLR' : 'MUM';
            return (
              <button
                key={c}
                type="button"
                aria-pressed={active}
                aria-label={`Switch to ${c} corridor`}
                onClick={() => onCityChange(c)}
                className={`min-h-[30px] min-w-[38px] rounded-[10px] border-2 font-mono text-[10px] font-bold tracking-wider transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'border-ink bg-ink text-paper'
                    : 'border-transparent text-ink hover:bg-stone'
                }`}
              >
                {code}
              </button>
            );
          })}
        </div>

        <span
          className="my-1 h-0.5 w-6 bg-ink/20"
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
                title={v.label}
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
          className="my-1 h-0.5 w-6 bg-ink/20"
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
