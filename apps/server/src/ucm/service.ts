import { randomUUID } from 'node:crypto';
import {
  decryptSecret,
  encryptSecret,
  type AuditRepository,
  type ServiceControlRepository,
  type UcmApplianceRecord,
  type UcmRepository,
} from '@noc/db';
import type {
  CollectorSample,
  UcmAppliance,
  UcmApplianceInput,
  UcmApplianceStatus,
  UcmFleetResponse,
} from '@noc/shared';
import { logger } from '../config/logger.js';
import type { CollectorStore } from '../collectors/store.js';
import type { SettingsService } from '../settings/service.js';
import type { TunnelWatchdogService } from '../tunnel-watchdog/service.js';
import { pollUcm } from './client.js';

const FEATURE_ID = 'ucm';

interface PollSettings {
  pollIntervalSeconds: number;
  timeoutSeconds: number;
  maxConcurrentPolls: number;
  retentionSeconds: number;
}

export class UcmNotFoundError extends Error {
  constructor() {
    super('UCM not found');
    this.name = 'UcmNotFoundError';
  }
}

export class UcmService {
  private readonly statuses = new Map<string, UcmApplianceStatus>();
  private readonly pollsInFlight = new Map<string, Promise<UcmApplianceStatus>>();
  private cycleInFlight = false;

  constructor(
    private readonly repo: UcmRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly encryptionKey: Buffer,
    private readonly watchdog: TunnelWatchdogService,
    private readonly store: CollectorStore<UcmApplianceStatus>,
    private readonly services: ServiceControlRepository,
  ) {}

  async init(): Promise<void> {
    const config = await this.readSettings();
    for (const [ucmId, status] of await this.store.hydrate(config.retentionSeconds)) {
      this.statuses.set(ucmId, status);
    }
  }

  stop(): void {
    void this.store.flush().catch((error) => {
      logger.error({ err: error }, 'Failed to flush the UCM collector store');
    });
  }

  async response(): Promise<UcmFleetResponse> {
    await this.refreshStoredStatuses();
    const [records, config, enabled, service, tunnelResponse] = await Promise.all([
      this.repo.list(),
      this.readSettings(),
      this.settings.isEnabled(FEATURE_ID),
      this.services.get(FEATURE_ID),
      this.watchdog.response(),
    ]);
    const appliances = records.map(toWire);
    const statuses = Object.fromEntries(
      records.map((record) => [
        record.id,
        record.enabled
          ? (this.statuses.get(record.id) ?? unknownStatus(record.id))
          : disabledStatus(record.id),
      ]),
    );
    return {
      appliances,
      statuses,
      tunnels: tunnelResponse.tunnels,
      tunnelStatuses: tunnelResponse.statuses,
      poller: {
        running: enabled && Boolean(service?.enabled) && service?.executionMode === 'scheduled',
        executionMode: service?.executionMode ?? 'on_demand',
        intervalSeconds: service?.intervalSeconds ?? config.pollIntervalSeconds,
        lastRunAt: service?.lastFinishedAt ?? null,
        nextRunAt: service?.nextRunAt ?? null,
      },
    };
  }

  async create(input: UcmApplianceInput, actor: string): Promise<UcmAppliance> {
    const now = new Date().toISOString();
    const record: UcmApplianceRecord = {
      id: randomUUID(),
      name: input.name,
      endpoint: input.endpoint,
      apiUsername: input.apiUsername,
      password: input.password ? encryptSecret(input.password, this.encryptionKey) : null,
      branchId: input.branchId ?? null,
      enabled: input.enabled ?? true,
      verifyTls: input.verifyTls ?? true,
      createdAt: now,
      updatedAt: now,
    };
    await this.repo.put(record);
    await this.record('ucm.appliance.create', record, actor);
    return toWire(record);
  }

  async get(id: string): Promise<UcmAppliance | null> {
    const record = await this.repo.get(id);
    return record ? toWire(record) : null;
  }

