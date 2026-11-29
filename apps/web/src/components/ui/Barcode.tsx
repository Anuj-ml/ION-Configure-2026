interface BarcodeProps {
  code: string;
  label?: string;
  height?: number;
}

/** Deterministic SVG barcode from ID string (van ID, action ID, hub ID). */
export function Barcode({ code, label, height = 26 }: BarcodeProps) {
  const bars: { x: number; w: number }[] = [];
  let x = 2;
  for (let i = 0; i < code.length; i++) {
    const ch = code.charCodeAt(i);
    const widths = [1 + (ch % 3), 1 + ((ch >> 2) % 2), 1 + ((ch >> 4) % 3)];
    for (let j = 0; j < widths.length; j++) {
      if (j % 2 === 0) {
        bars.push({ x, w: widths[j] });
      }
      x += widths[j] + 1;
    }
  }
  const totalW = Math.max(84, x + 2);

  return (
    <div className="inline-flex flex-col items-start">
      <svg
        width={totalW}
        height={height}
        viewBox={`0 0 ${totalW} ${height}`}
        className="block"
        aria-hidden="true"
      >
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#181A18" />
        ))}
      </svg>
      <span className="mt-0.5 font-mono text-[9px] font-semibold tracking-[0.18em] text-ink uppercase">
        {label ?? code}
      </span>
    </div>
  );
}
