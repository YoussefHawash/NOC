import { randomUUID } from 'node:crypto';
import type { AuditRepository, TunnelWatchdogRepository } from '@noc/db';
import type {
  CollectorSample,
  TunnelHistoryState,
  TunnelProbe,
  TunnelProbeInput,
  TunnelProbeStatus,
  TunnelWatchdog,
  TunnelWatchdogInput,
  TunnelWatchdogResponse,
  TunnelWatchdogState,
  TunnelWatchdogStatus,
} from '@noc/shared';
import { logger } from '../config/logger.js';
import type { CollectorStore } from '../collectors/store.js';
import type { SettingsService } from '../settings/service.js';
import { pingFirewall, probeTcp, type FirewallPingResult } from './ping.js';

const FEATURE_ID = 'tunnel-watchdog';
const HISTORY_DAYS = 7;

interface WatchdogSettings {
  pollIntervalSeconds: number;
  timeoutSeconds: number;
  maxConcurrentPings: number;
  failuresBeforeDown: number;
  degradedLatencyMs: number;
  retentionSeconds: number;
  manualCollectMinIntervalSeconds: number;
}

/**
 * One tunnel's complete check result. The three statuses are stored together
 * because they are produced together — splitting them would let a restart
 * rehydrate a tunnel whose gateway and probes disagree about when they ran.
 */
export interface TunnelSnapshot {
  status: TunnelWatchdogStatus;
  gateway: TunnelWatchdogStatus;
  probes: TunnelProbeStatus[];
}

interface StatusFields {
  state: TunnelWatchdogState;
  lastCheckedAt: string | null;
  lastUpAt: string | null;
  latencyMs: number | null;
  consecutiveFailures: number;
  since: string | null;
  error: string | null;
}

export class TunnelNotFoundError extends Error {
  constructor() {
    super('Tunnel not found');
    this.name = 'TunnelNotFoundError';
  }
}

export class TunnelProbeNotFoundError extends Error {
  constructor() {
    super('Probe not found');
    this.name = 'TunnelProbeNotFoundError';
  }
}

async function mapLimit<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    for (;;) {
      const item = items[cursor++];
      if (item === undefined) return;
      await worker(item);
    }
  });
  await Promise.all(runners);
}

export class TunnelWatchdogService {
  private readonly statuses = new Map<string, TunnelWatchdogStatus>();
  private readonly gatewayStatuses = new Map<string, TunnelWatchdogStatus>();
  private readonly probeStatuses = new Map<string, TunnelProbeStatus>();
  private readonly pollsInFlight = new Map<string, Promise<TunnelWatchdogStatus>>();
  private timer: NodeJS.Timeout | null = null;
  private cycleInFlight = false;
  private stopped = false;
  private lastRunAt: string | null = null;
  private nextRunAt: string | null = null;

  constructor(
    private readonly repo: TunnelWatchdogRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly store: CollectorStore<TunnelSnapshot>,
  ) {}

  async init(): Promise<void> {
    const config = await this.readSettings();
    for (const [tunnelId, snapshot] of await this.store.hydrate(config.retentionSeconds)) {
      this.statuses.set(tunnelId, snapshot.status);
      this.gatewayStatuses.set(tunnelId, snapshot.gateway);
      for (const probe of snapshot.probes) this.probeStatuses.set(probe.probeId, probe);
    }
    this.schedule(Math.min(3, config.pollIntervalSeconds));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.store.flush().catch((error) => {
      logger.error({ err: error }, 'Failed to flush the Tunnel Watchdog collector store');
    });
  }

  async response(): Promise<TunnelWatchdogResponse> {
    const [tunnels, config, running] = await Promise.all([
      this.repo.listTunnels(),
      this.readSettings(),
      this.settings.isEnabled(FEATURE_ID),
    ]);
    const since = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const history = await this.repo.getAllHistory(since);
    const statuses = Object.fromEntries(
      tunnels.map((tunnel) => [
        tunnel.id,
        tunnel.enabled ? (this.statuses.get(tunnel.id) ?? unknownStatus(tunnel.id)) : pausedStatus(tunnel.id),
      ]),
    );
    const gatewayStatuses = Object.fromEntries(
      tunnels.map((tunnel) => [
        tunnel.id,
        tunnel.enabled
          ? (this.gatewayStatuses.get(tunnel.id) ?? unknownStatus(tunnel.id))
          : pausedStatus(tunnel.id),
      ]),
    );
    const probeStatuses = Object.fromEntries(
      tunnels.flatMap((tunnel) =>
        tunnel.probes.map((probe) => [
          probe.id,
          !tunnel.enabled || !probe.enabled
            ? pausedProbeStatus(tunnel.id, probe.id)
            : (this.probeStatuses.get(probe.id) ?? unknownProbeStatus(tunnel.id, probe.id)),
        ]),
      ),
    );

    return {
      tunnels,
      statuses,
      gatewayStatuses,
      probeStatuses,
      history,
      poller: {
        running,
        intervalSeconds: config.pollIntervalSeconds,
        lastRunAt: this.lastRunAt,
        nextRunAt: running ? this.nextRunAt : null,
      },
    };
  }

