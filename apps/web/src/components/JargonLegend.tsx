import { useState } from 'react';

const TERMS = [
  { term: 'Margin', def: 'Usable battery kWh minus energy needed to finish stops and return to hub.' },
  { term: 'Splash charge', def: 'Short mid-shift top-up stopping ≤80% SOC to avoid the slow 80–100% taper cliff.' },
  { term: 'Wave', def: '60-minute staggered charger arrival schedule preventing bay queues.' },
  { term: 'Ghost', def: 'Charger API reports AVAILABLE, but fleet telemetry catches vans dwelling at 0 A.' },
  { term: 'Derated', def: 'Charger delivers under 65% of rated kW during active charging.' },
  { term: 'Consensus', def: '3+ distinct vans confirming shock or ABS/braking in the same H3 hex within 60s.' },
];

export function JargonLegend({ compact = false }: { compact?: boolean }) {
  const [open, setOpen] = useState(false);

  if (compact) {
    return (
      <div className="relative inline-block">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="inline-flex items-center gap-1 rounded-[8px] border-2 border-ink bg-paper px-2 py-1 font-mono text-[10px] font-bold text-ink hover:bg-stone cursor-pointer"
          title="Glossary of dispatch & telemetry terms"
        >
          <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-ink text-[9px] font-bold">?</span>
          <span>GLOSSARY</span>
        </button>
        {open && (
          <div className="absolute right-0 top-9 z-40 w-[340px] rounded-[12px] border-2 border-ink bg-paper p-3 shadow-[4px_4px_0_#181A18] space-y-1.5">
            <div className="flex items-center justify-between border-b border-ink/20 pb-1">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider">:: OPERATOR GLOSSARY</span>
              <button type="button" onClick={() => setOpen(false)} className="font-mono text-[10px] font-bold cursor-pointer">×</button>
            </div>
            {TERMS.map((t) => (
              <div key={t.term} className="text-[11px] leading-snug">
                <strong className="font-mono text-[10px] uppercase">{t.term}:</strong>{' '}
                <span className="text-muted">{t.def}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-[10px] border-2 border-ink bg-paper px-3 py-1.5 text-[10px]">
      <span className="font-mono font-bold uppercase text-muted">GLOSSARY:</span>
      {TERMS.map((t) => (
        <span
          key={t.term}
          title={t.def}
          className="cursor-help rounded-[6px] border border-ink/40 bg-stone px-2 py-0.5 font-mono font-semibold text-ink"
        >
          {t.term}
        </span>
      ))}
    </div>
  );
}
