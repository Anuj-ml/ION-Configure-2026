/** Rugged hardware-plate SVG micro-glyphs inspired by spec-label industrial modules. */

export function CornerArrow({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 36 36" fill="none" aria-hidden="true">
      <path d="M7 7H29V29H22V18.8L10.4 30.4L5.6 25.6L17.2 14H7V7Z" fill="#181A18" />
    </svg>
  );
}

export function PhaseTrio() {
  return (
    <svg width="42" height="12" viewBox="0 0 42 12" fill="none" aria-hidden="true">
      <circle cx="6" cy="6" r="4.8" stroke="#181A18" strokeWidth="1.4" />
      <circle cx="20" cy="6" r="4.8" stroke="#181A18" strokeWidth="1.4" />
      <path d="M20 1.2A4.8 4.8 0 0 1 20 10.8Z" fill="#181A18" />
      <circle cx="34" cy="6" r="4.8" stroke="#181A18" strokeWidth="1.4" />
      <path d="M34 1.2A4.8 4.8 0 0 0 34 10.8Z" fill="#181A18" />
    </svg>
  );
}

export function ReticleBadge({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <circle cx="14" cy="14" r="11.5" stroke="#181A18" strokeWidth="1.6" />
      <path
        d="M14 2.5V25.5M2.5 14H25.5M5.9 5.9L22.1 22.1M22.1 5.9L5.9 22.1"
        stroke="#181A18"
        strokeWidth="1.4"
      />
      <circle cx="14" cy="14" r="4.2" fill="#181A18" />
    </svg>
  );
}