  async create(input: TunnelWatchdogInput, actor: string): Promise<TunnelWatchdog> {
    const now = new Date().toISOString();
    const tunnel: TunnelWatchdog = {
      id: randomUUID(),
      name: input.name,
      firewallIp: input.firewallIp,
      branchId: input.branchId ?? null,
      enabled: input.enabled ?? true,
      probes: [],
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.putTunnel(tunnel);
    await this.recordTunnelAudit('tunnel-watchdog.create', tunnel, actor);
    if (tunnel.enabled) this.pollSoon(tunnel.id, 'Initial tunnel checks failed');
    return tunnel;
  }

  async update(id: string, input: TunnelWatchdogInput, actor: string): Promise<TunnelWatchdog> {
    const current = await this.requireTunnel(id);
    const tunnel: TunnelWatchdog = {
      ...current,
      name: input.name,
      firewallIp: input.firewallIp,
      branchId: input.branchId === undefined ? current.branchId : input.branchId,
      enabled: input.enabled ?? current.enabled,
      updatedAt: new Date().toISOString(),
    };
    await this.repo.putTunnel(tunnel);
    await this.recordTunnelAudit('tunnel-watchdog.update', tunnel, actor);
    if (tunnel.enabled && (!current.enabled || current.firewallIp !== tunnel.firewallIp)) {
      this.pollSoon(id, 'Tunnel checks after update failed');
    }
    return tunnel;
  }

  async delete(id: string, actor: string): Promise<boolean> {
    const tunnel = await this.repo.getTunnel(id);
    if (!tunnel) return false;
    const deleted = await this.repo.deleteTunnel(id);
    if (deleted) {
      this.statuses.delete(id);
      this.gatewayStatuses.delete(id);
      for (const probe of tunnel.probes) this.probeStatuses.delete(probe.id);
      await this.store.forget(id);
      await this.recordTunnelAudit('tunnel-watchdog.delete', tunnel, actor);
    }
    return deleted;
  }

  async addProbe(tunnelId: string, input: TunnelProbeInput, actor: string): Promise<TunnelProbe> {
    const tunnel = await this.requireTunnel(tunnelId);
    const now = new Date().toISOString();
    const probe: TunnelProbe = {
      id: randomUUID(),
      name: input.name,
      target: input.target,
      protocol: input.protocol,
      port: input.protocol === 'tcp' ? (input.port ?? null) : null,
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.putTunnel({ ...tunnel, probes: [...tunnel.probes, probe], updatedAt: now });
    await this.recordProbeAudit('tunnel-watchdog.probe.create', tunnel, probe, actor);
    if (tunnel.enabled && probe.enabled) this.pollSoon(tunnel.id, 'Tunnel checks after adding a probe failed');
    return probe;
  }

  async updateProbe(
    tunnelId: string,
    probeId: string,
    input: TunnelProbeInput,
    actor: string,
  ): Promise<TunnelProbe> {
    const tunnel = await this.requireTunnel(tunnelId);
    const current = tunnel.probes.find((probe) => probe.id === probeId);
    if (!current) throw new TunnelProbeNotFoundError();
    const probe: TunnelProbe = {
      ...current,
      name: input.name,
      target: input.target,
      protocol: input.protocol,
      port: input.protocol === 'tcp' ? (input.port ?? null) : null,
      enabled: input.enabled ?? current.enabled,
      updatedAt: new Date().toISOString(),
    };
    await this.repo.putTunnel({
      ...tunnel,
      probes: tunnel.probes.map((item) => item.id === probeId ? probe : item),
      updatedAt: probe.updatedAt,
    });
    if (!probe.enabled) this.probeStatuses.delete(probe.id);
    await this.recordProbeAudit('tunnel-watchdog.probe.update', tunnel, probe, actor);
    if (tunnel.enabled) this.pollSoon(tunnel.id, 'Tunnel checks after updating a probe failed');
    return probe;
  }

  async deleteProbe(tunnelId: string, probeId: string, actor: string): Promise<boolean> {
    const tunnel = await this.requireTunnel(tunnelId);
    const probe = tunnel.probes.find((item) => item.id === probeId);
    if (!probe) return false;
    await this.repo.putTunnel({
      ...tunnel,
      probes: tunnel.probes.filter((item) => item.id !== probeId),
      updatedAt: new Date().toISOString(),
    });
    this.probeStatuses.delete(probeId);
    await this.recordProbeAudit('tunnel-watchdog.probe.delete', tunnel, probe, actor);
    if (tunnel.enabled) this.pollSoon(tunnel.id, 'Tunnel checks after removing a probe failed');
    return true;
  }

  /**
   * Runs one round of checks now instead of waiting for the next cycle — the
   * manual refresh behind the "Check now" button. Throttled per tunnel, and
   * shared with any round already in flight.
   */
  async collectNow(id: string): Promise<TunnelWatchdogStatus> {
    const tunnel = await this.requireTunnel(id);
    if (!tunnel.enabled) return pausedStatus(id);
    const config = await this.readSettings();
    this.store.claimManualRun(id, config.manualCollectMinIntervalSeconds);
    return this.pollOnce(tunnel, config);
  }

  /** The retained per-check sample window for one tunnel, oldest first. */
  async history(tunnelId: string, windowSeconds?: number): Promise<{
    samples: CollectorSample[];
    retentionSeconds: number;
    intervalSeconds: number;
  }> {
    await this.requireTunnel(tunnelId);
    const config = await this.readSettings();
    const window = Math.min(windowSeconds ?? config.retentionSeconds, config.retentionSeconds);
    return {
      samples: await this.store.series(tunnelId, window),
      retentionSeconds: config.retentionSeconds,
      intervalSeconds: config.pollIntervalSeconds,
    };
  }

  private schedule(seconds: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), Math.max(1, seconds) * 1000);
    this.timer.unref();
    this.nextRunAt = new Date(Date.now() + seconds * 1000).toISOString();
  }

