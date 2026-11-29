import { useEffect, useMemo, useState } from 'react';
import type { VehicleTwin, DispatchAction, CityId } from '../types';
import { Barcode, CornerArrow, Gauge, PhaseTrio, ReticleBadge, Sticker, Window } from './ui';
import { JargonLegend } from './JargonLegend';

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
      <span className="font-mono text-[8px] font-bold uppercase text-ink/85">{label}</span>
      <div className="flex items-end gap-1 h-16">
        <div className="flex flex-col justify-between h-full py-0.5">
          {[0, 1, 2, 3, 4].map((t) => (
            <span key={t} className="block w-1.5 h-[1.5px] bg-ink/80" />
          ))}
        </div>
        <div className="relative w-2.5 h-full border border-ink bg-paper/45 rounded-[2px] overflow-hidden flex items-end">
          <div className="w-full bg-ink transition-all duration-150" style={{ height: `${pct}%` }} />
        </div>
      </div>
      <span className="font-mono text-[9px] font-bold text-ink tabular-nums">
        {value.toFixed(0)}{unit}
      </span>
    </div>
  );
}

/** Vertical ADSR-style rugged bar columns with full V3 labels (no B/A/T/D). */
function RuggedDrainColumns({ breakdown }: { breakdown: VehicleTwin['drain_breakdown_wh_km'] }) {
  const cols = [
    { key: 'base', label: 'Base Drive', val: breakdown.base_drive },
    { key: 'ac', label: 'A/C Thermal', val: breakdown.ac_thermal },
    { key: 'traffic', label: 'Traffic & Grade', val: breakdown.traffic_grade },
    { key: 'driver', label: 'Driver Style', val: breakdown.driver_aggression },
  ];
  const maxVal = Math.max(170, ...cols.map((c) => c.val));

  return (
    <div className="border-2 border-ink bg-amber/65 p-2.5 rounded-[10px] flex flex-col justify-between h-full">
      <div className="flex items-center justify-between font-mono text-[9px] font-bold uppercase text-ink mb-1.5">
        <span>DRAIN BREAKDOWN</span>
        <span>WH / KM</span>
      </div>
      <div className="grid grid-cols-4 gap-2 h-24">
        {cols.map((c) => {
          const hPct = Math.max(8, Math.min(100, (c.val / maxVal) * 100));
          return (
            <div
              key={c.key}
              title={`${c.label}: ${c.val.toFixed(1)} Wh/km`}
              className="flex flex-col justify-end border border-ink bg-paper/40 p-0.5"
            >
              <div
                className={`w-full border-t border-ink transition-all duration-150 ${
                  c.key === 'base' ? 'bg-ink/80' : 'bg-terracotta'
                }`}
                style={{ height: `${hPct}%` }}
              />
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 grid grid-cols-4 gap-1 text-center font-mono text-[7.5px] font-bold text-ink leading-tight">
        {cols.map((c) => (
          <div key={c.key} className="min-w-0">
            <div className="whitespace-normal break-words">{c.label}</div>
            <div className="text-[9px] tabular-nums mt-0.5">{c.val.toFixed(0)}</div>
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
    <div className="border border-ink bg-paper/55 px-2.5 py-2 rounded-[8px]">
      <div className="flex items-center justify-between font-mono text-[9px] text-ink">
        <span className="font-bold uppercase">{label}</span>
        <span className="tabular-nums font-bold">
          {latest.toFixed(1)}{unit}
        </span>
      </div>
      <svg width="90" height="24" viewBox="0 0 90 24" className="mt-1 w-full" aria-hidden="true">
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
      <svg width="92" height="92" viewBox="0 0 94 94" className="shrink-0" aria-label="Dashboard vs Effective range rings">
        <circle cx="47" cy="47" r={rOuter} fill="none" stroke="#181A18" strokeWidth="2" strokeDasharray="4 3" />
        <circle cx="47" cy="47" r={rInner} fill="#6E9E75" fillOpacity="0.6" stroke="#181A18" strokeWidth="2.5" />
        <circle cx="47" cy="47" r="4" fill="#181A18" />
      </svg>
      <div className="space-y-1 font-mono text-[10px] text-ink">
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border border-ink border-dashed inline-block" />
          <span>DASHBOARD: <strong className="tabular-nums">{naiveKm.toFixed(0)} km</strong></span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-full border border-ink bg-sage inline-block" />
          <span>REALITY: <strong className="tabular-nums">{effKm.toFixed(0)} km</strong></span>
        </div>
        <div className="text-[10px] text-terracotta-ink font-bold tabular-nums">
          −{lossPct}% REAL-WORLD LOSS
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

  const latestStatus = latestAction?.status ?? 'PROPOSED';
  const hasLiveIntervention =
    Boolean(latestAction && (latestStatus === 'PROPOSED' || latestStatus === 'APPROVED')) ||
    Boolean(twin?.is_charging);

  const vidHistory = historyByVid[selectedVehicleId] ?? {
    temp: twin ? [twin.pack_temp_c] : [],
    imp: twin ? [twin.impedance_proxy_mohm] : [],
    soc: twin ? [twin.soc_pct] : [],
  };

  const lossPct =
    twin && twin.naive_range_km > 0
      ? Math.max(0, Math.round(((twin.naive_range_km - twin.effective_range_km) / twin.naive_range_km) * 100))
      : 0;

  return (
    <div className="flex h-full overflow-hidden gap-3">
      {/* Left: Rugged Fleet Selector Plate (no lime on passive selection) */}
      <aside className="ion-rugged bg-plate-stone flex w-56 shrink-0 flex-col overflow-hidden">
        <div className="border-b-2 border-ink bg-amber px-3.5 py-2.5 flex items-center justify-between text-ink">
          <span className="font-wide text-[11px] font-bold tracking-wider uppercase">
            MUMBAI FLEET
          </span>
          <span className="rounded-[6px] border-2 border-ink bg-paper px-1.5 py-0.5 font-mono text-[9px] font-bold text-ink tabular-nums">
            {sorted.length} VANS
          </span>
        </div>
        <div className="flex-1 overflow-y-auto no-scrollbar divide-y divide-ink/20 bg-paper">
          {sorted.map((t) => {
            const isSelected = t.vehicle_id === selectedVehicleId;
            return (
              <button
                key={t.vehicle_id}
                type="button"
                onClick={() => onSelectVehicle(t.vehicle_id)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors duration-150 cursor-pointer ${
                  isSelected ? 'bg-ink text-paper' : 'text-ink hover:bg-stone'
                }`}
              >
                <div>
                  <p className="font-mono text-[11px] font-bold">{t.vehicle_id}</p>
                  <p className={`font-mono text-[9px] tabular-nums ${isSelected ? 'text-paper/80' : 'text-muted'}`}>
                    {t.soc_pct.toFixed(0)}% · {t.manifest_deficit_kwh >= 0 ? '+' : ''}
                    {t.manifest_deficit_kwh.toFixed(1)} kWh
                  </p>
                </div>
                <Sticker tone={STATUS_TONE[t.status]} tilt={0} className="text-[8px]">
                  {t.status === 'DEFICIT_RISK' ? 'RISK' : t.status === 'CHARGING' ? 'CHRG' : 'OK'}
                </Sticker>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Right: Rugged Color-Blocked Hardware Bento */}
      <div className="flex-1 overflow-y-auto no-scrollbar pr-1 space-y-3 pb-3">
        {!twin ? (
          <div className="flex h-full items-center justify-center">
            <p className="font-mono text-sm text-paper/75">:: select a vehicle unit</p>
          </div>
        ) : (
          <>
            {/* ROW 1: Terracotta Identity Plate (left) + Amber Spec Sheet Plate (right) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Plate 01: Terracotta Unit Plate */}
              <section className="ion-rugged bg-terracotta text-ink p-4 lg:col-span-4 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between border-b border-ink pb-2">
                  <div>
                    <span className="font-mono text-[9px] font-bold tracking-widest uppercase">
                      MUMBAI EV FLEET UNIT
                    </span>
                    <h1 className="font-wide text-[22px] leading-tight text-ink mt-0.5">
                      {twin.vehicle_id}
                    </h1>
                  </div>
                  <Sticker tone={STATUS_TONE[twin.status]} tilt={-2}>
                    {twin.status === 'DEFICIT_RISK' ? 'AT RISK' : twin.status}
                  </Sticker>
                </div>

                <div className="flex items-end justify-between gap-3">
                  <div>
                    <p className="font-retro text-[15px] text-ink/90">
                      Live battery<br />state of charge
                    </p>
                    <p className="font-stencil text-[64px] text-ink mt-1 tabular-nums">
                      {twin.soc_pct.toFixed(0)}
                      <span className="text-[28px]">%</span>
                    </p>
                  </div>
                  <div className="flex items-end gap-3 border border-ink bg-paper/35 px-2.5 py-2 rounded-[8px]">
                    <VerticalTickRuler label="TEMP" value={twin.pack_temp_c} max={60} unit="°" />
                    <VerticalTickRuler label="IMP" value={twin.impedance_proxy_mohm} max={220} unit="mΩ" />
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-ink pt-2">
                  <Barcode code={twin.vehicle_id} height={18} />
                  {twin.is_charging ? (
                    <Sticker tone="chartreuse" tilt={0}>
                      @ {twin.charger_id}
                    </Sticker>
                  ) : (
                    <span className="font-mono text-[10px] font-bold tabular-nums">
                      {twin.speed_kmh.toFixed(0)} KM/H
                    </span>
                  )}
                </div>
              </section>

              {/* Plate 02: Amber Spec Plate */}
              <section className="ion-rugged bg-amber text-ink p-4 lg:col-span-8 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-wide text-[20px] leading-none text-ink block">
                      ENERGY TELEMETRY
                    </span>
                    <p className="font-retro text-[15px] text-ink/85 mt-1">
                      Live consumption drain &amp; manifest energy closure
                    </p>
                  </div>
                  <CornerArrow size={34} />
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-12 items-stretch">
                  <div className="md:col-span-5">
                    <RuggedDrainColumns breakdown={twin.drain_breakdown_wh_km} />
                  </div>
                  <div className="md:col-span-7 border-2 border-ink bg-paper/35 rounded-[10px] flex flex-col justify-between overflow-hidden">
                    <div className="border-b border-ink px-2.5 py-1 flex justify-between font-mono text-[10px] font-bold">
                      <span>UNIT {twin.vehicle_id}</span>
                      <span>SOH {twin.soh_pct.toFixed(0)}% · USABLE {twin.usable_kwh.toFixed(1)} KWH</span>
                    </div>
                    <div className="grid grid-cols-2 divide-x divide-y divide-ink font-mono text-[10px]">
                      <div className="p-2.5 flex items-center justify-between">
                        <span className="text-ink/80 uppercase text-[9px]">LIVE DRAIN</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          {twin.live_wh_per_km.toFixed(0)} Wh/km
                        </span>
                      </div>
                      <div className="p-2.5 flex items-center justify-between">
                        <span className="text-ink/80 uppercase text-[9px]" title="Usable kWh minus route+return kWh needed">
                          ENERGY MARGIN
                        </span>
                        <span
                          className={`border border-ink px-1.5 py-0.5 font-bold tabular-nums ${
                            twin.manifest_deficit_kwh >= 0 ? 'bg-sage text-ink' : 'bg-terracotta text-ink'
                          }`}
                        >
                          {twin.manifest_deficit_kwh >= 0 ? '+' : ''}
                          {twin.manifest_deficit_kwh.toFixed(1)} kWh
                        </span>
                      </div>
                      <div className="p-2.5 flex items-center justify-between">
                        <span className="text-ink/80 uppercase text-[9px]">ROUTE LEFT</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          {twin.remaining_route_km.toFixed(1)} km
                          {twin.detour_km > 0 ? ` (+${twin.detour_km.toFixed(0)})` : ''}
                        </span>
                      </div>
                      <div className="p-2.5 flex items-center justify-between">
                        <span className="text-ink/80 uppercase text-[9px]">SHORTFALL / ETA</span>
                        <span className="border border-ink bg-paper px-1.5 py-0.5 font-bold tabular-nums">
                          {twin.shortfall_km && twin.shortfall_km > 0
                            ? `${twin.shortfall_km.toFixed(0)}km · ~${Math.round(twin.breach_eta_min ?? 0)}m`
                            : 'On track'}
                        </span>
                      </div>
                    </div>
                    <div className="px-3 py-2 border-t border-ink">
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
                  <span className="font-mono text-[10px] font-bold uppercase">
                    AVG SPEED {twin.avg_speed_kmh?.toFixed(0) ?? twin.speed_kmh.toFixed(0)} KM/H
                  </span>
                  <span className="font-mono text-[9px] font-bold uppercase text-ink/80">
                    CONDENSE STAGE-3 DIGITAL TWIN
                  </span>
                  <PhaseTrio />
                </div>
              </section>
            </div>

            {/* ROW 2: Sage Pack Health & Stops Plate (left) + Cool Stone Range Reality Plate (right) */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
              {/* Plate 03: Sage Telemetry & Manifest Stops */}
              <section className="ion-rugged bg-plate-sage text-ink p-4 lg:col-span-6 flex flex-col justify-between gap-3">
                <div className="flex items-center justify-between border-b border-ink pb-2">
                  <span className="font-wide text-[15px]">PACK HEALTH &amp; STOPS</span>
                  <span className="font-mono text-[10px] font-bold tabular-nums">
                    {twin.manifest_progress
                      ? `${twin.manifest_progress.stops_done}/${twin.manifest_progress.stops_total} STOPS`
                      : 'ACTIVE SHIFT'}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <MiniSparkline values={vidHistory.soc} label="SOC" unit="%" />
                  <MiniSparkline values={vidHistory.temp} label="PACK TEMP" unit="°C" />
                  <MiniSparkline values={vidHistory.imp} label="IMPEDANCE" unit="mΩ" />
                </div>

                {twin.stops_at_risk.length > 0 ? (
                  <div className="rounded-[8px] border-2 border-ink bg-terracotta p-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[9px] font-bold uppercase text-ink">
                      STOPS AT RISK:
                    </span>
                    {twin.stops_at_risk.map((s) => (
                      <span
                        key={s}
                        className="rounded border border-ink bg-paper px-1.5 py-0.5 font-mono text-[10px] font-bold text-ink"
                      >
                        {s}
                      </span>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-[8px] border border-ink bg-paper/45 px-3 py-2 font-mono text-[10px] font-bold">
                    All remaining delivery stops reachable within effective range.
                  </div>
                )}

                <div className="flex items-center justify-between border-t border-ink pt-2">
                  <Barcode code={`${twin.vehicle_id}-PACK`} height={16} />
                  <ReticleBadge size={24} />
                </div>
              </section>

              {/* Plate 04: Cool Stone / Silver "Retro ai technology" Hero Range Plate */}
              <section
                className={`ion-rugged text-ink p-4 lg:col-span-6 flex flex-col justify-between gap-3 ${
                  hasLiveIntervention ? 'bg-chartreuse' : 'bg-plate-stone'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-retro text-[26px] text-ink">
                      Dashboard says {twin.naive_range_km.toFixed(0)} km.<br />
                      Reality: {twin.effective_range_km.toFixed(0)} km.
                    </p>
                    <p className="font-mono text-[10px] font-semibold text-ink/80 mt-1.5 tabular-nums">
                      −{lossPct}% range loss · A/C {twin.drain_breakdown_wh_km.ac_thermal.toFixed(0)} ·
                      Traffic {twin.drain_breakdown_wh_km.traffic_grade.toFixed(0)} ·
                      Driver {twin.drain_breakdown_wh_km.driver_aggression.toFixed(0)} Wh/km
                    </p>
                  </div>
                  {hasLiveIntervention ? (
                    <Sticker tone="ink" tilt={0}>LIVE INTERVENTION</Sticker>
                  ) : (
                    <CornerArrow size={24} />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-ink/25 pt-2">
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
              </section>
            </div>

            {/* ROW 3: Active Intervention (Lime reserved for live interventions only) */}
            {latestAction && (
              <Window
                title={`ACTIVE_INTERVENTION // ${latestAction.action_id}`}
                headerTone={latestStatus === 'PROPOSED' || latestStatus === 'APPROVED' ? 'chartreuse' : 'ink'}
                badge={
                  <Sticker tone="ink" tilt={0} className="text-[9px]">
                    {latestAction.status ?? 'PROPOSED'}
                  </Sticker>
                }
                bodyClassName="p-3.5 space-y-2"
              >
                <p className="font-retro text-[17px] text-ink">{latestAction.summary}</p>
                {latestAction.if_ignored && (
                  <p className="rounded-[8px] border border-ink bg-terracotta/25 px-2.5 py-1.5 font-mono text-[10px] font-semibold text-terracotta-ink">
                    IF IGNORED: {latestAction.if_ignored.text}
                  </p>
                )}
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

            <JargonLegend />
          </>
        )}
      </div>
    </div>
  );
}
