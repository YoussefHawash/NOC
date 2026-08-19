import fs from 'node:fs/promises';
import path from 'node:path';
import type { TunnelHistoryBucket, TunnelWatchdog } from '@noc/shared';
import type { TunnelWatchdogRepository } from './types.js';

interface TunnelWatchdogFile {
  version: 1;
  tunnels: TunnelWatchdog[];
  history: Record<string, TunnelHistoryBucket[]>;
}

const EMPTY: TunnelWatchdogFile = { version: 1, tunnels: [], history: {} };
const BUCKET_MS = 5 * 60 * 1000;

function bucketStart(iso: string): string {
  const at = new Date(iso).getTime();
  return new Date(Math.floor(at / BUCKET_MS) * BUCKET_MS).toISOString();
}

export class JsonFileTunnelWatchdogRepository implements TunnelWatchdogRepository {
  private readonly file: string;
  private cache: TunnelWatchdogFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'tunnel-watchdog.json') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.cache = await this.read();
  }

  async listTunnels(): Promise<TunnelWatchdog[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.tunnels).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getTunnel(id: string): Promise<TunnelWatchdog | null> {
    const tunnels = await this.listTunnels();
    return tunnels.find((tunnel) => tunnel.id === id) ?? null;
  }

  async putTunnel(tunnel: TunnelWatchdog): Promise<TunnelWatchdog> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const index = data.tunnels.findIndex((item) => item.id === tunnel.id);
      if (index === -1) data.tunnels.push(tunnel);
      else data.tunnels[index] = tunnel;
      await this.write(data);
      return structuredClone(tunnel);
    });
  }

  async deleteTunnel(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.tunnels.filter((tunnel) => tunnel.id !== id);
      if (next.length === data.tunnels.length) return false;
      data.tunnels = next;
      delete data.history[id];
      await this.write(data);
      return true;
    });
  }

  async getHistory(tunnelId: string, since: string): Promise<TunnelHistoryBucket[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone((data.history[tunnelId] ?? []).filter((bucket) => bucket.startedAt >= since));
  }

  async getAllHistory(since: string): Promise<Record<string, TunnelHistoryBucket[]>> {
    const data = this.cache ?? (await this.read());
    return Object.fromEntries(
      data.tunnels.map((tunnel) => [
        tunnel.id,
        structuredClone((data.history[tunnel.id] ?? []).filter((bucket) => bucket.startedAt >= since)),
      ]),
    );
  }

  async recordCheck(
    tunnelId: string,
    check: Parameters<TunnelWatchdogRepository['recordCheck']>[1],
    retainSince: string,
  ): Promise<void> {
    await this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const buckets = (data.history[tunnelId] ?? []).filter((bucket) => bucket.startedAt >= retainSince);
      const startedAt = bucketStart(check.at);
      let bucket = buckets.find((item) => item.startedAt === startedAt);
      if (!bucket) {
        bucket = {
          startedAt,
          upChecks: 0,
          degradedChecks: 0,
          downChecks: 0,
          unknownChecks: 0,
          latencyTotalMs: 0,
          latencyChecks: 0,
          maxLatencyMs: null,
        };
        buckets.push(bucket);
      }

      if (check.state === 'up') bucket.upChecks += 1;
      else if (check.state === 'degraded') bucket.degradedChecks += 1;
      else if (check.state === 'down') bucket.downChecks += 1;
      else bucket.unknownChecks += 1;

      if (check.latencyMs !== null) {
        bucket.latencyTotalMs += check.latencyMs;
        bucket.latencyChecks += 1;
        bucket.maxLatencyMs = Math.max(bucket.maxLatencyMs ?? check.latencyMs, check.latencyMs);
      }

      buckets.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
      data.history[tunnelId] = buckets;
      await this.write(data);
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<TunnelWatchdogFile> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<TunnelWatchdogFile>;
      this.cache = {
        version: 1,
        tunnels: Array.isArray(parsed.tunnels)
          ? parsed.tunnels.map((tunnel) => ({
              ...tunnel,
              // Files created before downstream probes existed remain valid.
              probes: Array.isArray(tunnel.probes) ? tunnel.probes : [],
            }))
          : [],
        history: parsed.history && typeof parsed.history === 'object' ? parsed.history : {},
      };
    } catch {
      this.cache = structuredClone(EMPTY);
    }
    return this.cache;
  }

  private async write(data: TunnelWatchdogFile): Promise<void> {
    const temporaryFile = `${this.file}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.file);
    this.cache = data;
  }
}
