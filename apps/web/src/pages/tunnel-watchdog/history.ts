import type { TunnelHistoryBucket, TunnelHistoryState } from '@noc/shared';

export interface HistoryAggregate {
  state: TunnelHistoryState;
  upChecks: number;
  degradedChecks: number;
  downChecks: number;
  unknownChecks: number;
  totalChecks: number;
  knownChecks: number;
  reachableChecks: number;
  availabilityPercent: number | null;
  averageLatencyMs: number | null;
}

export interface HistorySlot extends HistoryAggregate {
  start: Date;
  end: Date;
}

const EMPTY: Omit<HistoryAggregate, 'state'> = {
  upChecks: 0,
  degradedChecks: 0,
  downChecks: 0,
  unknownChecks: 0,
  totalChecks: 0,
  knownChecks: 0,
  reachableChecks: 0,
  availabilityPercent: null,
  averageLatencyMs: null,
};

export function aggregate(
  buckets: TunnelHistoryBucket[],
  start: Date,
  end: Date,
): HistoryAggregate {
  const selected = buckets.filter((bucket) => {
    const at = new Date(bucket.startedAt).getTime();
    return at >= start.getTime() && at < end.getTime();
  });
  const counts = selected.reduce(
    (summary, bucket) => ({
      upChecks: summary.upChecks + bucket.upChecks,
      degradedChecks: summary.degradedChecks + bucket.degradedChecks,
      downChecks: summary.downChecks + bucket.downChecks,
      unknownChecks: summary.unknownChecks + bucket.unknownChecks,
      latencyTotalMs: summary.latencyTotalMs + bucket.latencyTotalMs,
      latencyChecks: summary.latencyChecks + bucket.latencyChecks,
    }),
    { upChecks: 0, degradedChecks: 0, downChecks: 0, unknownChecks: 0, latencyTotalMs: 0, latencyChecks: 0 },
  );
  const totalChecks = counts.upChecks + counts.degradedChecks + counts.downChecks + counts.unknownChecks;
  const knownChecks = counts.upChecks + counts.degradedChecks + counts.downChecks;
  const reachableChecks = counts.upChecks + counts.degradedChecks;
  const state: TunnelHistoryState =
    totalChecks === 0 || counts.unknownChecks === totalChecks
      ? 'unknown'
      : counts.downChecks > 0
        ? 'down'
        : counts.degradedChecks > 0 || counts.unknownChecks > 0
          ? 'degraded'
          : 'up';
  return {
    state,
    upChecks: counts.upChecks,
    degradedChecks: counts.degradedChecks,
    downChecks: counts.downChecks,
    unknownChecks: counts.unknownChecks,
    totalChecks,
    knownChecks,
    reachableChecks,
    availabilityPercent: knownChecks > 0 ? (reachableChecks / knownChecks) * 100 : null,
    averageLatencyMs: counts.latencyChecks > 0 ? counts.latencyTotalMs / counts.latencyChecks : null,
  };
}

export function slots(
  buckets: TunnelHistoryBucket[],
  start: Date,
  end: Date,
  count: number,
): HistorySlot[] {
  const duration = (end.getTime() - start.getTime()) / count;
  return Array.from({ length: count }, (_, index) => {
    const slotStart = new Date(start.getTime() + index * duration);
    const slotEnd = new Date(slotStart.getTime() + duration);
    return { start: slotStart, end: slotEnd, ...aggregate(buckets, slotStart, slotEnd) };
  });
}

export function lastHours(buckets: TunnelHistoryBucket[], hours: number, count: number): HistorySlot[] {
  const end = new Date();
  const start = new Date(end.getTime() - hours * 60 * 60 * 1000);
  return slots(buckets, start, end, count);
}

export function sevenDays(): Array<{ start: Date; end: Date }> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Array.from({ length: 7 }, (_, index) => {
    const start = new Date(today);
    start.setDate(today.getDate() - (6 - index));
    const end = new Date(start);
    end.setDate(start.getDate() + 1);
    return { start, end };
  });
}

export function totals(buckets: TunnelHistoryBucket[]): HistoryAggregate {
  if (!buckets.length) return { state: 'unknown', ...EMPTY };
  return aggregate(buckets, new Date(0), new Date(Date.now() + 1));
}

export function formatPercent(value: number | null, digits = 1): string {
  if (value === null) return '—';
  if (value >= 99.95) return '100%';
  return `${value.toFixed(digits)}%`;
}

export function formatDuration(seconds: number): string {
  if (seconds <= 0) return '0m';
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  if (hours === 0) return `${minutes}m`;
  return remainder === 0 ? `${hours}h` : `${hours}h ${remainder}m`;
}

export function formatRelative(iso: string | null): string {
  if (!iso) return 'never';
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
