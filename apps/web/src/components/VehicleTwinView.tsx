import { useMemo } from 'react';
import { motion } from 'framer-motion';
import type { VehicleTwin, DispatchAction, CityId } from '../types';
import { Tile, Window, Sticker, Barcode, Gauge } from './ui';

// SOC arc gauge using design tokens
function SocGauge({ soc, soh }: { soc: number; soh: number }) {
  const r = 54, cx = 70, cy = 70;
  const startAngle = -210, sweepTotal = 240;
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

  const socColor = soc < 20 ? '#E46A4D' : soc < 40 ? '#F2B544' : '#6E9E75';

  return (
    <svg width="140" height="140" viewBox="0 0 140 140" className="mx-auto">
      {/* Track */}
      <path d={describeArc(startAngle, startAngle + sweepTotal)} fill="none" stroke="#EAE9E2" strokeWidth="10" strokeLinecap="round" />
      {/* SOC fill */}
      <motion.path
        d={describeArc(startAngle, startAngle + sweepSoc)}
        fill="none"
        stroke={socColor}
        strokeWidth="10"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 0.5, ease: 'easeOut' }}
      />
      <text x={cx} y={cy - 6} textAnchor="middle" fill="#181A18" fontSize="22" fontWeight="700" fontFamily="'Archivo Black', sans-serif">
        {soc.toFixed(0)}%
      </text>
      <text x={cx} y={cy + 12} textAnchor="middle" fill="#4D504B" fontSize="10" fontFamily="'JetBrains Mono', monospace">SOC</text>
      <text x={cx} y={cy + 26} textAnchor="middle" fill="#4D504B" fontSize="9" fontFamily="'JetBrains Mono', monospace">SoH {soh.toFixed(0)}%</text>
    </svg>
  );
}

// Drain breakdown stacked bar using token colors
const DRAIN_COLORS = {
  base_drive:        '#6E9E75',
  ac_thermal:        '#8D84F2',
  traffic_grade:     '#F2B544',
  driver_aggression: '#E46A4D',
};
const DRAIN_LABELS: Record<string, string> = {
  base_drive: 'Base Drive', ac_thermal: 'A/C Thermal',
  traffic_grade: 'Traffic Grade', driver_aggression: 'Driver Style',
};

function DrainBar({ breakdown }: { breakdown: VehicleTwin['drain_breakdown_wh_km'] }) {
  const total = Object.values(breakdown).reduce((s, v) => s + v, 0) || 1;
  const segments = Object.entries(breakdown) as [keyof typeof DRAIN_COLORS, number][];
  return (
    <div className="mt-3">
      <p className="mb-1.5 font-mono text-[10px] tracking-widest text-muted uppercase">:: DRAIN BREAKDOWN</p>
      <div className="flex h-5 w-full overflow-hidden rounded border-2 border-ink">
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
          <span key={key} className="flex items-center gap-1 font-mono text-[10px] text-muted">
            <span className="inline-block h-2 w-2 rounded-sm border border-ink/30" style={{ backgroundColor: DRAIN_COLORS[key] }} />
            {DRAIN_LABELS[key]} {val.toFixed(1)}
          </span>
        ))}
      </div>
    </div>
  );
}

// Causal chain accordion
function CausalChain({ action }: { action: DispatchAction }) {
  const totalMs = action.causal_chain.reduce((s, s2) => s + s2.latency_ms, 0);
  return (
    <Window
      title="Causal Chain"
      collapsible
      defaultCollapsed={true}
      headerTone="stone"
      bodyClassName="p-3 space-y-1.5"
    >
      <div className="flex justify-between font-mono text-[10px] text-muted pb-1 border-b border-ink/10">
        <span>{totalMs.toFixed(2)} ms total</span>
        <span>{action.action_type}</span>
      </div>
      {action.causal_chain.map((step, i) => (
        <div key={i} className="flex items-center gap-2">
          <span className="font-mono text-[9px] w-16 shrink-0 text-muted">{step.stage}</span>
          <div className="flex-1 h-2 bg-stone border border-ink/20 rounded overflow-hidden">
            <motion.div
              className="h-full bg-chartreuse"
              initial={{ width: 0 }}
              animate={{ width: `${(step.latency_ms / (totalMs || 0.01)) * 100}%` }}
              transition={{ delay: i * 0.05, duration: 0.4 }}
            />
          </div>
          <span className="font-mono text-[10px] text-ink w-10 text-right tabular-nums">{step.latency_ms}ms</span>
          <span className="text-[10px] text-muted truncate max-w-[100px]">{step.label}</span>
        </div>
      ))}
    </Window>
  );
}

