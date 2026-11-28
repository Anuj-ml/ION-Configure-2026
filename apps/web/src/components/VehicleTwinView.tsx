import { useState, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import type { VehicleTwin, DispatchAction, CityId } from '../types';

// Simple SVG arc gauge
function SocGauge({ soc, soh }: { soc: number; soh: number }) {
  const r = 54;
  const cx = 70;
  const cy = 70;
  const startAngle = -210;
  const sweepTotal = 240;
  const sweepSoc = (soc / 100) * sweepTotal;

  function polarToXY(deg: number) {
    const rad = ((deg - 90) * Math.PI) / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }
  function describeArc(startDeg: number, endDeg: number) {
    const s = polarToXY(startDeg);
    const e = polarToXY(endDeg);
    const large = endDeg - startDeg > 180 ? 1 : 0;
    return `M ${s.x} ${s.y} A ${r} ${r} 0 ${large} 1 ${e.x} ${e.y}`;
  }

  const socColor = soc < 20 ? '#E05A2B' : soc < 40 ? '#F59E0B' : '#7EC8A4';

  return (
    <svg width="140" height="140" viewBox="0 0 140 140" className="mx-auto">
      {/* Track */}
      <path
        d={describeArc(startAngle, startAngle + sweepTotal)}
        fill="none"
        stroke="#E8E4DD"
        strokeWidth="10"
        strokeLinecap="round"
      />
      {/* SOC fill */}
      <motion.path
        d={describeArc(startAngle, startAngle + sweepSoc)}
        fill="none"
        stroke={socColor}
        strokeWidth="10"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.6, ease: 'easeOut' }}
      />
      {/* Center text */}
      <text x={cx} y={cy - 6} textAnchor="middle" className="font-mono" fill="#181A18" fontSize="22" fontWeight="600">
        {soc.toFixed(0)}%
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fill="#4D504B" fontSize="10">
        SOC
      </text>
      <text x={cx} y={cy + 26} textAnchor="middle" fill="#4D504B" fontSize="9">
        SoH {soh.toFixed(0)}%
      </text>
    </svg>
  );
}

// Drain breakdown horizontal stacked bar
const DRAIN_COLORS = {
  base_drive: '#7EC8A4',
  ac_thermal: '#93C5FD',
  traffic_grade: '#F59E0B',
  driver_aggression: '#E05A2B',
};
const DRAIN_LABELS: Record<string, string> = {
  base_drive: 'Base Drive',
  ac_thermal: 'A/C Thermal',
  traffic_grade: 'Traffic Grade',
  driver_aggression: 'Driver Style',
};

