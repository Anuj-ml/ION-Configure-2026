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
      {/* Top-Left Brand Capsule */}
      <header className="pointer-events-none fixed inset-x-0 top-4 z-30 flex items-center justify-between px-5">
        <div className="pointer-events-auto ion-glass flex items-center gap-2.5 rounded-full px-4 py-2">
          <span className="text-sm font-medium tracking-tight text-ink">*</span>
          <span className="font-mono text-xs font-medium tracking-[0.14em] text-ink uppercase">
            :: ION
          </span>
          <span
            className={`h-2 w-2 rounded-full transition-colors ${
              connected ? 'bg-sage animate-pulse' : 'bg-terracotta'
            }`}
            title={connected ? 'Condense stream live' : 'Reconnecting'}
            aria-hidden="true"
          />
        </div>

        {/* Top-Center Floating View Switcher + Telemetry HUD */}
        <nav
          aria-label="Primary"
          className="pointer-events-auto ion-glass flex items-center gap-1 rounded-full p-1.5"
        >
          {VIEWS.map((v) => {
            const active = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => onViewChange(v.id)}
                className={`min-h-[32px] rounded-full px-3.5 py-1 text-[13px] font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-ink text-paper'
                    : 'text-muted hover:text-ink hover:bg-black/5'
                }`}
              >
                {v.label}
              </button>
            );
          })}
          <span
            className="mx-1 h-4 w-px bg-black/10"
            role="separator"
            aria-orientation="vertical"
          />
          <div
            className="flex items-center gap-2 px-2.5 font-mono text-[11px] text-ink tabular-nums"
            title="Live Condense pipeline throughput, end-to-end latency, and quarantined DLQ count"
          >
            <Activity className="h-3.5 w-3.5 text-sage" aria-hidden="true" />
            <span>{metrics.events_per_sec.toFixed(0)} ev/s</span>
            <span className="text-muted">·</span>
            <span>{metrics.e2e_latency_ms}ms</span>
            <span className="text-muted">·</span>
            <span className={dlqCount > 0 ? 'rounded bg-terracotta px-1.5 py-0.5 text-ink font-semibold' : 'text-muted'}>
              DLQ {dlqCount}
            </span>
          </div>
        </nav>

        {/* Right spacer so top-center bar stays clear of top-right map controls */}
        <div className="w-28 shrink-0" aria-hidden="true" />
      </header>

      {/* Slim Frosted Left Icon Rail */}
      <aside
        role="toolbar"
        aria-orientation="vertical"
        aria-label="Corridor and stream controls"
        className="ion-glass fixed left-3 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-1.5 rounded-2xl p-1.5"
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
                className={`min-h-[30px] min-w-[36px] rounded-xl font-mono text-[10px] font-medium tracking-wider transition-colors cursor-pointer ${
                  active ? 'bg-ink text-paper' : 'text-muted hover:text-ink hover:bg-black/5'
                }`}
              >
                {code}
              </button>
            );
          })}
        </div>

        <span
          className="my-1 h-px w-6 bg-black/10"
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
                className={`flex min-h-[32px] min-w-[32px] items-center justify-center rounded-xl transition-colors cursor-pointer ${
                  active ? 'bg-ink text-paper' : 'text-muted hover:text-ink hover:bg-black/5'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            );
          })}
        </div>

        <span
          className="my-1 h-px w-6 bg-black/10"
          role="separator"
          aria-orientation="horizontal"
        />

        <button
          type="button"
          aria-pressed={paused}
          aria-label={paused ? 'Resume live stream updates' : 'Pause live stream updates'}
          title={paused ? 'Resume stream' : 'Pause stream'}
          onClick={onTogglePause}
          className={`flex min-h-[32px] min-w-[32px] items-center justify-center rounded-xl transition-colors cursor-pointer ${
            paused ? 'bg-terracotta text-white' : 'text-muted hover:text-ink hover:bg-black/5'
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
