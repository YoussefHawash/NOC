import {
  Activity,
  Bell,
  Building2,
  Database,
  FileChartColumn,
  Globe,
  KeyRound,
  LayoutDashboard,
  Network,
  Plug,
  PhoneCall,
  Router,
  Settings,
  ShieldCheck,
  TriangleAlert,
  Users,
  Webhook,
  Wrench,
} from 'lucide-react';
import type { ComponentType, SVGProps } from 'react';
import type { IconName } from '@noc/shared';

/** Microsoft's brand mark, drawn inline so it works without external assets. */
function MicrosoftLogo({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 23 23" className={className} {...props}>
      <path fill="#f25022" d="M1 1h10v10H1z" />
      <path fill="#7fba00" d="M12 1h10v10H12z" />
      <path fill="#00a4ef" d="M1 12h10v10H1z" />
      <path fill="#ffb900" d="M12 12h10v10H12z" />
    </svg>
  );
}

/**
 * The only place icon names from the shared registry become components.
 * Add a name to `ICON_NAMES` in @noc/shared, then map it here.
 */
const ICONS: Record<IconName, ComponentType<SVGProps<SVGSVGElement>>> = {
  LayoutDashboard,
  Building2,
  Router,
  TriangleAlert,
  Network,
  FileChartColumn,
  Settings,
  Users,
  Plug,
  PhoneCall,
  Bell,
  ShieldCheck,
  Activity,
  Database,
  Globe,
  KeyRound,
  Microsoft: MicrosoftLogo,
  Webhook,
  Wrench,
};

export function Icon({ name, className }: { name: IconName; className?: string }) {
  const Component = ICONS[name] ?? Activity;
  return <Component className={className} aria-hidden="true" />;
}
