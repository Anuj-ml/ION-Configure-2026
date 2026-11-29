import { motion, AnimatePresence } from 'framer-motion';
import type { ChargerTruth, WaveSlot, CityId } from '../types';
import { Barcode, CornerArrow, PhaseTrio, ReticleBadge, Sticker, Window } from './ui';

const SLOT_BG: Record<WaveSlot['status'], string> = {
  CHARGING: 'bg-chartreuse text-ink',
  SCHEDULED: 'bg-periwinkle text-ink',
  UNPLUG_NOW: 'bg-terracotta text-ink',
};

const STATUS_STICKER: Record<ChargerTruth['verified_status'], 'sage' | 'amber' | 'terracotta'> = {
  VERIFIED: 'sage',
  SUSPECT: 'amber',
  GHOST: 'terracotta',
  DERATED: 'amber',
};

function BayGantt({ hub }: { hub: ChargerTruth }) {
  const isGhost = hub.verified_status === 'GHOST';
  const bays = Array.from({ length: Math.max(1, hub.bays_total) }, (_, i) => i + 1);

  return (
    <div className="border-2 border-ink bg-paper/55 rounded-[10px] overflow-hidden">
      {/* Time ruler: 0..60m with 80%+ taper warning strip at right */}
      <div className="grid grid-cols-[54px_1fr] border-b border-ink font-mono text-[8px] font-bold bg-stone">
        <span className="px-1.5 py-1 border-r border-ink">BAY</span>
        <div className="relative flex justify-between px-1.5 py-1">
          <span>00m</span>
          <span>20m</span>
          <span>40m</span>
          <span className="text-terracotta-ink">TAPER &gt;80%</span>
        </div>
      </div>

      {/* Bay rows */}
      <div className="divide-y divide-ink/40">
        {bays.map((bayNum) => {
          const baySlots = hub.wave_slots.filter((s) => s.bay === bayNum);
          return (
            <div key={bayNum} className="grid grid-cols-[54px_1fr] min-h-[34px] items-stretch">
              <div className="px-1.5 flex items-center font-mono text-[9px] font-bold border-r border-ink bg-paper/50 tabular-nums">
                B-{String(bayNum).padStart(2, '0')}
              </div>
              <div
                className={`relative flex items-center px-1 py-1 ${
                  isGhost ? 'ion-hatch-ghost' : ''
                }`}
              >
                {/* Rightmost 20% = >80% slow taper hatch zone */}
                {!isGhost && (
                  <div
                    className="pointer-events-none absolute right-0 inset-y-0 w-[20%] border-l border-dashed border-ink/50 ion-hatch-taper"
                    title="Slow >80% taper zone — splash charge stops before here"
                  />
                )}
                {isGhost ? (
                  <span className="font-mono text-[9px] font-bold text-ink/75 uppercase tracking-wider">
                    BAY OFFLINE (0 A PROBE)
                  </span>
                ) : baySlots.length === 0 ? (
                  <span className="font-mono text-[8px] text-muted uppercase">OPEN RUNWAY</span>
                ) : (
                  <div className="relative z-10 h-6 w-full overflow-hidden">
                    <AnimatePresence mode="popLayout">
                      {baySlots.map((slot) => {
                        const leftPct = Math.min(68, Math.max(0, Math.round((slot.eta_min / 60) * 100)));
                        const rawW = Math.max(20, Math.round((slot.charge_duration_min / 60) * 100));
                        const widthPct = Math.min(100 - leftPct, rawW);
                        return (
                          <motion.div
                            key={`${slot.vehicle_id}-${slot.bay}`}
                            layout
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                            className={`absolute top-0.5 bottom-0.5 rounded-[6px] border border-ink px-1.5 flex items-center justify-between gap-1 font-mono text-[9px] font-bold shadow-[1px_1px_0_#181A18] truncate ${SLOT_BG[slot.status]}`}
                            title={`${slot.vehicle_id} · ETA ${slot.eta_min}m · ${slot.start_soc_pct}%→${slot.target_soc_pct}% (${slot.kwh_needed.toFixed(1)} kWh)`}
                          >
                            <span className="truncate">{slot.vehicle_id}</span>
                            <span className="shrink-0">
                              {slot.status === 'UNPLUG_NOW'
                                ? 'UNPLUG'
                                : `${slot.start_soc_pct}→${slot.target_soc_pct}%`}
                            </span>
                          </motion.div>
                        );
                      })}
                    </AnimatePresence>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const VERIFIED_ACCENTS = ['bg-sage', 'bg-periwinkle', 'bg-amber', 'bg-chartreuse'];

function HubPlate({ hub, idx }: { hub: ChargerTruth; idx: number }) {
  const isGhost = hub.verified_status === 'GHOST';
  const isDerated = hub.verified_status === 'DERATED' || hub.verified_status === 'SUSPECT';
  const occupancyPct = hub.bays_total > 0 ? (hub.bays_occupied / hub.bays_total) * 100 : 0;
  const headerAccent = isGhost
    ? 'bg-terracotta'
    : isDerated
      ? 'bg-amber'
      : VERIFIED_ACCENTS[idx % VERIFIED_ACCENTS.length];

  return (
    <section
      className={`ion-rugged text-ink overflow-hidden flex flex-col justify-between ${
        isGhost ? 'bg-terracotta/25' : 'bg-paper'
      }`}
    >
      {/* Colored Header Band */}
      <div className={`flex items-start justify-between gap-2 border-b-2 border-ink px-4 py-2.5 ${headerAccent}`}>
        <div className="min-w-0">
          <span className="font-mono text-[9px] font-bold uppercase tracking-widest">
            HUB // {hub.charger_id}
          </span>
          <h3 className={`font-wide text-[14px] leading-snug mt-0.5 truncate ${isGhost ? 'line-through' : ''}`}>
            {hub.name}
          </h3>
        </div>
        <Sticker tone={STATUS_STICKER[hub.verified_status]} tilt={isGhost ? -3 : 2}>
          {hub.verified_status}
        </Sticker>
      </div>

      <div className="p-3.5 flex flex-col gap-3 flex-1 justify-between">
        {/* Hairline spec readout */}
        <div className="grid grid-cols-3 divide-x divide-ink border border-ink bg-stone rounded-[6px] font-mono text-[10px]">
          <div className="p-2">
            <div className="text-[8px] text-ink/70 uppercase">RATED / EFF</div>
            <div className="font-bold tabular-nums">
              <span className={isGhost ? 'line-through opacity-60' : ''}>{hub.rated_kw}</span> / {hub.effective_kw.toFixed(0)} kW
            </div>
          </div>
          <div className="p-2">
            <div className="text-[8px] text-ink/70 uppercase">API STATUS</div>
            <div className={`font-bold ${isGhost ? 'line-through text-terracotta-ink' : ''}`}>
              {hub.api_status}
            </div>
          </div>
          <div className="p-2">
            <div className="text-[8px] text-ink/70 uppercase">OCCUPANCY</div>
            <div className="font-bold tabular-nums">
              {hub.bays_occupied}/{hub.bays_total} ({occupancyPct.toFixed(0)}%)
            </div>
          </div>
        </div>

        {/* 60-min Bay-by-Time Gantt */}
        <BayGantt hub={hub} />

        {/* Footer barcode + batch glyph */}
        <div className="flex items-center justify-between border-t border-ink pt-2">
          <Barcode code={hub.charger_id} height={16} />
          {isGhost ? (
            <span className="font-mono text-[9px] font-bold uppercase">
              PROBES: {hub.ghost_evidence_vehicles.join(', ') || 'DETECTED'} · 0 A
            </span>
          ) : (
            <PhaseTrio />
          )}
        </div>
      </div>
    </section>
  );
}

interface Props {
  city: CityId;
  chargers: Record<string, ChargerTruth>;
}

export function ChargeWavesView({ city, chargers }: Props) {
  const hubs = Object.values(chargers).filter((c) => c.city === city);
  const sorted = [...hubs].sort((a, b) => {
    if (a.verified_status === 'GHOST' && b.verified_status !== 'GHOST') return 1;
    if (a.verified_status !== 'GHOST' && b.verified_status === 'GHOST') return -1;
    return a.name.localeCompare(b.name);
  });

  const totalSlots = hubs.reduce((s, h) => s + h.wave_slots.length, 0);
  const plugNow = hubs.reduce(
    (s, h) => s + h.wave_slots.filter((w) => w.status === 'UNPLUG_NOW').length,
    0,
  );
  const ghostCount = hubs.filter((h) => h.verified_status === 'GHOST').length;

  return (
    <div className="flex h-full flex-col overflow-y-auto no-scrollbar gap-4 pr-1 pb-4">
      {/* Rugged Header Plate (Stone + Amber Split) */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 shrink-0">
        <div className="ion-rugged bg-stone text-ink p-4 lg:col-span-7 flex items-center justify-between gap-4">
          <div>
            <p className="font-retro text-[24px] font-medium text-ink">
              Charge waves<br />60m deconflict · {city === 'bengaluru' ? 'BLR' : 'MUM'}
            </p>
            <p className="font-mono text-[10px] text-muted mt-1.5">
              Wave = 60-min staggered arrivals · Splash charge = top-up skipping &gt;80% taper
            </p>
          </div>
          <div className="flex items-baseline gap-2 shrink-0">
            <span className="font-stencil text-[54px] text-ink tabular-nums">{totalSlots}</span>
            <span className="font-stencil text-[30px] text-terracotta uppercase">SLOTS</span>
          </div>
        </div>

        <div className="ion-rugged bg-amber text-ink p-4 lg:col-span-5 flex flex-col justify-between gap-2">
          <div className="flex items-start justify-between">
            <div>
              <span className="font-wide text-[14px]">TRUTH // DECONFLICT</span>
              <p className="font-mono text-[9px] font-bold uppercase text-ink/75 mt-0.5">
                Fleet behavior overrides the charger&apos;s own API.
              </p>
            </div>
            <CornerArrow size={26} />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-ink pt-2 font-mono text-[10px] font-bold">
            <div className="flex items-center gap-2">
              {plugNow > 0 && <Sticker tone="terracotta" tilt={-2}>{plugNow} UNPLUG NOW</Sticker>}
              {ghostCount > 0 && <Sticker tone="terracotta" tilt={2}>{ghostCount} GHOST</Sticker>}
              {plugNow === 0 && ghostCount === 0 && <Sticker tone="sage" tilt={0}>ALL VERIFIED</Sticker>}
            </div>
            <ReticleBadge size={22} />
          </div>
        </div>
      </div>

      {/* Hub Spec Plates Grid */}
      {sorted.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <p className="font-mono text-sm text-muted">:: awaiting charger truth telemetry…</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {sorted.map((hub, idx) => (
            <HubPlate key={hub.charger_id} hub={hub} idx={idx} />
          ))}
        </div>
      )}

      {/* Charger Truth Audit Table Window */}
      {sorted.length > 0 && (
        <Window
          title="CHARGER_TRUTH_AUDIT"
          headerTone="ink"
          badge={<span className="font-mono text-[10px] text-chartreuse">{sorted.length} HUBS</span>}
          bodyClassName="p-0 overflow-x-auto"
        >
          <table className="w-full text-left border-collapse font-mono text-[10px]">
            <thead>
              <tr className="border-b-2 border-ink bg-stone text-ink uppercase">
                <th className="px-3 py-2">HUB ID</th>
                <th className="px-3 py-2">NAME</th>
                <th className="px-3 py-2">API</th>
                <th className="px-3 py-2">FLEET TRUTH</th>
                <th className="px-3 py-2">EFFECTIVE KW</th>
                <th className="px-3 py-2">PROBE EVIDENCE</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/25">
              {sorted.map((h) => {
                const isGhost = h.verified_status === 'GHOST';
                return (
                  <tr key={h.charger_id} className={isGhost ? 'bg-terracotta/20' : 'bg-paper'}>
                    <td className="px-3 py-2 font-bold">{h.charger_id}</td>
                    <td className="px-3 py-2">{h.name}</td>
                    <td className={`px-3 py-2 ${isGhost ? 'line-through text-muted' : ''}`}>
                      {h.api_status}
                    </td>
                    <td className="px-3 py-2">
                      <Sticker tone={STATUS_STICKER[h.verified_status]} tilt={0} className="text-[9px]">
                        {h.verified_status}
                      </Sticker>
                    </td>
                    <td className="px-3 py-2 tabular-nums font-bold">
                      {h.effective_kw.toFixed(0)} / {h.rated_kw.toFixed(0)} kW
                    </td>
                    <td className="px-3 py-2">
                      {h.ghost_evidence_vehicles.length > 0
                        ? `${h.ghost_evidence_vehicles.join(', ')} (0 A dwell)`
                        : 'Healthy charging probes'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Window>
      )}
    </div>
  );
}
