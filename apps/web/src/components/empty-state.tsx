import type { ReactNode } from 'react';
import type { IconName } from '@noc/shared';
import { Icon } from '@/components/icon';
import { cn } from '@/lib/utils';

/**
 * The default state of this portal on day one is empty, so empty states are a
 * first-class screen, not an afterthought: say what belongs here, and give one
 * clear next action.
 */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon: IconName;
  title: string;
  description: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center rounded-xl border border-dashed px-6 py-16 text-center',
        className,
      )}
    >
      <div className="mb-4 flex size-11 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon name={icon} className="size-5" />
      </div>
      <h3 className="text-base font-medium">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-balance text-muted-foreground">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
