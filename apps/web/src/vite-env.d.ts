/// <reference types="vite/client" />

declare module 'lucide-react' {
  import type { ComponentType, SVGProps } from 'react';
  export interface LucideProps extends SVGProps<SVGSVGElement> {
    size?: string | number;
    strokeWidth?: string | number;
  }
  export type LucideIcon = ComponentType<LucideProps>;
  const Icon: LucideIcon;
  export const Activity: LucideIcon;
  export const AlertTriangle: LucideIcon;
  export const ArrowUpRight: LucideIcon;
  export const Map: LucideIcon;
  export const Minus: LucideIcon;
  export const Pause: LucideIcon;
  export const Play: LucideIcon;
  export const Plus: LucideIcon;
  export const Search: LucideIcon;
  export const ShieldAlert: LucideIcon;
  export const Truck: LucideIcon;
  export const Waypoints: LucideIcon;
  export const X: LucideIcon;
  export const Zap: LucideIcon;
  export default Icon;
}
