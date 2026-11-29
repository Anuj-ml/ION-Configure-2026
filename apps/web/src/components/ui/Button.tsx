import type { ButtonHTMLAttributes, ReactNode } from 'react';

type Variant = 'primary' | 'ink' | 'paper' | 'stone' | 'terracotta' | 'periwinkle';

const VARIANT_CLS: Record<Variant, string> = {
  primary: 'bg-chartreuse text-ink hover:bg-[#e5f88c]',
  ink: 'bg-ink text-paper hover:bg-black',
  paper: 'bg-paper text-ink hover:bg-stone',
  stone: 'bg-stone text-ink hover:bg-paper',
  terracotta: 'bg-terracotta text-ink hover:bg-[#eb7c61]',
  periwinkle: 'bg-periwinkle text-ink hover:bg-[#9e96f5]',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: 'sm' | 'md';
  shadowOn?: 'paper' | 'night';
  children: ReactNode;
}

/** Tactile brutalist button with 2px ink outline and snappy offset shadow press. */
export function Button({
  variant = 'paper',
  size = 'md',
  shadowOn = 'paper',
  className = '',
  children,
  ...rest
}: ButtonProps) {
  const sizeCls = size === 'sm' ? 'px-2.5 py-1 text-[11px] min-h-[28px]' : 'px-3.5 py-2 text-xs min-h-[36px]';
  const shadowCls =
    shadowOn === 'night'
      ? 'shadow-[3px_3px_0_#2B2E2A] active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_#2B2E2A]'
      : 'shadow-[3px_3px_0_#181A18] active:translate-x-[2px] active:translate-y-[2px] active:shadow-[1px_1px_0_#181A18]';

  return (
    <button
      className={`inline-flex items-center justify-center gap-1.5 rounded-[10px] border-2 border-ink font-mono font-semibold tracking-wider uppercase transition-transform duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeCls} ${VARIANT_CLS[variant]} ${shadowCls} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