  async update(id: string, input: UcmApplianceInput, actor: string): Promise<UcmAppliance> {
    const current = await this.requireRecord(id);
    const record: UcmApplianceRecord = {
      ...current,
      name: input.name,
      endpoint: input.endpoint,
      apiUsername: input.apiUsername,
      password: input.password ? encryptSecret(input.password, this.encryptionKey) : current.password,
      branchId: input.branchId === undefined ? current.branchId : input.branchId,
      enabled: input.enabled ?? current.enabled,
      verifyTls: input.verifyTls ?? current.verifyTls,
      updatedAt: new Date().toISOString(),
    };
    await this.repo.put(record);
    await this.record('ucm.appliance.update', record, actor);
    if (!record.enabled) this.statuses.delete(id);
    return toWire(record);
  }

  async delete(id: string, actor: string): Promise<boolean> {
    const record = await this.repo.get(id);
    if (!record) return false;
    const deleted = await this.repo.delete(id);
    if (deleted) {
      this.statuses.delete(id);
      await this.store.forget(id);
      await this.record('ucm.appliance.delete', record, actor);
    }
    return deleted;
  }

  /** The retained sample window for one UCM, oldest first. */
  async history(ucmId: string, windowSeconds?: number): Promise<{
    samples: CollectorSample[];
    retentionSeconds: number;
    intervalSeconds: number;
  }> {
    await this.requireRecord(ucmId);
    const [config, service] = await Promise.all([
      this.readSettings(),
      this.services.get(FEATURE_ID),
    ]);
    const window = Math.min(windowSeconds ?? config.retentionSeconds, config.retentionSeconds);
    return {
      samples: await this.store.series(ucmId, window),
      retentionSeconds: config.retentionSeconds,
      intervalSeconds: service?.intervalSeconds ?? config.pollIntervalSeconds,
    };
  }

  async refreshStoredStatuses(): Promise<void> {
    const config = await this.readSettings();
    const stored = await this.store.hydrate(config.retentionSeconds);
    this.statuses.clear();
    for (const [ucmId, status] of stored) this.statuses.set(ucmId, status);
  }

  async runServiceCycle(): Promise<Record<string, unknown>> {
    if (!(await this.settings.isEnabled(FEATURE_ID))) {
      return { skipped: 'feature disabled', appliances: 0 };
    }
    const config = await this.readSettings();
    if (this.cycleInFlight) return { skipped: 'cycle already running', appliances: 0 };
    this.cycleInFlight = true;
    const started = Date.now();
    let online = 0;
    try {
      const records = (await this.repo.list()).filter((record) => record.enabled);
      await mapLimit(records, config.maxConcurrentPolls, async (record) => {
        try {
          const status = await this.pollOnce(record, config);
          if (status.state === 'online') online += 1;
        } catch (error) {
          logger.warn({ err: error, ucmId: record.id }, 'UCM poll failed');
        }
      });
      return { appliances: records.length, online, durationMs: Date.now() - started };
    } finally {
      this.cycleInFlight = false;
    }
  }