  private async tick(): Promise<void> {
    this.timer = null;
    let intervalSeconds = 60;
    try {
      const config = await this.readSettings();
      intervalSeconds = config.pollIntervalSeconds;
      if (await this.settings.isEnabled(FEATURE_ID)) await this.runCycle(config);
    } catch (error) {
      logger.error({ err: error }, 'Tunnel Watchdog cycle failed');
    } finally {
      this.schedule(intervalSeconds);
    }
  }

  private async runCycle(config: WatchdogSettings): Promise<void> {
    if (this.cycleInFlight) {
      logger.warn('Tunnel Watchdog cycle still running; skipping this interval');
      return;
    }
    this.cycleInFlight = true;
    const started = Date.now();
    try {
      const tunnels = (await this.repo.listTunnels()).filter((tunnel) => tunnel.enabled);
      await mapLimit(tunnels, config.maxConcurrentPings, async (tunnel) => {
        try {
          await this.pollOnce(tunnel, config);
        } catch (error) {
          logger.error({ err: error, tunnelId: tunnel.id }, 'Tunnel checks failed');
        }
      });
      this.lastRunAt = new Date().toISOString();
      logger.debug({ tunnels: tunnels.length, durationMs: Date.now() - started }, 'Tunnel Watchdog cycle complete');
    } finally {
      this.cycleInFlight = false;
    }
  }

