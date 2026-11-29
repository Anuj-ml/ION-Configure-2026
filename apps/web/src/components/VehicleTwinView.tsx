import { useEffect, useMemo, useState } from 'react';
import type { VehicleTwin, DispatchAction, CityId } from '../types';
import { Barcode, CornerArrow, Gauge, PhaseTrio, ReticleBadge, Sticker, Window } from './ui';

const STATUS_TONE: Record<VehicleTwin['status'], 'sage' | 'terracotta' | 'chartreuse'> = {
  NOMINAL: 'sage',
  DEFICIT_RISK: 'terracotta',
  CHARGING: 'chartreuse',
};

function VerticalTickRuler({
  label,
  value,
  max,
  unit,
}: {
  label: string;
  value: number;
  max: number;
  unit: string;
}) {
  const pct = Math.max(4, Math.min(100, (value / max) * 100));
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="font-mono text-[8px] font-bold uppercase text-ink/80">{label}</span>
      <div className="flex items-end gap-1 h-16">
        <div className="flex flex-col justify-between h-full py-0.5">
          {[0, 1, 2, 3, 4].map((t) => (
            <span key={t} className="block w-1.5 h-[1.5px] bg-ink/70" />
          ))}
        </div>
        <div className="relative w-2.5 h-full border border-ink bg-paper/40 rounded-[2px] overflow-hidden flex items-end">
          <div className="w-full bg-ink transition-all duration-150" style={{ height: `${pct}%` }} />
        </div>
      </div>
      <span className="font-mono text-[9px] font-bold text-ink tabular-nums">
        {value.toFixed(0)}{unit}
      </span>
    </div>
  );
}