  private async pollRecord(record: UcmApplianceRecord, config: PollSettings): Promise<UcmApplianceStatus> {
    const checkedAt = new Date().toISOString();
    const started = Date.now();
    const previous = this.statuses.get(record.id);
    try {
      if (!record.password) throw new Error('No API password is stored for this UCM');
      const result = await pollUcm(
        {
          id: record.id,
          endpoint: record.endpoint,
          apiUsername: record.apiUsername,
          password: decryptSecret(record.password, this.encryptionKey),
          verifyTls: record.verifyTls,
        },
        config.timeoutSeconds,
      );
      const status: UcmApplianceStatus = {
        ucmId: record.id,
        state: 'online',
        lastCheckedAt: checkedAt,
        lastOnlineAt: checkedAt,
        latencyMs: Date.now() - started,
        model: result.model,
        firmwareVersion: result.firmwareVersion,
        serialNumber: result.serialNumber,
        uptime: result.uptime,
        systemTime: result.systemTime,
        error: null,
        extensions: result.extensions,
        trunks: result.trunks,
      };
      this.statuses.set(record.id, status);
      await this.persist(status, checkedAt, config);
      return status;
    } catch (error) {
      const status: UcmApplianceStatus = {
        ucmId: record.id,
        state: 'offline',
        lastCheckedAt: checkedAt,
        lastOnlineAt: previous?.lastOnlineAt ?? null,
        latencyMs: null,
        model: previous?.model ?? null,
        firmwareVersion: previous?.firmwareVersion ?? null,
        serialNumber: previous?.serialNumber ?? null,
        uptime: previous?.uptime ?? null,
        systemTime: previous?.systemTime ?? null,
        error: error instanceof Error ? error.message : 'UCM poll failed',
        extensions: previous?.extensions ?? [],
        trunks: previous?.trunks ?? [],
      };
      this.statuses.set(record.id, status);
      await this.persist(status, checkedAt, config);
      logger.warn({ err: error, ucmId: record.id }, 'UCM is offline');
      return status;
    }
  }

  /** Collapses concurrent polls of one appliance onto a single request. */
  private pollOnce(record: UcmApplianceRecord, config: PollSettings): Promise<UcmApplianceStatus> {
    const active = this.pollsInFlight.get(record.id);
    if (active) return active;
    const run = this.pollRecord(record, config).finally(() => {
      if (this.pollsInFlight.get(record.id) === run) this.pollsInFlight.delete(record.id);
    });
    this.pollsInFlight.set(record.id, run);
    return run;
  }

  /**
   * How many extensions are actually registered is what an operator watches
   * trend over an hour; the appliance's own details belong to the snapshot.
   * An extension counts as registered when the UCM reported an address for it.
   */
  private async persist(status: UcmApplianceStatus, at: string, config: PollSettings): Promise<void> {
    const sample: CollectorSample = {
      at,
      state: status.state,
      latencyMs: status.latencyMs,
      metrics: {
        extensionsRegistered: status.extensions.filter((extension) => extension.addresses.length > 0).length,
        extensionsTotal: status.extensions.length,
        trunksTotal: status.trunks.length,
      },
    };
    await this.store.record(status.ucmId, at, status, sample, config.retentionSeconds);
  }

  private async requireRecord(id: string): Promise<UcmApplianceRecord> {
    const record = await this.repo.get(id);
    if (!record) throw new UcmNotFoundError();
    return record;
  }

  private async readSettings(): Promise<PollSettings> {
    const config = await this.settings.getConfig(FEATURE_ID);
    const number = (key: string, fallback: number): number => {
      const value = config[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    };
    return {
      pollIntervalSeconds: number('pollIntervalSeconds', 60),
      timeoutSeconds: number('timeoutSeconds', 8),
      maxConcurrentPolls: number('maxConcurrentPolls', 4),
      retentionSeconds: number('retentionSeconds', 3600),
    };
  }

  private async record(action: string, appliance: UcmApplianceRecord, actor: string): Promise<void> {
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action,
      target: appliance.id,
      detail: {
        name: appliance.name,
        endpoint: appliance.endpoint,
        branchId: appliance.branchId,
        verifyTls: appliance.verifyTls,
      },
    });
  }
}

function toWire(record: UcmApplianceRecord): UcmAppliance {
  const { password, ...appliance } = record;
  return { ...appliance, hasPassword: Boolean(password) };
}

function unknownStatus(ucmId: string): UcmApplianceStatus {
  return {
    ucmId,
    state: 'unknown',
    lastCheckedAt: null,
    lastOnlineAt: null,
    latencyMs: null,
    model: null,
    firmwareVersion: null,
    serialNumber: null,
    uptime: null,
    systemTime: null,
    error: null,
    extensions: [],
    trunks: [],
  };
}

function disabledStatus(ucmId: string): UcmApplianceStatus {
  return { ...unknownStatus(ucmId), state: 'disabled' };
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
