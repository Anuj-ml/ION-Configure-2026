import { motion, AnimatePresence } from 'framer-motion';
import type { ChargerTruth, WaveSlot, CityId } from '../types';
import { Window, Sticker, Barcode } from './ui';

const SLOT_BG: Record<WaveSlot['status'], string> = {
  CHARGING: 'bg-chartreuse text-ink',
  SCHEDULED: 'bg-periwinkle text-ink',
  UNPLUG_NOW: 'bg-terracotta text-ink',
};

const HUB_TONE: Record<ChargerTruth['verified_status'], 'ink' | 'stone' | 'terracotta' | 'chartreuse'> = {
  VERIFIED: 'ink',
  SUSPECT: 'stone',
  GHOST: 'terracotta',
  DERATED: 'stone',
};

const STATUS_STICKER: Record<ChargerTruth['verified_status'], string> = {
  VERIFIED: 'sage',
  SUSPECT: 'amber',
  GHOST: 'terracotta',
  DERATED: 'amber',
};

function SlotBlock({ slot }: { slot: WaveSlot }) {
  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      className={`rounded-[10px] border-2 border-ink px-2.5 py-2 font-mono ${SLOT_BG[slot.status]}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold">{slot.vehicle_id}</span>
        <span className="text-[9px] font-bold tracking-wider uppercase">
          {slot.status.replace('_', ' ')}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-3 text-[10px] opacity-80">
        <span>Bay {slot.bay}</span>
        <span>ETA {slot.eta_min}m</span>
        <span>{slot.start_soc_pct}%→{slot.target_soc_pct}%</span>
        <span>{slot.kwh_needed.toFixed(1)} kWh</span>
      </div>
      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-black/20">
        <motion.div
          className="h-full rounded-full bg-current opacity-60"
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

  const badge = (
    <Sticker
      tone={STATUS_STICKER[hub.verified_status] as Parameters<typeof Sticker>[0]['tone']}
      tilt={isGhost ? -3 : 2}
      className="text-[9px]"
    >
      {hub.verified_status}
    </Sticker>
  );

  return (
    <div className={`flex flex-col gap-3 min-w-[220px] max-w-[260px] flex-shrink-0 ${isGhost ? 'opacity-50' : ''}`}>
      <Window
        title={hub.name}
        badge={badge}
        headerTone={HUB_TONE[hub.verified_status]}
        collapsible={false}
        bodyClassName="p-3 flex flex-col gap-2"
      >
        {/* ID barcode + stats */}
        <div className="flex items-center justify-between gap-2">
          <Barcode code={hub.charger_id} height={18} />
          <div className="text-right font-mono text-[10px] text-ink">
            <div className={isGhost ? 'line-through opacity-50' : ''}>{hub.effective_kw.toFixed(0)} kW</div>
            <div className="text-muted">{hub.bays_occupied}/{hub.bays_total} bays</div>
          </div>
        </div>

        {/* Ghost explainer */}
        {isGhost && (
          <p className="font-mono text-[10px] text-terracotta font-semibold">
            API: AVAILABLE <span className="line-through opacity-60">→ probe: 0 A</span>
          </p>
        )}

        {/* Occupancy gauge */}
        <div>
          <div className="mb-1 flex justify-between font-mono text-[9px] text-muted">
            <span>OCCUPANCY</span>
            <span className="tabular-nums">{occupancyPct.toFixed(0)}%</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded border border-ink/20 bg-stone">
            <motion.div
              className={`h-full ${occupancyPct >= 80 ? 'bg-terracotta' : 'bg-sage'}`}
              animate={{ width: `${occupancyPct}%` }}
              transition={{ duration: 0.4 }}
            />
          </div>
        </div>

        {/* Wave slots */}
        <div className="flex flex-col gap-2">
          <AnimatePresence mode="popLayout">
            {hub.wave_slots.length === 0 ? (
              <motion.p
                key="empty"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="border border-dashed border-ink/20 rounded-lg px-3 py-4 text-center font-mono text-[11px] text-muted"
              >
                no slots
              </motion.p>
            ) : (
              hub.wave_slots.map((slot) => (
                <SlotBlock key={`${slot.vehicle_id}-${slot.bay}`} slot={slot} />
              ))
            )}
          </AnimatePresence>
        </div>
      </Window>
    </div>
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
    0
  );
  const ghostCount = hubs.filter((h) => h.verified_status === 'GHOST').length;

  return (
    <div className="flex h-full flex-col overflow-hidden bg-night">
      {/* Sub-header */}
      <div className="flex flex-wrap items-center gap-4 border-b-2 border-ink/30 bg-night px-6 py-3">
        <div>
          <p className="font-mono text-[11px] tracking-[0.14em] text-paper uppercase font-semibold">
            :: CHARGE_WAVES · {city === 'bengaluru' ? 'BLR' : 'MUM'}
          </p>
          <p className="text-[11px] text-paper/50 font-mono mt-0.5">
            Wave = 60-min staggered arrivals · Splash charge = top-up skipping &gt;80% taper
          </p>
        </div>
        <div className="flex gap-3 items-center">
          <span className="font-mono text-[11px] text-paper/70 tabular-nums">{totalSlots} slots</span>
          {plugNow > 0 && (
            <Sticker tone="terracotta" tilt={-2} className="text-[10px]">
              {plugNow} UNPLUG NOW
            </Sticker>
          )}
          {ghostCount > 0 && (
            <Sticker tone="terracotta" tilt={2} className="text-[10px]">
              {ghostCount} GHOST
            </Sticker>
          )}
        </div>
        <div className="ml-auto flex gap-3 font-mono text-[11px] text-paper/60">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-chartreuse border border-ink" /> Charging
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-periwinkle border border-ink" /> Scheduled
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-terracotta border border-ink" /> Unplug Now
          </span>
        </div>
      </div>

      {/* Charger truth explainer */}
      <div className="border-b border-ink/20 bg-night/80 px-6 py-2">
        <p className="font-mono text-[10px] text-paper/40 uppercase tracking-widest">
          Fleet behavior overrides the charger's own API · WASTED TRIPS AVOIDED when ghost detected
        </p>
      </div>

      {/* Hub columns */}
      <div className="flex flex-1 gap-4 overflow-x-auto overflow-y-auto p-6">
        {sorted.length === 0 ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="font-mono text-sm text-paper/40">awaiting charger data…</p>
          </div>
        ) : (
          sorted.map((hub) => <HubColumn key={hub.charger_id} hub={hub} />)
        )}
      </div>
    </div>
  );
}
