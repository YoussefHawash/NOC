import { cn } from '@/lib/utils';

export type StatusLevel = 'ok' | 'warn' | 'critical' | 'unknown' | 'maintenance';

const DOT: Record<StatusLevel, string> = {
  ok: 'status-dot-ok',
  warn: 'status-dot-warn',
  critical: 'status-dot-critical',
  unknown: 'status-dot-unknown',
  maintenance: 'bg-status-maintenance',
};

const LABEL: Record<StatusLevel, string> = {
  ok: 'Healthy',
  warn: 'Degraded',
  critical: 'Down',
  unknown: 'Unknown',
  maintenance: 'Maintenance',
};

/** A status pip. Colour is never the only signal — always pair it with text. */
export function StatusDot({ level, className }: { level: StatusLevel; className?: string }) {
  return <span className={cn('status-dot', DOT[level], className)} role="presentation" />;
}

export function StatusLabel({ level, text }: { level: StatusLevel; text?: string }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm">
      <StatusDot level={level} />
      <span className="text-muted-foreground">{text ?? LABEL[level]}</span>
    </span>
  );
}
