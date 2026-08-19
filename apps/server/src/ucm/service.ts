import { randomUUID } from 'node:crypto';
import {
  decryptSecret,
  encryptSecret,
  type AuditRepository,
  type UcmApplianceRecord,
  type UcmRepository,
} from '@noc/db';
import type {
  UcmAppliance,
  UcmApplianceInput,
  UcmApplianceStatus,
  UcmFleetResponse,
} from '@noc/shared';
import { logger } from '../config/logger.js';
import type { SettingsService } from '../settings/service.js';
import type { TunnelWatchdogService } from '../tunnel-watchdog/service.js';
import { pollUcm } from './client.js';

const FEATURE_ID = 'ucm';

interface PollSettings {
  pollIntervalSeconds: number;
  timeoutSeconds: number;
  maxConcurrentPolls: number;
}

export class UcmNotFoundError extends Error {
  constructor() {
    super('UCM not found');
    this.name = 'UcmNotFoundError';
  }
}

export class UcmService {
  private readonly statuses = new Map<string, UcmApplianceStatus>();
  private timer: NodeJS.Timeout | null = null;
  private cycleInFlight = false;
  private stopped = false;
  private lastRunAt: string | null = null;
  private nextRunAt: string | null = null;

  constructor(
    private readonly repo: UcmRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly encryptionKey: Buffer,
    private readonly watchdog: TunnelWatchdogService,
  ) {}

  async init(): Promise<void> {
    const config = await this.readSettings();
    this.schedule(Math.min(5, config.pollIntervalSeconds));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  async response(): Promise<UcmFleetResponse> {
    const [records, config, running, tunnelResponse] = await Promise.all([
      this.repo.list(),
      this.readSettings(),
      this.settings.isEnabled(FEATURE_ID),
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
        running,
        intervalSeconds: config.pollIntervalSeconds,
        lastRunAt: this.lastRunAt,
        nextRunAt: running ? this.nextRunAt : null,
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
    if (record.enabled) this.pollSoon(record.id, 'Initial UCM poll failed');
    return toWire(record);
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
    else this.pollSoon(id, 'UCM poll after update failed');
    return toWire(record);
  }

  async delete(id: string, actor: string): Promise<boolean> {
    const record = await this.repo.get(id);
    if (!record) return false;
    const deleted = await this.repo.delete(id);
    if (deleted) {
      this.statuses.delete(id);
      await this.record('ucm.appliance.delete', record, actor);
    }
    return deleted;
  }

  async poll(id: string): Promise<UcmApplianceStatus> {
    const record = await this.requireRecord(id);
    if (!record.enabled) return disabledStatus(id);
    return this.pollRecord(record, await this.readSettings());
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
      logger.error({ err: error }, 'UCM fleet cycle failed');
    } finally {
      this.schedule(intervalSeconds);
    }
  }

  private async runCycle(config: PollSettings): Promise<void> {
    if (this.cycleInFlight) return;
    this.cycleInFlight = true;
    try {
      const records = (await this.repo.list()).filter((record) => record.enabled);
      await mapLimit(records, config.maxConcurrentPolls, async (record) => {
        try {
          await this.pollRecord(record, config);
        } catch (error) {
          logger.warn({ err: error, ucmId: record.id }, 'UCM poll failed');
        }
      });
      this.lastRunAt = new Date().toISOString();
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
      logger.warn({ err: error, ucmId: record.id }, 'UCM is offline');
      return status;
    }
  }

  private pollSoon(id: string, message: string): void {
    void this.poll(id).catch((error) => logger.warn({ err: error, ucmId: id }, message));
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