function DrainBar({ breakdown }: { breakdown: VehicleTwin['drain_breakdown_wh_km'] }) {
  const total = Object.values(breakdown).reduce((s, v) => s + v, 0) || 1;
  const segments = Object.entries(breakdown) as [keyof typeof DRAIN_COLORS, number][];

  return (
    <div className="mt-3">
      <p className="mb-1.5 font-mono text-[10px] tracking-widest text-muted uppercase">Drain Breakdown</p>
      <div className="flex h-5 w-full overflow-hidden rounded-full">
        {segments.map(([key, val]) => (
          <motion.div
            key={key}
            style={{ backgroundColor: DRAIN_COLORS[key] }}
            initial={{ flex: 0 }}
            animate={{ flex: val / total }}
            transition={{ duration: 0.5 }}
            title={`${DRAIN_LABELS[key]}: ${val.toFixed(1)} Wh/km`}
          />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
        {segments.map(([key, val]) => (
          <span key={key} className="flex items-center gap-1 text-[10px] text-muted">
            <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: DRAIN_COLORS[key] }} />
            {DRAIN_LABELS[key]} {val.toFixed(1)}
          </span>
        ))}
      </div>
    </div>
  );
}

// Causal chain accordion
function CausalChain({ action }: { action: DispatchAction }) {
  const [open, setOpen] = useState(false);
  const totalMs = action.causal_chain.reduce((s, s2) => s + s2.latency_ms, 0);

  return (
    <div className="ion-paper mt-3 overflow-hidden">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center justify-between px-3 py-2 text-left"
      >
        <span className="font-mono text-[11px] text-muted uppercase tracking-wide">Causal Chain</span>
        <span className="font-mono text-[11px] text-muted">{totalMs}ms total {open ? '▴' : '▾'}</span>
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ height: 0 }}
            animate={{ height: 'auto' }}
            exit={{ height: 0 }}
            className="overflow-hidden"
          >
            <div className="border-t border-muted/10 px-3 pb-3 pt-2 space-y-1.5">
              {action.causal_chain.map((step, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="font-mono text-[9px] w-16 shrink-0 text-muted">{step.stage}</span>
                  <div className="flex-1 h-2 bg-plinth rounded-full overflow-hidden">
                    <motion.div
                      className="h-full rounded-full bg-chartreuse"
                      initial={{ width: 0 }}
                      animate={{ width: `${(step.latency_ms / totalMs) * 100}%` }}
                      transition={{ delay: i * 0.05, duration: 0.4 }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-ink w-10 text-right">{step.latency_ms}ms</span>
                  <span className="text-[10px] text-muted truncate max-w-[100px]">{step.label}</span>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Status pill colours (high-contrast fill + ink text)
const STATUS_PILL: Record<VehicleTwin['status'], string> = {
  NOMINAL: 'bg-sage/25 text-sage-ink border border-sage/50',
  DEFICIT_RISK: 'bg-terracotta text-ink border border-ink/20',
  CHARGING: 'bg-chartreuse text-ink border border-ink/20',
};

interface Props {
  city: CityId;
  twins: Record<string, VehicleTwin>;
  actions: DispatchAction[];
  selectedVehicleId: string;
  onSelectVehicle: (id: string) => void;
}

export function VehicleTwinView({ city, twins, actions, selectedVehicleId, onSelectVehicle }: Props) {
  const cityTwins = useMemo(
    () => Object.values(twins).filter((t) => t.city === city),
    [twins, city]
  );

  // Sort by energy margin ascending (most at-risk first), then SOC asc
  const sorted = useMemo(
    () =>
      [...cityTwins].sort((a, b) => {
        if (a.manifest_deficit_kwh !== b.manifest_deficit_kwh)
          return a.manifest_deficit_kwh - b.manifest_deficit_kwh;
        return a.soc_pct - b.soc_pct;
      }),
    [cityTwins]
  );

  const twin = twins[selectedVehicleId];

  // Latest dispatch for selected vehicle
  const latestAction = useMemo(
    () =>
      actions
        .filter((a) => a.primary_vehicle_id === selectedVehicleId || a.partner_vehicle_id === selectedVehicleId)
        .sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions, selectedVehicleId]
  );

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left: vehicle list */}
      <div className="flex w-56 flex-col border-r border-muted/10 bg-plinth/60 backdrop-blur-sm overflow-y-auto">
        <div className="sticky top-0 z-10 border-b border-muted/10 bg-plinth/90 px-3 py-2">
          <p className="font-mono text-[10px] tracking-widest text-muted uppercase">
            {city === 'bengaluru' ? 'BLR' : 'MUM'} · {sorted.length} vans
          </p>
        </div>
        {sorted.map((t) => (
          <button
            key={t.vehicle_id}
            onClick={() => onSelectVehicle(t.vehicle_id)}
            className={`flex items-center justify-between gap-1 border-b border-muted/5 px-3 py-2 text-left hover:bg-white/40 transition-colors ${
              t.vehicle_id === selectedVehicleId ? 'bg-white/60' : ''
            }`}
          >
            <div>
              <p className="font-mono text-[11px] font-semibold text-ink">{t.vehicle_id}</p>
              <p className="font-mono text-[9px] text-muted">{t.soc_pct.toFixed(0)}% SOC</p>
            </div>
            <span className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${STATUS_PILL[t.status]}`}>
              {t.status === 'DEFICIT_RISK' ? 'RISK' : t.status.slice(0, 4)}
            </span>
          </button>
        ))}
      </div>

      {/* Right: twin detail */}
      <div className="flex flex-1 flex-col overflow-y-auto p-6 gap-4">
        {!twin ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="font-mono text-sm text-muted">select a vehicle</p>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center gap-3">
              <h2 className="text-xl font-normal text-ink">{twin.vehicle_id}</h2>
              <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_PILL[twin.status]}`}>
                {twin.status.replace('_', ' ')}
              </span>
              {twin.is_charging && (
                <span className="rounded bg-chartreuse px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                  CHARGING @ {twin.charger_id}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* SOC Gauge */}
              <div className="ion-paper flex flex-col items-center p-4">
                <SocGauge soc={twin.soc_pct} soh={twin.soh_pct} />
                <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 w-full text-[11px]">
                  <span className="text-muted">Range</span>
                  <span className="text-right font-mono text-ink">{twin.effective_range_km.toFixed(0)} km</span>
                  <span className="text-muted">Pack temp</span>
                  <span className="text-right font-mono text-ink">{twin.pack_temp_c.toFixed(1)} °C</span>
                  <span className="text-muted">Impedance</span>
                  <span className="text-right font-mono text-ink">{twin.impedance_proxy_mohm.toFixed(1)} mΩ</span>
                  <span className="text-muted">Speed</span>
                  <span className="text-right font-mono text-ink">{twin.speed_kmh.toFixed(0)} km/h</span>
                </div>
              </div>

              {/* Drain + Energy Margin */}
              <div className="ion-paper p-4 lg:col-span-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-mono text-[10px] tracking-widest text-muted uppercase">Energy</p>
                    <p className="mt-0.5 text-2xl font-light text-ink">
                      {twin.live_wh_per_km.toFixed(1)} <span className="text-sm text-muted">Wh/km</span>
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className="font-mono text-[10px] tracking-widest text-muted uppercase"
                      title="Manifest = remaining delivery stops & route kWh required"
                    >
                      Energy Margin
                    </p>
                    <p
                      className={`mt-0.5 text-2xl font-medium tabular-nums ${
                        twin.manifest_deficit_kwh >= 0 ? 'text-sage-ink' : 'text-terracotta-ink'
                      }`}
                    >
                      {twin.manifest_deficit_kwh >= 0 ? '+' : ''}{twin.manifest_deficit_kwh.toFixed(1)}{' '}
                      <span className="text-sm text-muted">kWh</span>
                    </p>
                    <p className="text-[10px] text-muted">
                      Manifest = remaining stops &amp; route kWh required
                    </p>
                  </div>
                </div>

                <DrainBar breakdown={twin.drain_breakdown_wh_km} />

                {/* Stops at risk */}
                {twin.stops_at_risk.length > 0 && (
                  <div className="mt-3 rounded-lg bg-terracotta/15 border border-terracotta/40 p-2">
                    <p className="font-mono text-[10px] text-terracotta-ink font-semibold uppercase tracking-wide mb-1">
                      Stops at Risk
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {twin.stops_at_risk.map((s) => (
                        <span key={s} className="rounded bg-terracotta px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Aggression score */}
                <div className="mt-3 flex items-center gap-2 text-[11px]">
                  <span className="text-muted">Driver aggression:</span>
                  <div className="flex-1 h-2 bg-stone border border-ink/15 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        twin.driver_aggression_score >= 0.65
                          ? 'bg-terracotta'
                          : twin.driver_aggression_score >= 0.4
                            ? 'bg-amber'
                            : 'bg-sage'
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, twin.driver_aggression_score * 100))}%` }}
                    />
                  </div>
                  <span className="font-mono text-ink tabular-nums">
                    {(twin.driver_aggression_score * 100).toFixed(0)}% ({twin.driver_aggression_score.toFixed(2)})
                  </span>
                </div>
              </div>
            </div>

            {/* Causal chain from latest dispatch */}
            {latestAction && <CausalChain action={latestAction} />}

            {/* Latest dispatch summary */}
            {latestAction && (
              <div className="ion-paper p-4">
                <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-1">Latest Dispatch</p>
                <p className="text-sm text-ink">{latestAction.summary}</p>
                <div className="mt-2 flex gap-4 text-[11px] text-muted">
                  <span>Action: <span className="text-ink font-mono">{latestAction.action_type}</span></span>
                  <span>SLA saved: <span className="text-ink font-mono">{latestAction.est_sla_saved_min}m</span></span>
                  <span>Saved: <span className="text-ink font-mono">₹{latestAction.est_cost_avoided_inr}</span></span>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
