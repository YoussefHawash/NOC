import type { CollectorRepository } from '@noc/db';
import type { CollectorSample, SnmpVarbind } from '@noc/shared';

/**
 * Raised when an operator asks for a collection sooner than the feature's
 * `manualCollectMinIntervalSeconds` allows. Routes turn this into a 429.
 */
export class ManualCollectThrottledError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(`Another collection can be requested in ${retryAfterSeconds}s`);
    this.name = 'ManualCollectThrottledError';
  }
}

/**
 * The window every poller writes into and every read endpoint serves from.
 *
 * The browser cannot reach a monitored device by asking for data: pages read
 * the stored snapshot and the stored series. The one path that still touches
 * the fleet on demand — the "Collect now" button — goes through
 * `claimManualRun`, which is throttled per subject, so a refresh loop or a
 * dozen open tabs cost the device nothing.
 */
export class CollectorStore<TSnapshot> {
  private readonly lastManualRunAt = new Map<string, number>();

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
    this.lastManualRunAt.delete(subjectId);
    await this.repo.forget(subjectId);
  }

  flush(): Promise<void> {
    return this.repo.flush();
  }

  /**
   * Reserves the right to run one on-demand collection for `subjectId`.
   * The reservation is taken before the poll runs, not after it succeeds —
   * a device that is timing out is exactly the one that must not be hammered.
   */
  claimManualRun(subjectId: string, minIntervalSeconds: number): void {
    const previous = this.lastManualRunAt.get(subjectId);
    const now = Date.now();
    if (previous !== undefined) {
      const elapsedSeconds = (now - previous) / 1000;
      if (elapsedSeconds < minIntervalSeconds) {
        throw new ManualCollectThrottledError(Math.ceil(minIntervalSeconds - elapsedSeconds));
      }
    }
    this.lastManualRunAt.set(subjectId, now);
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
