interface GaugeProps {
  label: string;
  value: number;
  max?: number;
  unit?: string;
  tone?: 'sage' | 'amber' | 'terracotta' | 'chartreuse' | 'periwinkle';
  ticks?: number;
}

const FILL_CLS: Record<NonNullable<GaugeProps['tone']>, string> = {
  sage: 'bg-sage',
  amber: 'bg-amber',
  terracotta: 'bg-terracotta',
  chartreuse: 'bg-chartreuse',
  periwinkle: 'bg-periwinkle',
};

/** Industrial spec-label horizontal tick gauge with boxed tabular readout. */
export function Gauge({ label, value, max = 100, unit = '%', tone = 'sage', ticks = 10 }: GaugeProps) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));

  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <span className="font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
          :: {label}
        </span>
        <span className="rounded-[6px] border-2 border-ink bg-paper px-1.5 py-0.5 font-mono text-[11px] font-bold text-ink tabular-nums">
          {value.toFixed(unit === '%' ? 0 : 1)}
          {unit}
        </span>
      </div>
      <div className="relative h-4 w-full overflow-hidden rounded-[6px] border-2 border-ink bg-stone">
        <div
          className={`h-full transition-all duration-150 ${FILL_CLS[tone]}`}
          style={{ width: `${pct}%` }}
        />
        <div className="pointer-events-none absolute inset-0 flex justify-between px-1">
          {Array.from({ length: ticks - 1 }).map((_, idx) => (
            <span key={idx} className="h-full w-px bg-ink/25" />
          ))}
        </div>
      </div>
    </div>
  );
}
