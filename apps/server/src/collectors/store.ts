import type { CollectorRepository } from '@noc/db';
import type { CollectorSample, SnmpVarbind } from '@noc/shared';

/**
 * The window every poller writes into and every read endpoint serves from.
 *
 * The browser cannot reach a monitored device by asking for data: pages read
 * the stored snapshot and the stored series. On-demand buttons only enqueue a
 * durable command for the standalone runner.
 */
export class CollectorStore<TSnapshot> {
  constructor(private readonly repo: CollectorRepository<TSnapshot>) {}

  /**
   * Every snapshot still inside the retention window, for rehydrating a poller
   * at boot. Anything older is dropped rather than replayed: a reading from
   * before the window is not the current state of anything, and an NOC that
   * shows a stale value as fresh is worse than one that says "unknown".
   */
  async hydrate(retentionSeconds: number): Promise<Map<string, TSnapshot>> {
    const cutoff = Date.now() - retentionSeconds * 1000;
    const live = new Map<string, TSnapshot>();
    for (const entry of await this.repo.latestAll()) {
      if (Date.parse(entry.at) >= cutoff) live.set(entry.subjectId, entry.snapshot);
    }
    return live;
  }

  async record(
    subjectId: string,
    at: string,
    snapshot: TSnapshot,
    sample: CollectorSample | null,
    retentionSeconds: number,
  ): Promise<void> {
    const retainSince = new Date(Date.now() - retentionSeconds * 1000).toISOString();
    await this.repo.record({ subjectId, at, snapshot }, sample, retainSince);
  }

  /** Samples for one subject, oldest first, clamped to the retention window. */
  series(subjectId: string, windowSeconds: number): Promise<CollectorSample[]> {
    return this.repo.series(subjectId, sinceIso(windowSeconds));
  }

  allSeries(windowSeconds: number): Promise<Record<string, CollectorSample[]>> {
    return this.repo.allSeries(sinceIso(windowSeconds));
  }

  async forget(subjectId: string): Promise<void> {
    await this.repo.forget(subjectId);
  }

  flush(): Promise<void> {
    return this.repo.flush();
  }

}

function sinceIso(windowSeconds: number): string {
  return new Date(Date.now() - windowSeconds * 1000).toISOString();
}

/**
 * SNMP counters arrive as strings so 64-bit values survive the wire. Values
 * beyond 2^53 lose precision here, which is acceptable for a chart and never
 * used for the displayed value — the snapshot keeps the exact string.
 */
export function numericVarbind(varbind: SnmpVarbind | undefined): number | null {
  if (!varbind) return null;
  if (typeof varbind.value === 'number') return Number.isFinite(varbind.value) ? varbind.value : null;
  if (typeof varbind.value !== 'string' || !/^-?\d+(\.\d+)?$/.test(varbind.value)) return null;
  const parsed = Number(varbind.value);
  return Number.isFinite(parsed) ? parsed : null;
}
