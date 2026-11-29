import { motion } from 'framer-motion';
import type { ReactNode } from 'react';

type StickerTone = 'chartreuse' | 'terracotta' | 'periwinkle' | 'sage' | 'amber' | 'ink' | 'stone';

const TONE_CLS: Record<StickerTone, string> = {
  chartreuse: 'bg-chartreuse text-ink',
  terracotta: 'bg-terracotta text-ink',
  periwinkle: 'bg-periwinkle text-ink',
  sage: 'bg-sage text-ink',
  amber: 'bg-amber text-ink',
  ink: 'bg-ink text-paper',
  stone: 'bg-stone text-ink',
};

interface StickerProps {
  tone?: StickerTone;
  tilt?: number;
  className?: string;
  children: ReactNode;
}

/** Event-only sticker badge: flat semantic fill, ink outline, ±2-4° tilt, snappy overshoot. */
export function Sticker({ tone = 'chartreuse', tilt = -3, className = '', children }: StickerProps) {
  return (
    <motion.span
      initial={{ opacity: 0, scale: 1.22, rotate: tilt - 3 }}
      animate={{ opacity: 1, scale: 1, rotate: tilt }}
      transition={{ duration: 0.16, ease: [0.2, 1.3, 0.4, 1] }}
      className={`inline-flex items-center gap-1 rounded-[8px] border-2 border-ink px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider shadow-[2px_2px_0_#181A18] ${TONE_CLS[tone]} ${className}`}
    >
      {children}
    </motion.span>
  );
}
