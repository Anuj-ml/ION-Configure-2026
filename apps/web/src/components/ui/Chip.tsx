import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ChipTone = 'paper' | 'stone' | 'chartreuse' | 'terracotta' | 'periwinkle' | 'sage' | 'amber' | 'ink';

const TONE_CLS: Record<ChipTone, string> = {
  paper: 'bg-paper text-ink',
  stone: 'bg-stone text-ink',
  chartreuse: 'bg-chartreuse text-ink',
  terracotta: 'bg-terracotta text-ink',
  periwinkle: 'bg-periwinkle text-ink',
  sage: 'bg-sage text-ink',
  amber: 'bg-amber text-ink',
  ink: 'bg-ink text-paper',
};

interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  tone?: ChipTone;
  active?: boolean;
  interactive?: boolean;
  children: ReactNode;
}

/** Tactile rounded-[10px] chip with 2px ink outline. */
export function Chip({
  tone = 'stone',
  active = true,
  interactive = false,
  className = '',
  children,
  ...rest
}: ChipProps) {
  const cls = `inline-flex items-center gap-1 rounded-[10px] border-2 border-ink px-2.5 py-1 font-mono text-[10px] font-semibold uppercase tracking-wider transition-all duration-150 ${
    active ? TONE_CLS[tone] : 'bg-stone/70 text-muted opacity-65'
  } ${interactive ? 'cursor-pointer hover:-translate-y-0.5 shadow-[2px_2px_0_#181A18]' : ''} ${className}`;

  if (!interactive) {
    return <span className={cls}>{children}</span>;
  }

  return (
    <button type="button" aria-pressed={active} className={cls} {...rest}>
      {children}
    </button>
  );
}
