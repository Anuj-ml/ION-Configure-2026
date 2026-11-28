import { motion, AnimatePresence } from 'framer-motion';
import type { ChargerTruth, WaveSlot, CityId } from '../types';

const STATUS_COLOR: Record<WaveSlot['status'], string> = {
  SCHEDULED: 'bg-periwinkle/25 text-ink border border-periwinkle/40',
  CHARGING: 'bg-chartreuse text-ink border border-ink/20',
  UNPLUG_NOW: 'bg-terracotta text-ink border border-ink/20',
};

const VERIFIED_BADGE: Record<ChargerTruth['verified_status'], string> = {
  VERIFIED: 'bg-sage/25 text-sage-ink border border-sage/50',
  SUSPECT: 'bg-amber/30 text-ink border border-amber',
  GHOST: 'bg-terracotta text-ink border border-ink/20',
  DERATED: 'bg-amber/40 text-ink border border-ink/20',
};

function SlotBlock({ slot }: { slot: WaveSlot }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.25 }}
      className={`rounded-lg px-3 py-2 text-xs font-mono ${STATUS_COLOR[slot.status]}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{slot.vehicle_id}</span>
        <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wide ${
          slot.status === 'UNPLUG_NOW' ? 'bg-white/20' : 'bg-black/10'
        }`}>{slot.status.replace('_', ' ')}</span>
      </div>
      <div className="mt-1 flex items-center gap-3 text-[10px] opacity-80">
        <span>Bay {slot.bay}</span>
        <span>ETA {slot.eta_min}m</span>
        <span>{slot.start_soc_pct}%→{slot.target_soc_pct}%</span>
        <span>{slot.kwh_needed.toFixed(1)} kWh</span>
      </div>
      {/* ETA bar */}
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/10">
        <motion.div
          className="h-full rounded-full bg-current opacity-50"
          initial={{ width: '0%' }}
          animate={{ width: `${Math.min(100, (slot.charge_duration_min / 60) * 100)}%` }}
          transition={{ duration: 0.5 }}
        />
      </div>
    </motion.div>
  );
}

function HubColumn({ hub }: { hub: ChargerTruth }) {
  const isGhost = hub.verified_status === 'GHOST';
  const occupancyPct = hub.bays_total > 0 ? (hub.bays_occupied / hub.bays_total) * 100 : 0;

  return (
    <div className={`flex flex-col gap-2 min-w-[220px] max-w-[260px] flex-shrink-0 ${isGhost ? 'opacity-40' : ''}`}>
      {/* Hub header */}
      <div className={`ion-paper p-3 ${isGhost ? 'line-through' : ''}`}>
        <div className="flex items-start justify-between gap-1">
          <p className="font-mono text-[11px] font-semibold leading-tight text-ink">{hub.name}</p>
          <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] font-bold tracking-wide ${VERIFIED_BADGE[hub.verified_status]}`}>
            {hub.verified_status}
          </span>
        </div>
        <div className="mt-2 flex items-center gap-2 text-[10px] text-muted">
          <span>{hub.effective_kw.toFixed(0)} kW</span>
          <span>·</span>
          <span>{hub.bays_occupied}/{hub.bays_total} bays</span>
        </div>
        {/* Occupancy bar */}
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-stone">
          <motion.div
            className={`h-full rounded-full ${occupancyPct >= 80 ? 'bg-terracotta' : 'bg-sage'}`}
            animate={{ width: `${occupancyPct}%` }}
            transition={{ duration: 0.4 }}
          />
        </div>
      </div>

      {/* Wave slots */}
      <div className="flex flex-col gap-2">
        <AnimatePresence mode="popLayout">
          {hub.wave_slots.length === 0 ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="rounded-lg border border-dashed border-muted/30 px-3 py-4 text-center text-[11px] text-muted"
            >
              no slots
            </motion.div>
          ) : (
            hub.wave_slots.map((slot) => (
              <SlotBlock key={`${slot.vehicle_id}-${slot.bay}`} slot={slot} />
            ))
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}

interface Props {
  city: CityId;
  chargers: Record<string, ChargerTruth>;
}

export function ChargeWavesView({ city, chargers }: Props) {
  const hubs = Object.values(chargers).filter((c) => c.city === city);

  // Sort: GHOST last, then by name
  const sorted = [...hubs].sort((a, b) => {
    if (a.verified_status === 'GHOST' && b.verified_status !== 'GHOST') return 1;
    if (a.verified_status !== 'GHOST' && b.verified_status === 'GHOST') return -1;
    return a.name.localeCompare(b.name);
  });

  const totalSlots = hubs.reduce((s, h) => s + h.wave_slots.length, 0);
  const plugNow = hubs.reduce(
    (s, h) => s + h.wave_slots.filter((w) => w.status === 'UNPLUG_NOW').length,
    0
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center gap-4 border-b border-ink/10 bg-paper/95 px-6 py-3">
        <div>
          <p className="font-mono text-[11px] tracking-[0.12em] text-ink uppercase font-medium">
            :: Charge Waves · {city === 'bengaluru' ? 'BLR' : 'MUM'}
          </p>
          <p className="text-[11px] text-muted">
            Wave = 60-min staggered charger arrival schedule · Splash charge = quick top-up skipping slow &gt;80% taper
          </p>
        </div>
        <div className="flex gap-3 text-[11px]">
          <span className="text-ink font-mono">{totalSlots} slots</span>
          {plugNow > 0 && (
            <span className="rounded bg-terracotta px-2 py-0.5 font-mono font-semibold text-ink">
              {plugNow} UNPLUG NOW
            </span>
          )}
        </div>
        <div className="ml-auto flex gap-3 text-[11px] text-ink">
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-chartreuse border border-ink/30" /> Charging</span>
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-periwinkle border border-ink/30" /> Scheduled</span>
          <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-sm bg-terracotta border border-ink/30" /> Unplug Now</span>
        </div>
      </div>

      {/* Hub columns */}
      <div className="flex flex-1 gap-4 overflow-x-auto overflow-y-auto p-6">
        {sorted.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="font-mono text-sm text-muted">awaiting charger data…</p>
          </div>
        ) : (
          sorted.map((hub) => <HubColumn key={hub.charger_id} hub={hub} />)
        )}
      </div>
    </div>
  );
}
