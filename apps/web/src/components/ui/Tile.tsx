import type { HTMLAttributes, ReactNode } from 'react';

type Tone = 'paper' | 'stone' | 'chartreuse' | 'terracotta' | 'periwinkle' | 'sage' | 'amber' | 'ink';

const TONE_BG: Record<Tone, string> = {
  paper: 'bg-paper text-ink ion-grain',
  stone: 'bg-stone text-ink ion-grain',
  chartreuse: 'bg-chartreuse text-ink',
  terracotta: 'bg-terracotta text-ink',
  periwinkle: 'bg-periwinkle text-ink',
  sage: 'bg-sage text-ink',
  amber: 'bg-amber text-ink',
  ink: 'bg-ink text-paper',
};

interface TileProps extends HTMLAttributes<HTMLDivElement> {
  tone?: Tone;
  shadowOn?: 'night' | 'paper' | 'none';
  children: ReactNode;
}

/** Brutalist paper-label tile with 2px ink outline and hard offset shadow. */
export function Tile({
  tone = 'paper',
  shadowOn = 'night',
  className = '',
  children,
  ...rest
}: TileProps) {
  const shadowCls =
    shadowOn === 'night'
      ? 'shadow-[4px_4px_0_#2B2E2A]'
      : shadowOn === 'paper'
        ? 'shadow-[4px_4px_0_#181A18]'
        : '';

  return (
    <div
      className={`rounded-[16px] border-2 border-ink ${TONE_BG[tone]} ${shadowCls} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
