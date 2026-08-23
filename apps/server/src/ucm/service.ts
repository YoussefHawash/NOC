import { randomUUID } from 'node:crypto';
import {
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
  UcmExtensionSummary,
  UcmExtensionsResponse,
  UcmExtensionsSnapshot,
  UcmFleetResponse,
  UcmPollerInfo,
} from '@noc/shared';
import type { CollectorStore } from '../collectors/store.js';
import type { SettingsService } from '../settings/service.js';
import type { TunnelWatchdogService } from '../tunnel-watchdog/service.js';

const FEATURE_ID = 'ucm';
const EXTENSIONS_FEATURE_ID = 'ucm-extensions';

export class UcmNotFoundError extends Error {
  constructor() {
    super('UCM not found');
    this.name = 'UcmNotFoundError';
  }
}

/** API-side UCM inventory and stored-snapshot reader. Collection lives in Python. */
export class UcmService {
  constructor(
    private readonly repo: UcmRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly encryptionKey: Buffer,
    private readonly watchdog: TunnelWatchdogService,
    private readonly store: CollectorStore<UcmApplianceStatus>,
    private readonly extensionsStore: CollectorStore<UcmExtensionsSnapshot>,
    private readonly services: ServiceControlRepository,
  ) {}

  async response(): Promise<UcmFleetResponse> {
    const [records, statuses, extensionSnapshots, tunnelResponse, poller] = await Promise.all([
      this.repo.list(),
      this.ucmStatuses(),
      this.extensionSnapshots(),
      this.watchdog.response(),
      this.poller(FEATURE_ID, 60),
    ]);
    return {
      appliances: records.map(toWire),
      statuses: Object.fromEntries(records.map((record) => [
        record.id,
        record.enabled ? (statuses.get(record.id) ?? unknownStatus(record.id)) : disabledStatus(record.id),
      ])),
      extensions: Object.fromEntries(records.map((record) => [
        record.id,
        summarizeExtensions(
          record.enabled
            ? (extensionSnapshots.get(record.id) ?? unknownExtensions(record.id))
            : disabledExtensions(record.id),
        ),
      ])),
      tunnels: tunnelResponse.tunnels,
      tunnelStatuses: tunnelResponse.statuses,
      poller,
    };
  }

  async extensionsResponse(): Promise<UcmExtensionsResponse> {
    const [records, snapshots, poller] = await Promise.all([
      this.repo.list(),
      this.extensionSnapshots(),
      this.poller(EXTENSIONS_FEATURE_ID, 1),
    ]);
    return {
      appliances: records.map(toWire),
      snapshots: Object.fromEntries(records.map((record) => [
        record.id,
        record.enabled ? (snapshots.get(record.id) ?? unknownExtensions(record.id)) : disabledExtensions(record.id),
      ])),
      poller,
    };
  }

