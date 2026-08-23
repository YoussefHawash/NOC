import { randomUUID } from 'node:crypto';
import type { AuditRepository, ServiceControlRepository, TunnelWatchdogRepository } from '@noc/db';
import type {
  CollectorSample,
  TunnelProbe,
  TunnelProbeInput,
  TunnelProbeStatus,
  TunnelWatchdog,
  TunnelWatchdogInput,
  TunnelWatchdogResponse,
  TunnelWatchdogStatus,
} from '@noc/shared';
import type { CollectorStore } from '../collectors/store.js';
import type { SettingsService } from '../settings/service.js';

const FEATURE_ID = 'tunnel-watchdog';
const HISTORY_DAYS = 7;

interface WatchdogSettings {
  pollIntervalSeconds: number;
  retentionSeconds: number;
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

/** API-side tunnel inventory and stored-snapshot reader. Collection lives in Python. */
export class TunnelWatchdogService {
  private readonly statuses = new Map<string, TunnelWatchdogStatus>();
  private readonly gatewayStatuses = new Map<string, TunnelWatchdogStatus>();
  private readonly probeStatuses = new Map<string, TunnelProbeStatus>();

  constructor(
    private readonly repo: TunnelWatchdogRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly store: CollectorStore<TunnelSnapshot>,
    private readonly services: ServiceControlRepository,
  ) {}

  async init(): Promise<void> {
    const config = await this.readSettings();
    for (const [tunnelId, snapshot] of await this.store.hydrate(config.retentionSeconds)) {
      this.statuses.set(tunnelId, snapshot.status);
      this.gatewayStatuses.set(tunnelId, snapshot.gateway);
      for (const probe of snapshot.probes) this.probeStatuses.set(probe.probeId, probe);
    }
  }

  async response(): Promise<TunnelWatchdogResponse> {
    await this.refreshStoredStatuses();
    const [tunnels, config, enabled, service] = await Promise.all([
      this.repo.listTunnels(),
      this.readSettings(),
      this.settings.isEnabled(FEATURE_ID),
      this.services.get(FEATURE_ID),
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
        running: enabled && Boolean(service?.enabled) && service?.executionMode === 'scheduled',
        executionMode: service?.executionMode ?? 'on_demand',
        intervalSeconds: service?.intervalSeconds ?? config.pollIntervalSeconds,
        lastRunAt: service?.lastFinishedAt ?? null,
        nextRunAt: service?.nextRunAt ?? null,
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
    return true;
  }

  /** The retained per-check sample window for one tunnel, oldest first. */
  async history(tunnelId: string, windowSeconds?: number): Promise<{
    samples: CollectorSample[];
    retentionSeconds: number;
    intervalSeconds: number;
  }> {
    await this.requireTunnel(tunnelId);
    const [config, service] = await Promise.all([
      this.readSettings(),
      this.services.get(FEATURE_ID),
    ]);
    const window = Math.min(windowSeconds ?? config.retentionSeconds, config.retentionSeconds);
    return {
      samples: await this.store.series(tunnelId, window),
      retentionSeconds: config.retentionSeconds,
      intervalSeconds: service?.intervalSeconds ?? config.pollIntervalSeconds,
    };
  }

  async refreshStoredStatuses(): Promise<void> {
    const config = await this.readSettings();
    const stored = await this.store.hydrate(config.retentionSeconds);
    this.statuses.clear();
    this.gatewayStatuses.clear();
    this.probeStatuses.clear();
    for (const [tunnelId, snapshot] of stored) {
      this.statuses.set(tunnelId, snapshot.status);
      this.gatewayStatuses.set(tunnelId, snapshot.gateway);
      for (const probe of snapshot.probes) this.probeStatuses.set(probe.probeId, probe);
    }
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
      retentionSeconds: number('retentionSeconds', 3600),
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