  private async pollTunnel(tunnel: TunnelWatchdog, config: WatchdogSettings): Promise<TunnelWatchdogStatus> {
    const checkedAt = new Date().toISOString();
    const [gatewayResult, ...probeResults] = await Promise.all([
      pingFirewall(tunnel.firewallIp, config.timeoutSeconds),
      ...tunnel.probes
        .filter((probe) => probe.enabled)
        .map((probe) => probe.protocol === 'tcp'
          ? probeTcp(probe.target, probe.port ?? 0, config.timeoutSeconds)
          : pingFirewall(probe.target, config.timeoutSeconds)),
    ]);

    const gateway = this.buildGatewayStatus(tunnel.id, checkedAt, gatewayResult, config);
    this.gatewayStatuses.set(tunnel.id, gateway);
    const enabledProbes = tunnel.probes.filter((probe) => probe.enabled);
    const probes = enabledProbes.map((probe, index) => {
      const result = probeResults[index];
      const status = this.buildProbeStatus(
        tunnel.id,
        probe.id,
        checkedAt,
        result ?? { reachable: false, latencyMs: null, unavailable: true, message: 'Probe did not run' },
        config,
      );
      this.probeStatuses.set(probe.id, status);
      return status;
    });

    const status = aggregateTunnelStatus(
      tunnel.id,
      checkedAt,
      gateway,
      probes,
      this.statuses.get(tunnel.id),
    );
    this.statuses.set(tunnel.id, status);

    // Two windows, two purposes: the collector store keeps every check at full
    // resolution for the live view, the repository keeps five-minute rollups
    // for the seven-day availability history.
    await this.store.record(
      tunnel.id,
      checkedAt,
      { status, gateway, probes },
      {
        at: checkedAt,
        state: status.state,
        latencyMs: gateway.latencyMs,
        metrics: probeLatencies(probes),
      },
      config.retentionSeconds,
    );
    const retainSince = new Date(Date.now() - HISTORY_DAYS * 24 * 60 * 60 * 1000).toISOString();
    await this.repo.recordCheck(
      tunnel.id,
      { at: checkedAt, state: status.state as TunnelHistoryState, latencyMs: gateway.latencyMs },
      retainSince,
    );
    return status;
  }

  private pollOnce(tunnel: TunnelWatchdog, config: WatchdogSettings): Promise<TunnelWatchdogStatus> {
    const active = this.pollsInFlight.get(tunnel.id);
    if (active) return active;
    const run = this.pollTunnel(tunnel, config).finally(() => {
      if (this.pollsInFlight.get(tunnel.id) === run) this.pollsInFlight.delete(tunnel.id);
    });
    this.pollsInFlight.set(tunnel.id, run);
    return run;
  }

  private buildGatewayStatus(
    tunnelId: string,
    checkedAt: string,
    result: FirewallPingResult,
    config: WatchdogSettings,
  ): TunnelWatchdogStatus {
    return {
      tunnelId,
      ...buildStatusFields(this.gatewayStatuses.get(tunnelId), checkedAt, result, config),
    };
  }

  private buildProbeStatus(
    tunnelId: string,
    probeId: string,
    checkedAt: string,
    result: FirewallPingResult,
    config: WatchdogSettings,
  ): TunnelProbeStatus {
    return {
      tunnelId,
      probeId,
      ...buildStatusFields(this.probeStatuses.get(probeId), checkedAt, result, config),
    };
  }

  /**
   * A configuration change gets one immediate check so the operator sees the
   * result of what they just saved. It deliberately skips the manual-collect
   * throttle: this is a consequence of a write, not a refresh button.
   */
  private pollSoon(tunnelId: string, message: string): void {
    const active = this.pollsInFlight.get(tunnelId);
    void (active ? active.catch(() => undefined) : Promise.resolve())
      .then(async () => {
        const tunnel = await this.requireTunnel(tunnelId);
        if (!tunnel.enabled) return;
        await this.pollOnce(tunnel, await this.readSettings());
      })
      .catch((error) => {
        logger.error({ err: error, tunnelId }, message);
      });
  }

  private async requireTunnel(id: string): Promise<TunnelWatchdog> {
    const tunnel = await this.repo.getTunnel(id);
    if (!tunnel) throw new TunnelNotFoundError();
    return tunnel;
  }

  private async readSettings(): Promise<WatchdogSettings> {
    const config = await this.settings.getConfig(FEATURE_ID);
    const number = (key: string, fallback: number): number => {
      const value = config[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    };
    return {
      pollIntervalSeconds: number('pollIntervalSeconds', 60),
      timeoutSeconds: number('timeoutSeconds', 3),
      maxConcurrentPings: number('maxConcurrentPings', 10),
      failuresBeforeDown: number('failuresBeforeDown', 2),
      degradedLatencyMs: number('degradedLatencyMs', 250),
      retentionSeconds: number('retentionSeconds', 3600),
      manualCollectMinIntervalSeconds: number('manualCollectMinIntervalSeconds', 15),
    };
  }

  private async recordTunnelAudit(action: string, tunnel: TunnelWatchdog, actor: string): Promise<void> {
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action,
      target: tunnel.id,
      detail: { name: tunnel.name, firewallIp: tunnel.firewallIp, branchId: tunnel.branchId },
    });
  }

  private async recordProbeAudit(
    action: string,
    tunnel: TunnelWatchdog,
    probe: TunnelProbe,
    actor: string,
  ): Promise<void> {
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action,
      target: probe.id,
      detail: {
        tunnelId: tunnel.id,
        name: probe.name,
        target: probe.target,
        protocol: probe.protocol,
        port: probe.port,
      },
    });
  }
}