  async create(input: UcmApplianceInput, actor: string): Promise<UcmAppliance> {
    const now = new Date().toISOString();
    const version = input.version ?? '2c';
    const record: UcmApplianceRecord = {
      id: randomUUID(),
      name: input.name,
      host: input.host,
      port: input.port ?? 161,
      version,
      community: input.community ? encryptSecret(input.community, this.encryptionKey) : null,
      securityName: input.securityName ?? null,
      securityLevel: input.securityLevel ?? (version === '3' ? 'authPriv' : null),
      authProtocol: input.authProtocol ?? (version === '3' ? 'sha' : null),
      authKey: input.authKey ? encryptSecret(input.authKey, this.encryptionKey) : null,
      privProtocol: input.privProtocol ?? (version === '3' ? 'aes' : null),
      privKey: input.privKey ? encryptSecret(input.privKey, this.encryptionKey) : null,
      branchId: input.branchId ?? null,
      enabled: input.enabled ?? true,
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
    const version = input.version ?? current.version;
    const record: UcmApplianceRecord = {
      ...current,
      name: input.name,
      host: input.host,
      port: input.port ?? current.port,
      version,
      community: input.community ? encryptSecret(input.community, this.encryptionKey) : current.community,
      securityName: input.securityName ?? current.securityName,
      securityLevel: input.securityLevel ?? current.securityLevel ?? (version === '3' ? 'authPriv' : null),
      authProtocol: input.authProtocol ?? current.authProtocol ?? (version === '3' ? 'sha' : null),
      authKey: input.authKey ? encryptSecret(input.authKey, this.encryptionKey) : current.authKey,
      privProtocol: input.privProtocol ?? current.privProtocol ?? (version === '3' ? 'aes' : null),
      privKey: input.privKey ? encryptSecret(input.privKey, this.encryptionKey) : current.privKey,
      branchId: input.branchId === undefined ? current.branchId : input.branchId,
      enabled: input.enabled ?? current.enabled,
      updatedAt: new Date().toISOString(),
    };
    await this.repo.put(record);
    await this.record('ucm.appliance.update', record, actor);
    return toWire(record);
  }

  async delete(id: string, actor: string): Promise<boolean> {
    const record = await this.repo.get(id);
    if (!record) return false;
    const deleted = await this.repo.delete(id);
    if (deleted) {
      await Promise.all([this.store.forget(id), this.extensionsStore.forget(id)]);
      await this.record('ucm.appliance.delete', record, actor);
    }
    return deleted;
  }

  async history(ucmId: string, windowSeconds?: number): Promise<{
    samples: CollectorSample[];
    retentionSeconds: number;
    intervalSeconds: number;
  }> {
    await this.requireRecord(ucmId);
    const [config, service] = await Promise.all([
      this.settings.getConfig(FEATURE_ID),
      this.services.get(FEATURE_ID),
    ]);
    const retentionSeconds = finiteNumber(config.retentionSeconds, 3600);
    return {
      samples: await this.store.series(ucmId, Math.min(windowSeconds ?? retentionSeconds, retentionSeconds)),
      retentionSeconds,
      intervalSeconds: service?.intervalSeconds ?? 60,
    };
  }

  private async ucmStatuses(): Promise<Map<string, UcmApplianceStatus>> {
    const config = await this.settings.getConfig(FEATURE_ID);
    return this.store.hydrate(finiteNumber(config.retentionSeconds, 3600));
  }

  private async extensionSnapshots(): Promise<Map<string, UcmExtensionsSnapshot>> {
    const config = await this.settings.getConfig(EXTENSIONS_FEATURE_ID);
    return this.extensionsStore.hydrate(finiteNumber(config.retentionSeconds, 900));
  }

  private async poller(featureId: string, fallbackInterval: number): Promise<UcmPollerInfo> {
    const [enabled, service] = await Promise.all([
      this.settings.isEnabled(featureId),
      this.services.get(featureId),
    ]);
    return {
      running: enabled && Boolean(service?.enabled) && service?.executionMode === 'scheduled',
      executionMode: service?.executionMode ?? 'on_demand',
      intervalSeconds: service?.intervalSeconds ?? fallbackInterval,
      lastRunAt: service?.lastFinishedAt ?? null,
      nextRunAt: service?.nextRunAt ?? null,
    };
  }

  private async requireRecord(id: string): Promise<UcmApplianceRecord> {
    const record = await this.repo.get(id);
    if (!record) throw new UcmNotFoundError();
    return record;
  }

  private async record(action: string, appliance: UcmApplianceRecord, actor: string): Promise<void> {
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action,
      target: appliance.id,
      detail: {
        name: appliance.name,
        host: appliance.host,
        port: appliance.port,
        version: appliance.version,
        branchId: appliance.branchId,
      },
    });
  }
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function toWire(record: UcmApplianceRecord): UcmAppliance {
  const { community, authKey, privKey, ...appliance } = record;
  return {
    ...appliance,
    hasCommunity: Boolean(community),
    hasAuthKey: Boolean(authKey),
    hasPrivKey: Boolean(privKey),
  };
}

const EMPTY_NETWORK = {
  status: null,
  name: null,
  mac: null,
  ipAddress: null,
  subnetMask: null,
  gateway: null,
  connectionType: null,
  primaryDns: null,
  secondaryDns: null,
};

const EMPTY_CALLS = {
  total: null,
  internal: null,
  outbound: null,
  inbound: null,
  answered: null,
  failed: null,
  busy: null,
  unanswered: null,
  concurrent: null,
};

function unknownStatus(ucmId: string): UcmApplianceStatus {
  return {
    ucmId,
    state: 'unknown',
    lastCheckedAt: null,
    lastOnlineAt: null,
    latencyMs: null,
    hostName: null,
    model: null,
    hardwareVersion: null,
    firmwareVersion: null,
    serialNumber: null,
    uptime: null,
    diskUsage: null,
    memoryUsage: null,
    averageCpuLoad: null,
    asteriskStatus: null,
    cpuTopProcesses: null,
    memoryTopProcesses: null,
    calls: EMPTY_CALLS,
    lan: EMPTY_NETWORK,
    wan: EMPTY_NETWORK,
    attacks: [],
    error: null,
    trunks: [],
  };
}

function disabledStatus(ucmId: string): UcmApplianceStatus {
  return { ...unknownStatus(ucmId), state: 'disabled' };
}

function unknownExtensions(ucmId: string): UcmExtensionsSnapshot {
  return {
    ucmId,
    state: 'unknown',
    lastCheckedAt: null,
    latencyMs: null,
    error: null,
    extensions: [],
  };
}

function disabledExtensions(ucmId: string): UcmExtensionsSnapshot {
  return { ...unknownExtensions(ucmId), state: 'disabled' };
}

function summarizeExtensions(snapshot: UcmExtensionsSnapshot): UcmExtensionSummary {
  const count = (state: string): number => snapshot.extensions.filter((extension) => extension.state === state).length;
  return {
    ucmId: snapshot.ucmId,
    state: snapshot.state,
    lastCheckedAt: snapshot.lastCheckedAt,
    total: snapshot.extensions.length,
    registered: snapshot.extensions.filter(
      (extension) => extension.registered === true
        || (extension.registered == null && extension.addresses.length > 0),
    ).length,
    idle: count('idle'),
    inUse: count('in-use') + count('busy'),
    ringing: count('ringing'),
    unavailable: count('unavailable'),
  };
}
