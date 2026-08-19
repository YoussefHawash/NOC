import type { SnmpReachability, SnmpVarbind } from '@noc/shared';
import type { StatusLevel } from '@/components/status';

/** Reachability maps onto the portal's status vocabulary, never a new one. */
export const STATUS_LEVEL: Record<SnmpReachability, StatusLevel> = {
  ok: 'ok',
  down: 'critical',
  unknown: 'unknown',
};

export const STATUS_TEXT: Record<SnmpReachability, string> = {
  ok: 'Responding',
  down: 'Not responding',
  unknown: 'Not polled yet',
};

/** Empty means empty: never render a plausible-looking zero. */
export const DASH = '—';

export function formatUptime(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) return DASH;
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const pad = (value: number) => String(value).padStart(2, '0');
  return days > 0 ? `${days}d ${pad(hours)}:${pad(minutes)}` : `${pad(hours)}:${pad(minutes)}`;
}

export function formatRelative(iso: string | null): string {
  if (!iso) return DASH;
  const elapsed = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return DASH;
  if (elapsed < 5_000) return 'just now';
  if (elapsed < 60_000) return `${Math.floor(elapsed / 1_000)}s ago`;
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return new Date(iso).toLocaleString();
}

export function formatLatency(ms: number | null): string {
  return ms === null ? DASH : `${ms}ms`;
}

export function formatVarbind(varbind: SnmpVarbind): string {
  if (varbind.value === null || varbind.value === '') return DASH;
  return String(varbind.value);
}

/** The instance suffix of a walked row, e.g. `.7` of ifDescr.7. */
export function instanceOf(baseOid: string, varbindOid: string): string {
  return varbindOid.startsWith(`${baseOid}.`) ? varbindOid.slice(baseOid.length + 1) : varbindOid;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