// Status sticker tones
const STATUS_TONE: Record<VehicleTwin['status'], 'sage' | 'terracotta' | 'chartreuse'> = {
  NOMINAL: 'sage',
  DEFICIT_RISK: 'terracotta',
  CHARGING: 'chartreuse',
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

  const sorted = useMemo(
    () => [...cityTwins].sort((a, b) => {
      if (a.manifest_deficit_kwh !== b.manifest_deficit_kwh)
        return a.manifest_deficit_kwh - b.manifest_deficit_kwh;
      return a.soc_pct - b.soc_pct;
    }),
    [cityTwins]
  );

  const twin = twins[selectedVehicleId];

  const latestAction = useMemo(
    () => actions
      .filter((a) => a.primary_vehicle_id === selectedVehicleId || a.partner_vehicle_id === selectedVehicleId)
      .sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions, selectedVehicleId]
  );

  return (
    <div className="flex h-full overflow-hidden bg-night">
      {/* Left: vehicle list */}
      <div className="flex w-56 flex-col border-r-2 border-ink/30 bg-night overflow-y-auto">
        <div className="sticky top-0 z-10 border-b-2 border-ink/30 bg-night px-3 py-2">
          <p className="font-mono text-[10px] tracking-widest text-paper/60 uppercase">
            {city === 'bengaluru' ? 'BLR' : 'MUM'} · {sorted.length} vans
          </p>
        </div>
        {sorted.map((t) => {
          const isSelected = t.vehicle_id === selectedVehicleId;
          return (
            <button
              key={t.vehicle_id}
              onClick={() => onSelectVehicle(t.vehicle_id)}
              className={`flex items-center justify-between gap-1 border-b border-ink/10 px-3 py-2 text-left transition-colors duration-150 ${
                isSelected ? 'bg-chartreuse' : 'hover:bg-paper/10'
              }`}
            >
              <div>
                <p className={`font-mono text-[11px] font-semibold ${isSelected ? 'text-ink' : 'text-paper'}`}>
                  {t.vehicle_id}
                </p>
                <p className={`font-mono text-[9px] tabular-nums ${isSelected ? 'text-ink/70' : 'text-paper/50'}`}>
                  {t.soc_pct.toFixed(0)}% SOC
                </p>
              </div>
              <Sticker tone={STATUS_TONE[t.status]} tilt={t.status === 'DEFICIT_RISK' ? -3 : 2} className="text-[8px]">
                {t.status === 'DEFICIT_RISK' ? 'RISK' : t.status.slice(0, 4)}
              </Sticker>
            </button>
          );
        })}
      </div>

      {/* Right: twin detail */}
      <div className="flex flex-1 flex-col overflow-y-auto p-6 gap-4 bg-night">
        {!twin ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="font-mono text-sm text-paper/40">select a vehicle</p>
          </div>
        ) : (
          <>
            {/* Header */}
            <div className="flex items-center gap-3">
              <h2 className="font-['Archivo_Black'] text-2xl uppercase tracking-tight text-paper">
                {twin.vehicle_id}
              </h2>
              <Sticker tone={STATUS_TONE[twin.status]} tilt={-2}>
                {twin.status.replace('_', ' ')}
              </Sticker>
              {twin.is_charging && (
                <Sticker tone="chartreuse" tilt={2}>
                  CHARGING @ {twin.charger_id}
                </Sticker>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* SOC Gauge tile */}
              <Tile tone="paper" className="flex flex-col items-center p-4">
                <SocGauge soc={twin.soc_pct} soh={twin.soh_pct} />
                <div className="mt-2">
                  <Barcode code={twin.vehicle_id} height={18} />
                </div>
                <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 w-full text-[11px]">
                  <span className="text-muted">Range</span>
                  <span className="text-right font-mono text-ink tabular-nums">{twin.effective_range_km.toFixed(0)} km</span>
                  <span className="text-muted">Pack temp</span>
                  <span className="text-right font-mono text-ink tabular-nums">{twin.pack_temp_c.toFixed(1)} °C</span>
                  <span className="text-muted">Impedance</span>
                  <span className="text-right font-mono text-ink tabular-nums">{twin.impedance_proxy_mohm.toFixed(1)} mΩ</span>
                  <span className="text-muted">Speed</span>
                  <span className="text-right font-mono text-ink tabular-nums">{twin.speed_kmh.toFixed(0)} km/h</span>
                </div>
              </Tile>

              {/* Energy + Drain tile */}
              <Tile tone="paper" className="p-4 lg:col-span-2">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-mono text-[10px] tracking-widest text-muted uppercase">:: LIVE CONSUMPTION</p>
                    <p className="mt-0.5 font-['Archivo_Black'] text-3xl text-ink">
                      {twin.live_wh_per_km.toFixed(1)}
                      <span className="text-base font-normal ml-1 text-muted">Wh/km</span>
                    </p>
                  </div>
                  {/* Energy Margin KPI */}
                  <div className={`rounded-[10px] border-2 border-ink px-3 py-2 text-right shadow-[3px_3px_0_#181A18] ${
                    twin.manifest_deficit_kwh >= 0 ? 'bg-sage' : 'bg-terracotta'
                  }`}>
                    <p className="font-mono text-[9px] uppercase tracking-widest text-ink/70">Energy Margin</p>
                    <p className="font-['Archivo_Black'] text-2xl text-ink tabular-nums">
                      {twin.manifest_deficit_kwh >= 0 ? '+' : ''}{twin.manifest_deficit_kwh.toFixed(1)}
                      <span className="text-sm font-normal"> kWh</span>
                    </p>
                    <p className="font-mono text-[9px] text-ink/60">surplus = safe · deficit = risk</p>
                  </div>
                </div>

                <DrainBar breakdown={twin.drain_breakdown_wh_km} />

                {/* Stops at risk */}
                {twin.stops_at_risk.length > 0 && (
                  <div className="mt-3 rounded-[10px] border-2 border-terracotta bg-terracotta/15 p-2">
                    <p className="font-mono text-[10px] text-terracotta font-semibold uppercase tracking-wide mb-1">
                      Stops at Risk
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {twin.stops_at_risk.map((s) => (
                        <span key={s} className="rounded-[6px] border border-terracotta bg-terracotta px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink">
                          {s}
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* Driver aggression */}
                <div className="mt-3">
                  <p className="font-mono text-[10px] tracking-widest text-muted uppercase mb-1.5">:: DRIVER AGGRESSION</p>
                  <Gauge
                    value={twin.driver_aggression_score * 100}
                    max={100}
                    ticks={5}
                    tone={
                      twin.driver_aggression_score >= 0.65 ? 'terracotta'
                      : twin.driver_aggression_score >= 0.4 ? 'amber'
                      : 'sage'
                    }
                    label={`${(twin.driver_aggression_score * 100).toFixed(0)}% (${twin.driver_aggression_score.toFixed(2)})`}
                    unit="%"
                  />
                </div>
              </Tile>
            </div>

            {/* Causal chain */}
            {latestAction && <CausalChain action={latestAction} />}

            {/* Latest dispatch */}
            {latestAction && (
              <Window title="Latest Dispatch" headerTone="terracotta" collapsible bodyClassName="p-4">
                <p className="text-sm text-ink">{latestAction.summary}</p>
                <div className="mt-2 flex gap-4 font-mono text-[11px] text-muted">
                  <span>Action: <span className="text-ink">{latestAction.action_type}</span></span>
                  <span>SLA saved: <span className="text-ink">{latestAction.est_sla_saved_min}m</span></span>
                  <span>Saved: <span className="text-ink">₹{latestAction.est_cost_avoided_inr}</span></span>
                </div>
              </Window>
            )}
          </>
        )}
      </div>
    </div>
  );
}
