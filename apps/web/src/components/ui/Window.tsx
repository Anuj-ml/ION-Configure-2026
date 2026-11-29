import { useState, type ReactNode } from 'react';

interface WindowProps {
  title: string;
  badge?: ReactNode;
  collapsible?: boolean;
  defaultCollapsed?: boolean;
  onClose?: () => void;
  headerTone?: 'ink' | 'stone' | 'chartreuse' | 'terracotta';
  /** Title bar face: 'mono' (default) or the display face used by section headings. */
  titleFont?: 'mono' | 'wide';
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

const TITLE_FONT: Record<NonNullable<WindowProps['titleFont']>, string> = {
  mono: 'font-mono text-[11px] tracking-[0.12em]',
  wide: 'font-wide text-[8px] tracking-[0.02em]',
};

const HEADER_TONE: Record<NonNullable<WindowProps['headerTone']>, string> = {
  ink: 'bg-ink text-paper',
  stone: 'bg-stone text-ink',
  chartreuse: 'bg-chartreuse text-ink',
  terracotta: 'bg-terracotta text-ink',
};

/** Retro brutalist system window with mono title bar and 3 square controls. */
export function Window({
  title,
  badge,
  collapsible = true,
  defaultCollapsed = false,
  onClose,
  headerTone = 'ink',
  titleFont = 'mono',
  className = '',
  bodyClassName = 'p-3.5',
  children,
}: WindowProps) {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);

  return (
    <section
      aria-label={title}
      className={`rounded-[16px] border-2 border-ink bg-paper text-ink ion-grain shadow-[4px_4px_0_#2B2E2A] overflow-hidden ${className}`}
    >
      <div
        className={`flex items-center justify-between gap-2 border-b-2 border-ink px-3 py-2 ${HEADER_TONE[headerTone]}`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`${TITLE_FONT[titleFont]} font-semibold uppercase truncate`}
          >
            :: {title}
          </span>
          {badge}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {collapsible && (
            <button
              type="button"
              aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed((c) => !c)}
              className="flex h-4 w-4 items-center justify-center rounded-[3px] border border-current font-mono text-[10px] leading-none hover:bg-chartreuse hover:text-ink transition-colors duration-150 cursor-pointer"
            >
              {collapsed ? '+' : '−'}
            </button>
          )}
          <span
            aria-hidden="true"
            className="flex h-4 w-4 items-center justify-center rounded-[3px] border border-current text-[8px] leading-none opacity-80"
          >
            □
          </span>
          {onClose ? (
            <button
              type="button"
              aria-label={`Close ${title}`}
              onClick={onClose}
              className="flex h-4 w-4 items-center justify-center rounded-[3px] border border-current font-mono text-[10px] leading-none hover:bg-terracotta hover:text-ink transition-colors duration-150 cursor-pointer"
            >
              ×
            </button>
          ) : (
            <span
              aria-hidden="true"
              className="flex h-4 w-4 items-center justify-center rounded-[3px] border border-current text-[9px] leading-none opacity-80"
            >
              ×
            </span>
          )}
        </div>
      </div>
      {!collapsed && <div className={bodyClassName}>{children}</div>}
    </section>
  );
}