function buildStatusFields(
  previous: StatusFields | undefined,
  checkedAt: string,
  result: FirewallPingResult,
  config: WatchdogSettings,
): StatusFields {
  const failures = result.reachable
    ? 0
    : result.unavailable
      ? (previous?.consecutiveFailures ?? 0)
      : (previous?.consecutiveFailures ?? 0) + 1;
  const state: TunnelWatchdogState = result.unavailable
    ? 'unknown'
    : !result.reachable
      ? failures >= config.failuresBeforeDown ? 'down' : 'degraded'
      : result.latencyMs !== null && result.latencyMs >= config.degradedLatencyMs
        ? 'degraded'
        : 'up';
  return {
    state,
    lastCheckedAt: checkedAt,
    lastUpAt: result.reachable ? checkedAt : (previous?.lastUpAt ?? null),
    latencyMs: result.latencyMs,
    consecutiveFailures: failures,
    since: previous?.state === state ? (previous.since ?? checkedAt) : checkedAt,
    error: state === 'up'
      ? null
      : result.reachable && result.latencyMs !== null
        ? `Latency ${Math.round(result.latencyMs)} ms exceeds the ${config.degradedLatencyMs} ms threshold`
        : result.message,
  };
}

function aggregateTunnelStatus(
  tunnelId: string,
  checkedAt: string,
  gateway: TunnelWatchdogStatus,
  probes: TunnelProbeStatus[],
  previous: TunnelWatchdogStatus | undefined,
): TunnelWatchdogStatus {
  const down = probes.filter((probe) => probe.state === 'down');
  const impaired = probes.filter((probe) => probe.state === 'degraded');
  const unknown = probes.filter((probe) => probe.state === 'unknown');
  const anyProbeKnown = probes.some((probe) => probe.state !== 'unknown');
  const state: TunnelWatchdogState = gateway.state === 'down'
    ? 'down'
    : gateway.state === 'unknown'
      ? anyProbeKnown ? 'degraded' : 'unknown'
      : gateway.state === 'degraded' || down.length > 0 || impaired.length > 0 || unknown.length > 0
        ? 'degraded'
        : 'up';
  const error = gateway.state === 'down'
    ? 'Firewall gateway is down'
    : down.length > 0
      ? `${down.length} of ${probes.length} ${down.length === 1 ? 'probe is' : 'probes are'} down`
      : impaired.length > 0
        ? `${impaired.length} of ${probes.length} ${impaired.length === 1 ? 'probe is' : 'probes are'} degraded`
        : unknown.length > 0
          ? `${unknown.length} of ${probes.length} ${unknown.length === 1 ? 'probe is' : 'probes are'} waiting for data`
          : gateway.error;
  return {
    tunnelId,
    state,
    lastCheckedAt: checkedAt,
    lastUpAt: state === 'up' ? checkedAt : (previous?.lastUpAt ?? null),
    latencyMs: gateway.latencyMs,
    consecutiveFailures: gateway.consecutiveFailures,
    since: previous?.state === state ? (previous.since ?? checkedAt) : checkedAt,
    error: state === 'up' ? null : error,
  };
}

/** Per-probe latency for the sample series. A probe with no reply has no point. */
function probeLatencies(probes: TunnelProbeStatus[]): Record<string, number> {
  const metrics: Record<string, number> = {};
  for (const probe of probes) {
    if (probe.latencyMs !== null) metrics[probe.probeId] = probe.latencyMs;
  }
  return metrics;
}

function unknownStatus(tunnelId: string): TunnelWatchdogStatus {
  return {
    tunnelId,
    state: 'unknown',
    lastCheckedAt: null,
    lastUpAt: null,
    latencyMs: null,
    consecutiveFailures: 0,
    since: null,
    error: null,
  };
}

function pausedStatus(tunnelId: string): TunnelWatchdogStatus {
  return { ...unknownStatus(tunnelId), state: 'paused' };
}

function unknownProbeStatus(tunnelId: string, probeId: string): TunnelProbeStatus {
  return { ...unknownStatus(tunnelId), probeId };
}

function pausedProbeStatus(tunnelId: string, probeId: string): TunnelProbeStatus {
  return { ...unknownProbeStatus(tunnelId, probeId), state: 'paused' };
}