function AdsrDrainColumns({ breakdown }: { breakdown: VehicleTwin['drain_breakdown_wh_km'] }) {
  const cols = [
    { key: 'B', full: 'BASE DRIVE', val: breakdown.base_drive },
    { key: 'A', full: 'A/C THERMAL', val: breakdown.ac_thermal },
    { key: 'T', full: 'TRAFFIC', val: breakdown.traffic_grade },
    { key: 'D', full: 'DRIVER', val: breakdown.driver_aggression },
  ];
  const maxVal = Math.max(180, ...cols.map((c) => c.val));

  return (
    <div className="border-2 border-ink bg-amber/70 p-2 rounded-[8px]">
      <div className="grid grid-cols-4 gap-1.5 h-20">
        {cols.map((c) => {
          const hPct = Math.max(8, Math.min(100, (c.val / maxVal) * 100));
          return (
            <div
              key={c.key}
              title={`${c.full}: ${c.val.toFixed(1)} Wh/km`}
              className="flex flex-col justify-end border border-ink bg-paper/35 p-0.5"
            >
              <div
                className="w-full bg-terracotta border-t border-ink transition-all duration-150"
                style={{ height: `${hPct}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1 grid grid-cols-4 gap-1.5 text-center font-mono text-[10px] font-bold text-ink">
        {cols.map((c) => (
          <div key={c.key}>
            <div>{c.key}</div>
            <div className="text-[8px] font-normal tabular-nums">{c.val.toFixed(0)}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function MiniSparkline({ values, label, unit }: { values: number[]; label: string; unit: string }) {
  const pts = useMemo(() => {
    const src = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
    const min = Math.min(...src);
    const max = Math.max(...src, min + 0.1);
    return src
      .map((v, i) => {
        const x = (i / Math.max(1, src.length - 1)) * 90;
        const y = 22 - ((v - min) / (max - min)) * 18;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  }, [values]);

  const latest = values[values.length - 1] ?? 0;
  return (
    <div className="border border-ink bg-paper/55 px-2 py-1.5 rounded-[6px]">
      <div className="flex items-center justify-between font-mono text-[9px] text-ink">
        <span className="font-bold uppercase">{label}</span>
        <span className="tabular-nums font-semibold">
          {latest.toFixed(1)}{unit}
        </span>
      </div>
      <svg width="90" height="24" viewBox="0 0 90 24" className="mt-0.5 w-full" aria-hidden="true">
        <polyline points={pts} fill="none" stroke="#181A18" strokeWidth="1.75" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

function RangeRings({ naiveKm, effKm }: { naiveKm: number; effKm: number }) {
  const maxKm = Math.max(naiveKm, effKm, 20);
  const rOuter = 40;
  const rInner = Math.max(10, (effKm / maxKm) * rOuter);
  const lossPct = naiveKm > 0 ? Math.max(0, Math.round(((naiveKm - effKm) / naiveKm) * 100)) : 0;

  return (
    <div className="flex items-center gap-3">
      <svg width="94" height="94" viewBox="0 0 94 94" className="shrink-0" aria-label="Naive vs Effective range rings">
        <circle cx="47" cy="47" r={rOuter} fill="none" stroke="#181A18" strokeWidth="2" strokeDasharray="4 3" />
        <circle cx="47" cy="47" r={rInner} fill="#DCF376" fillOpacity="0.6" stroke="#181A18" strokeWidth="2.5" />
        <circle cx="47" cy="47" r="4" fill="#181A18" />
      </svg>
      <div className="space-y-1 font-mono text-[10px] text-ink">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border border-ink border-dashed inline-block" />
          <span>NAIVE: <strong className="tabular-nums">{naiveKm.toFixed(0)} km</strong></span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border border-ink bg-chartreuse inline-block" />
          <span>EFFECTIVE: <strong className="tabular-nums">{effKm.toFixed(0)} km</strong></span>
        </div>
        <div className="text-[9px] text-terracotta-ink font-bold tabular-nums">
          -{lossPct}% REAL-WORLD DERATE
        </div>
      </div>
    </div>
  );
}

interface Props {
  city: CityId;
  twins: Record<string, VehicleTwin>;
  actions: DispatchAction[];
  selectedVehicleId: string;
  onSelectVehicle: (id: string) => void;
}

export function VehicleTwinView({ city, twins, actions, selectedVehicleId, onSelectVehicle }: Props) {
  const [historyByVid, setHistoryByVid] = useState<
    Record<string, { temp: number[]; imp: number[]; soc: number[] }>
  >({});

  const twin = twins[selectedVehicleId];

  useEffect(() => {
    if (!twin) return;
    setHistoryByVid((prev) => {
      const cur = prev[twin.vehicle_id] ?? { temp: [], imp: [], soc: [] };
      return {
        ...prev,
        [twin.vehicle_id]: {
          temp: [...cur.temp, twin.pack_temp_c].slice(-24),
          imp: [...cur.imp, twin.impedance_proxy_mohm].slice(-24),
          soc: [...cur.soc, twin.soc_pct].slice(-24),
        },
      };
    });
  }, [twin]);

  const cityTwins = useMemo(
    () => Object.values(twins).filter((t) => t.city === city),
    [twins, city],
  );

  const sorted = useMemo(
    () =>
      [...cityTwins].sort((a, b) => {
        if (a.manifest_deficit_kwh !== b.manifest_deficit_kwh)
          return a.manifest_deficit_kwh - b.manifest_deficit_kwh;
        return a.soc_pct - b.soc_pct;
      }),
    [cityTwins],
  );

  const latestAction = useMemo(
    () =>
      actions
        .filter((a) => a.primary_vehicle_id === selectedVehicleId || a.partner_vehicle_id === selectedVehicleId)
        .sort((a, b) => b.created_ts_ms - a.created_ts_ms)[0],
    [actions, selectedVehicleId],
  );

  const vidHistory = historyByVid[selectedVehicleId] ?? {
    temp: twin ? [twin.pack_temp_c] : [],
    imp: twin ? [twin.impedance_proxy_mohm] : [],
    soc: twin ? [twin.soc_pct] : [],
  };

  return (
    <div className="flex h-full overflow-hidden gap-3">
      {/* Left: Rugged Fleet Selector */}
      <aside className="flex w-56 shrink-0 flex-col rounded-[18px] border-2 border-ink bg-paper shadow-[4px_4px_0_#181A18] overflow-hidden">
        <div className="border-b-2 border-ink bg-amber px-3.5 py-2.5 flex items-center justify-between text-ink">
          <span className="font-display text-[13px] tracking-wide uppercase">
            {city === 'bengaluru' ? 'BLR' : 'MUM'} FLEET
          </span>
          <span className="rounded-[6px] border-2 border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink tabular-nums">
            {sorted.length} UNITS
          </span>
        </div>
        <div className="flex-1 overflow-y-auto no-scrollbar divide-y divide-ink/15">
          {sorted.map((t) => {
            const isSelected = t.vehicle_id === selectedVehicleId;
            return (
              <button
                key={t.vehicle_id}
                type="button"
                onClick={() => onSelectVehicle(t.vehicle_id)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors duration-150 cursor-pointer ${
                  isSelected ? 'bg-chartreuse text-ink' : 'text-ink hover:bg-stone'
                }`}
              >
                <div>
                  <p className="font-wide text-[11px] font-bold">{t.vehicle_id}</p>
                  <p className={`font-mono text-[9px] tabular-nums ${isSelected ? 'text-ink/80' : 'text-muted'}`}>
                    {t.soc_pct.toFixed(0)}% · {t.manifest_deficit_kwh >= 0 ? '+' : ''}
                    {t.manifest_deficit_kwh.toFixed(1)} kWh
                  </p>
                </div>
                <Sticker
                  tone={STATUS_TONE[t.status]}
                  tilt={t.status === 'DEFICIT_RISK' ? -3 : 2}
                  className="text-[8px]"
                >
                  {t.status === 'DEFICIT_RISK' ? 'RISK' : t.status.slice(0, 4)}
                </Sticker>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right: Color-Blocked Industrial Hardware Bento */}
      <div className="flex-1 overflow-y-auto no-scrollbar pr-1 space-y-4">
        {!twin ? (
          <div className="flex h-full items-center justify-center">
            <p className="font-mono text-sm text-muted">:: select a vehicle unit</p>
          </div>
        ) : (
          <>
            {/* ROW 1: Terracotta Identity Plate (left) + Amber Energy Spec Plate (right) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Plate 01: Terracotta / Ink Unit Badge */}
              <section className="ion-rugged bg-terracotta text-ink p-3.5 lg:col-span-4 flex flex-col justify-between gap-2.5">
                <div className="flex items-start justify-between border-b border-ink pb-2">
                  <div>
                    <span className="font-mono text-[10px] font-bold tracking-widest uppercase">
                      UNIT // {twin.city.slice(0, 3).toUpperCase()}
                    </span>
                    <h2 className="font-wide text-[22px] leading-tight text-ink mt-0.5">
                      {twin.vehicle_id}
                    </h2>
                  </div>
                  <Sticker tone={STATUS_TONE[twin.status]} tilt={-3}>
                    {twin.status.replace('_', ' ')}
                  </Sticker>
                </div>

                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="font-retro text-[13px] font-semibold text-ink/85">
                      Live battery<br />state of charge
                    </p>
                    <p className="font-stencil text-[64px] text-ink mt-1 tabular-nums">
                      {twin.soc_pct.toFixed(0)}
                      <span className="text-[28px]">%</span>
                    </p>
                  </div>
                  <div className="flex items-end gap-3 border border-ink bg-paper/30 px-2.5 py-2 rounded-[8px]">
                    <VerticalTickRuler label="TEMP" value={twin.pack_temp_c} max={60} unit="°" />
                    <VerticalTickRuler label="IMP" value={twin.impedance_proxy_mohm} max={220} unit="mΩ" />
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-ink pt-2">
                  <Barcode code={twin.vehicle_id} height={18} />
                  {twin.is_charging ? (
                    <Sticker tone="chartreuse" tilt={2}>
                      @ {twin.charger_id}
                    </Sticker>
                  ) : (
                    <span className="font-mono text-[10px] font-bold tabular-nums">
                      SPD {twin.speed_kmh.toFixed(0)} KM/H
                    </span>
                  )}
                </div>
              </section>

              {/* Plate 02: Amber CBRPNK-style Spec Sheet */}
              <section className="ion-rugged bg-amber text-ink p-3.5 lg:col-span-8 flex flex-col justify-between gap-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-mono text-[10px] font-bold tracking-[0.14em] uppercase">
                      :: TELEMETRY SPEC SHEET // MANIFEST CLOSURE
                    </span>
                    <h3 className="font-wide text-[24px] leading-none text-ink mt-1">
                      ION DRAIN-{twin.vehicle_id.slice(-2)}
                    </h3>
                  </div>
                  <CornerArrow size={34} />
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-stretch">
                  <div className="md:col-span-5">
                    <AdsrDrainColumns breakdown={twin.drain_breakdown_wh_km} />
                  </div>
                  <div className="md:col-span-7 border-2 border-ink bg-paper/35 rounded-[8px] flex flex-col justify-between">
                    <div className="border-b border-ink px-2.5 py-1 flex justify-between font-mono text-[10px] font-bold">
                      <span>UNIT {twin.vehicle_id}</span>
                      <span>SOH {twin.soh_pct.toFixed(0)}%</span>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-y divide-ink font-mono text-[10px]">
                      <div className="p-2 flex items-center justify-between">
                        <span className="text-ink/75 uppercase text-[9px]">LIVE WH/KM</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          {twin.live_wh_per_km.toFixed(1)}
                        </span>
                      </div>
                      <div className="p-2 flex items-center justify-between">
                        <span className="text-ink/75 uppercase text-[9px]">ENERGY MARGIN</span>
                        <span
                          className={`border border-ink px-1.5 py-0.5 font-bold tabular-nums ${
                            twin.manifest_deficit_kwh >= 0 ? 'bg-sage text-ink' : 'bg-terracotta text-ink'
                          }`}
                        >
                          {twin.manifest_deficit_kwh >= 0 ? '+' : ''}
                          {twin.manifest_deficit_kwh.toFixed(1)} kWh
                        </span>
                      </div>
                      <div className="p-2 flex items-center justify-between">
                        <span className="text-ink/75 uppercase text-[9px]">ROUTE REM</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          {twin.remaining_route_km.toFixed(1)} km
                        </span>
                      </div>
                      <div className="p-2 flex items-center justify-between">
                        <span className="text-ink/75 uppercase text-[9px]">DETOUR ADD</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          +{twin.detour_km.toFixed(1)} km
                        </span>
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 border-t border-ink">
                      <Gauge
                        label="DRIVER AGGRESSION"
                        value={twin.driver_aggression_score * 100}
                        max={100}
                        ticks={6}
                        tone={
                          twin.driver_aggression_score >= 0.65
                            ? 'terracotta'
                            : twin.driver_aggression_score >= 0.4
                              ? 'amber'
                              : 'sage'
                        }
                        unit="%"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink pt-2">
                  <span className="font-wide text-[11px] font-bold">#{twin.vehicle_id}-CAN</span>
                  <span className="font-mono text-[9px] font-bold uppercase text-ink/80">
                    CORP // CONDENSE STAGE-3 PHYSICS TWIN
                  </span>
                  <PhaseTrio />
                </div>
              </section>
            </div>

            {/* ROW 2: Sage Pack Matrix (left) + Stone Stencil Range Closure (right) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Plate 03: Sage DPM SYSTM-style Pack Thermal & Sparklines */}
              <section className="ion-rugged bg-sage text-ink p-3.5 lg:col-span-6 flex flex-col justify-between gap-2.5">
                <div className="flex items-center justify-between border-b border-ink pb-2">
                  <span className="font-wide text-[16px]">ION PACK SYSTM</span>
                  <span className="font-mono text-[10px] font-bold">CE · 40 KWH</span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <MiniSparkline values={vidHistory.soc} label="SOC" unit="%" />
                  <MiniSparkline values={vidHistory.temp} label="PACK TEMP" unit="°C" />
                  <MiniSparkline values={vidHistory.imp} label="IMPEDANCE" unit="mΩ" />
                </div>

                {/* 4x6 Pack Cell Thermal Grid from pack_temp_c */}
                <div>
                  <div className="flex items-center justify-between font-mono text-[9px] font-bold uppercase mb-1">
                    <span>:: CELL THERMAL MATRIX (PACK {twin.pack_temp_c.toFixed(1)}°C)</span>
                    <span className="tabular-nums">USABLE {twin.usable_kwh.toFixed(2)} KWH</span>
                  </div>
                  <div className="grid grid-cols-8 gap-1 border border-ink bg-ink/15 p-1.5 rounded-[8px]">
                    {Array.from({ length: 24 }).map((_, idx) => {
                      const hotOffset = ((idx * 7) % 5) - 2;
                      const cellTemp = twin.pack_temp_c + hotOffset * 0.6;
                      const cls =
                        cellTemp >= 41
                          ? 'bg-terracotta'
                          : cellTemp >= 37
                            ? 'bg-amber'
                            : 'bg-chartreuse';
                      return (
                        <div
                          key={idx}
                          title={`Cell ${idx + 1}: ${cellTemp.toFixed(1)}°C`}
                          className={`h-4 rounded-[3px] border border-ink ${cls}`}
                        />
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-ink pt-2">
                  <span className="font-wide text-[20px]">TS-{twin.soh_pct.toFixed(0)}</span>
                  <span className="font-mono text-[9px] font-bold uppercase text-ink/80">
                    SORT BEFORE DISPATCH
                  </span>
                  <ReticleBadge size={26} />
                </div>
              </section>

              {/* Plate 04: Stone/Silver "Retro ai tecnology 25" Stencil Range Plate */}
              <section className="ion-rugged bg-stone text-ink p-3.5 lg:col-span-6 flex flex-col justify-between gap-2.5">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="font-retro text-[22px] font-medium text-ink">
                      Effective range<br />telemetry closure
                    </p>
                    <p className="font-mono text-[9px] uppercase tracking-widest text-muted mt-1">
                      :: NAIVE SPEC VS CONDENSE EFFECTIVE RANGE
                    </p>
                  </div>
                  <Sticker tone="ink" tilt={2}>
                    STAGE 3
                  </Sticker>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-baseline gap-1">
                    <span className="font-stencil text-[74px] text-ink tabular-nums">
                      {twin.effective_range_km.toFixed(0)}
                    </span>
                    <span className="font-stencil text-[52px] text-terracotta tabular-nums">
                      /{twin.naive_range_km.toFixed(0)}
                    </span>
                    <span className="font-mono text-[11px] font-bold text-ink ml-1">KM</span>
                  </div>
                  <RangeRings naiveKm={twin.naive_range_km} effKm={twin.effective_range_km} />
                </div>

                {twin.stops_at_risk.length > 0 ? (
                  <div className="rounded-[8px] border-2 border-ink bg-terracotta/25 p-2 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[9px] font-bold uppercase text-terracotta-ink">
                      STOPS AT RISK:
                    </span>
                    {twin.stops_at_risk.map((s) => (
                      <span
                        key={s}
                        className="rounded border border-ink bg-terracotta px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-ink bg-sage/35 px-2.5 py-1.5 font-mono text-[10px] font-bold">
                    ALL MANIFEST STOPS REACHABLE WITHIN EFFECTIVE RANGE
                  </div>
                )}
              </section>
            </div>

            {/* ROW 3: Causal Chain + Latest Dispatch Spec Window */}
            {latestAction && (
              <Window
                title={`CAUSAL_DISPATCH // ${latestAction.action_id}`}
                headerTone="ink"
                badge={
                  <Sticker tone="chartreuse" tilt={-2} className="text-[9px]">
                    {latestAction.status ?? 'PROPOSED'}
                  </Sticker>
                }
                bodyClassName="p-3.5 space-y-2"
              >
                <p className="font-retro text-[16px] font-medium text-ink">{latestAction.summary}</p>
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
                  {latestAction.causal_chain.map((step, i) => (
                    <div key={i} className="border border-ink bg-stone px-2.5 py-1.5 rounded-[8px]">
                      <div className="flex justify-between font-mono text-[9px] font-bold">
                        <span>{step.stage}</span>
                        <span className="tabular-nums">{step.latency_ms}ms</span>
                      </div>
                      <p className="font-mono text-[9px] text-muted truncate mt-0.5">{step.label}</p>
                    </div>
                  ))}
                </div>
              </Window>
            )}
          </>
        )}
      </div>
    </div>
  );
}
