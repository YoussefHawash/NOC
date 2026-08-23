import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import type {
  Branch,
  CollectorSample,
  TunnelHistoryBucket,
  TunnelWatchdog,
  VoiceQualityCall,
  ManagedService,
  ManagedServiceStatus,
  ServiceExecutionMode,
  ServiceRun,
  ServiceRunTrigger,
} from '@noc/shared';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import type {
  AuditEntry,
  AuditRepository,
  BranchRepository,
  CollectorRepository,
  CollectorSnapshot,
  SettingsPatch,
  SettingsRepository,
  ServiceControlRepository,
  SnmpDeviceRecord,
  SnmpMibModuleRecord,
  SnmpRepository,
  StoredFeature,
  StoredValue,
  TunnelWatchdogRepository,
  UcmApplianceRecord,
  UcmRepository,
  VoiceQualityRepository,
} from './types.js';
import { normalizeUcmRecord } from './ucm-record.js';

const SERVICE_STATUSES = new Set<ManagedServiceStatus>([
  'idle',
  'running',
  'succeeded',
  'failed',
  'disabled',
  'stale',
]);

function serviceStatus(value: string): ManagedServiceStatus {
  return SERVICE_STATUSES.has(value as ManagedServiceStatus)
    ? (value as ManagedServiceStatus)
    : 'idle';
}

function runTrigger(value: string): ServiceRunTrigger {
  return value === 'manual' ? 'manual' : 'scheduled';
}

function executionMode(value: string): ServiceExecutionMode {
  return value === 'on_demand' ? 'on_demand' : 'scheduled';
}

const BUCKET_MS = 5 * 60 * 1000;

function bucketStart(iso: string): Date {
  const at = new Date(iso).getTime();
  return new Date(Math.floor(at / BUCKET_MS) * BUCKET_MS);
}

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

function fromJson<T>(value: Prisma.JsonValue): T {
  return structuredClone(value) as T;
}

function storedValues(value: Prisma.JsonValue): Record<string, StoredValue> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: Record<string, StoredValue> = {};
  for (const [key, item] of Object.entries(value)) {
    if (item === null || ['string', 'number', 'boolean'].includes(typeof item)) {
      out[key] = item as StoredValue;
    }
  }
  return out;
}

function storedFeature(row: {
  enabled: boolean;
  values: Prisma.JsonValue;
  updatedAt: Date;
  updatedBy: string | null;
}): StoredFeature {
  return {
    enabled: row.enabled,
    values: storedValues(row.values),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

class PostgresSettingsRepository implements SettingsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async getAll(): Promise<Record<string, StoredFeature>> {
    const rows = await this.prisma.settingFeature.findMany();
    return Object.fromEntries(rows.map((row) => [row.id, storedFeature(row)]));
  }

  async get(featureId: string): Promise<StoredFeature | null> {
    const row = await this.prisma.settingFeature.findUnique({ where: { id: featureId } });
    return row ? storedFeature(row) : null;
  }

  async put(featureId: string, patch: SettingsPatch): Promise<StoredFeature> {
    const row = await this.prisma.$transaction(async (tx) => {
      const current = await tx.settingFeature.findUnique({ where: { id: featureId } });
      const values = { ...storedValues(current?.values ?? {}), ...(patch.values ?? {}) };
      return tx.settingFeature.upsert({
        where: { id: featureId },
        create: {
          id: featureId,
          enabled: patch.enabled ?? false,
          values: toJson(values),
          updatedBy: patch.updatedBy ?? null,
        },
        update: {
          enabled: patch.enabled ?? current?.enabled ?? false,
          values: toJson(values),
          updatedBy: patch.updatedBy ?? current?.updatedBy ?? null,
        },
      });
    });
    return storedFeature(row);
  }

  async reset(featureId: string): Promise<void> {
    await this.prisma.settingFeature.deleteMany({ where: { id: featureId } });
  }
}

class PostgresBranchRepository implements BranchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async list(): Promise<Branch[]> {
    const rows = await this.prisma.branchRecord.findMany({ orderBy: { name: 'asc' } });
    return rows.map((row) => fromJson<Branch>(row.data));
  }

  async get(id: string): Promise<Branch | null> {
    const row = await this.prisma.branchRecord.findUnique({ where: { id } });
    return row ? fromJson<Branch>(row.data) : null;
  }

  async put(branch: Branch): Promise<Branch> {
    await this.prisma.branchRecord.upsert({
      where: { id: branch.id },
      create: { id: branch.id, name: branch.name, data: toJson(branch) },
      update: { name: branch.name, data: toJson(branch) },
    });
    return structuredClone(branch);
  }

  async delete(id: string): Promise<boolean> {
    return (await this.prisma.branchRecord.deleteMany({ where: { id } })).count > 0;
  }
}

class PostgresTunnelWatchdogRepository implements TunnelWatchdogRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async listTunnels(): Promise<TunnelWatchdog[]> {
    const rows = await this.prisma.tunnelRecord.findMany({ orderBy: { name: 'asc' } });
    return rows.map((row) => fromJson<TunnelWatchdog>(row.data));
  }

  async getTunnel(id: string): Promise<TunnelWatchdog | null> {
    const row = await this.prisma.tunnelRecord.findUnique({ where: { id } });
    return row ? fromJson<TunnelWatchdog>(row.data) : null;
  }

  async putTunnel(tunnel: TunnelWatchdog): Promise<TunnelWatchdog> {
    await this.prisma.tunnelRecord.upsert({
      where: { id: tunnel.id },
      create: { id: tunnel.id, name: tunnel.name, data: toJson(tunnel) },
      update: { name: tunnel.name, data: toJson(tunnel) },
    });
    return structuredClone(tunnel);
  }

  async deleteTunnel(id: string): Promise<boolean> {
    return this.prisma.$transaction(async (tx) => {
      const deleted = await tx.tunnelRecord.deleteMany({ where: { id } });
      if (deleted.count > 0) {
        await tx.tunnelHistoryBucket.deleteMany({ where: { tunnelId: id } });
      }
      return deleted.count > 0;
    });
  }

  async getHistory(tunnelId: string, since: string): Promise<TunnelHistoryBucket[]> {
    const rows = await this.prisma.tunnelHistoryBucket.findMany({
      where: { tunnelId, startedAt: { gte: new Date(since) } },
      orderBy: { startedAt: 'asc' },
    });
    return rows.map((row) => ({
      startedAt: row.startedAt.toISOString(),
      upChecks: row.upChecks,
      degradedChecks: row.degradedChecks,
      downChecks: row.downChecks,
      unknownChecks: row.unknownChecks,
      latencyTotalMs: row.latencyTotalMs,
      latencyChecks: row.latencyChecks,
      maxLatencyMs: row.maxLatencyMs,
    }));
  }

  async getAllHistory(since: string): Promise<Record<string, TunnelHistoryBucket[]>> {
    const tunnels = await this.listTunnels();
    const entries = await Promise.all(
      tunnels.map(async (tunnel) => [tunnel.id, await this.getHistory(tunnel.id, since)] as const),
    );
    return Object.fromEntries(entries);
  }

  async recordCheck(
    tunnelId: string,
    check: Parameters<TunnelWatchdogRepository['recordCheck']>[1],
    retainSince: string,
  ): Promise<void> {
    const startedAt = bucketStart(check.at);
    const counts = {
      upChecks: check.state === 'up' ? 1 : 0,
      degradedChecks: check.state === 'degraded' ? 1 : 0,
      downChecks: check.state === 'down' ? 1 : 0,
      unknownChecks: check.state === 'unknown' ? 1 : 0,
    };
    const latency = check.latencyMs;

    await this.prisma.$transaction(async (tx) => {
      await tx.tunnelHistoryBucket.deleteMany({
        where: { tunnelId, startedAt: { lt: new Date(retainSince) } },
      });
      await tx.tunnelHistoryBucket.upsert({
        where: { tunnelId_startedAt: { tunnelId, startedAt } },
        create: {
          tunnelId,
          startedAt,
          ...counts,
          latencyTotalMs: latency ?? 0,
          latencyChecks: latency === null ? 0 : 1,
          maxLatencyMs: latency,
        },
        update: {
          upChecks: { increment: counts.upChecks },
          degradedChecks: { increment: counts.degradedChecks },
          downChecks: { increment: counts.downChecks },
          unknownChecks: { increment: counts.unknownChecks },
          latencyTotalMs: { increment: latency ?? 0 },
          latencyChecks: { increment: latency === null ? 0 : 1 },
        },
      });
      if (latency !== null) {
        await tx.$executeRaw`
          UPDATE "tunnel_history_buckets"
          SET "maxLatencyMs" = GREATEST(COALESCE("maxLatencyMs", ${latency}), ${latency})
          WHERE "tunnelId" = ${tunnelId} AND "startedAt" = ${startedAt}
        `;
      }
    });
  }
}

class PostgresUcmRepository implements UcmRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async list(): Promise<UcmApplianceRecord[]> {
    const rows = await this.prisma.ucmApplianceRecord.findMany({ orderBy: { name: 'asc' } });
    return rows.map((row) => normalizeUcmRecord(row.data));
  }

  async get(id: string): Promise<UcmApplianceRecord | null> {
    const row = await this.prisma.ucmApplianceRecord.findUnique({ where: { id } });
    return row ? normalizeUcmRecord(row.data) : null;
  }

  async put(appliance: UcmApplianceRecord): Promise<UcmApplianceRecord> {
    await this.prisma.ucmApplianceRecord.upsert({
      where: { id: appliance.id },
      create: { id: appliance.id, name: appliance.name, data: toJson(appliance) },
      update: { name: appliance.name, data: toJson(appliance) },
    });
    return structuredClone(appliance);
  }

  async delete(id: string): Promise<boolean> {
    return (await this.prisma.ucmApplianceRecord.deleteMany({ where: { id } })).count > 0;
  }
}

class PostgresVoiceQualityRepository implements VoiceQualityRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async list(since: string, until: string): Promise<VoiceQualityCall[]> {
    const rows = await this.prisma.voiceQualityCallRecord.findMany({
      where: { startedAt: { gte: new Date(since), lte: new Date(until) } },
      orderBy: { startedAt: 'desc' },
    });
    return rows.map((row) => fromJson<VoiceQualityCall>(row.data));
  }

  async upsertMany(calls: VoiceQualityCall[]): Promise<number> {
    if (!calls.length) return 0;
    await this.prisma.$transaction(
      calls.map((call) => this.prisma.voiceQualityCallRecord.upsert({
        where: { id: call.id },
        create: { id: call.id, startedAt: new Date(call.startedAt), data: toJson(call) },
        update: { startedAt: new Date(call.startedAt), data: toJson(call) },
      })),
    );
    return calls.length;
  }

  async prune(before: string): Promise<number> {
    return (await this.prisma.voiceQualityCallRecord.deleteMany({
      where: { startedAt: { lt: new Date(before) } },
    })).count;
  }
}

class PostgresSnmpRepository implements SnmpRepository {
  private readonly mibDir: string;

  constructor(
    private readonly prisma: PrismaClient,
    dataDir: string,
  ) {
    this.mibDir = path.join(dataDir, 'mibs');
  }

  async init(): Promise<void> {
    await Promise.all([this.prisma.$connect(), fs.mkdir(this.mibDir, { recursive: true })]);
  }

  mibFilePath(id: string): string {
    return path.join(this.mibDir, `${id}.mib`);
  }

  async listDevices(): Promise<SnmpDeviceRecord[]> {
    const rows = await this.prisma.snmpDeviceRecord.findMany({ orderBy: { name: 'asc' } });
    return rows.map((row) => fromJson<SnmpDeviceRecord>(row.data));
  }

  async getDevice(id: string): Promise<SnmpDeviceRecord | null> {
    const row = await this.prisma.snmpDeviceRecord.findUnique({ where: { id } });
    return row ? fromJson<SnmpDeviceRecord>(row.data) : null;
  }

  async putDevice(device: SnmpDeviceRecord): Promise<SnmpDeviceRecord> {
    await this.prisma.snmpDeviceRecord.upsert({
      where: { id: device.id },
      create: { id: device.id, name: device.name, data: toJson(device) },
      update: { name: device.name, data: toJson(device) },
    });
    return structuredClone(device);
  }

  async deleteDevice(id: string): Promise<boolean> {
    return (await this.prisma.snmpDeviceRecord.deleteMany({ where: { id } })).count > 0;
  }

  async listMibModules(): Promise<SnmpMibModuleRecord[]> {
    const rows = await this.prisma.snmpMibModuleRecord.findMany({ orderBy: { name: 'asc' } });
    return rows.map((row) => fromJson<SnmpMibModuleRecord>(row.data));
  }

  async getMibModule(id: string): Promise<SnmpMibModuleRecord | null> {
    const row = await this.prisma.snmpMibModuleRecord.findUnique({ where: { id } });
    return row ? fromJson<SnmpMibModuleRecord>(row.data) : null;
  }

  async saveMibModule(module: SnmpMibModuleRecord, content: string): Promise<SnmpMibModuleRecord> {
    await fs.writeFile(this.mibFilePath(module.id), content, 'utf8');
    await this.prisma.snmpMibModuleRecord.upsert({
      where: { id: module.id },
      create: {
        id: module.id,
        name: module.name,
        data: toJson(module),
        uploadedAt: new Date(module.uploadedAt),
      },
      update: {
        name: module.name,
        data: toJson(module),
        uploadedAt: new Date(module.uploadedAt),
      },
    });
    return structuredClone(module);
  }

  async deleteMibModule(id: string): Promise<boolean> {
    const deleted = await this.prisma.snmpMibModuleRecord.deleteMany({ where: { id } });
    if (deleted.count > 0) await fs.rm(this.mibFilePath(id), { force: true });
    return deleted.count > 0;
  }
}

/**
 * Deleting expired samples on every write would triple the write load for no
 * operational gain — the window is allowed to run a minute long.
 */
const PRUNE_INTERVAL_MS = 60_000;

function metricsOf(value: Prisma.JsonValue): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const metrics: Record<string, number> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'number' && Number.isFinite(item)) metrics[key] = item;
  }
  return metrics;
}

function toSample(row: { at: Date; state: string; latencyMs: number | null; metrics: Prisma.JsonValue }): CollectorSample {
  return {
    at: row.at.toISOString(),
    state: row.state,
    latencyMs: row.latencyMs,
    metrics: metricsOf(row.metrics),
  };
}

class PostgresCollectorRepository<TSnapshot> implements CollectorRepository<TSnapshot> {
  private lastPrunedAt = 0;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly namespace: string,
  ) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async latestAll(): Promise<CollectorSnapshot<TSnapshot>[]> {
    const rows = await this.prisma.collectorSnapshot.findMany({ where: { namespace: this.namespace } });
    return rows.map((row) => ({
      subjectId: row.subjectId,
      at: row.at.toISOString(),
      snapshot: fromJson<TSnapshot>(row.data),
    }));
  }

  async record(
    entry: CollectorSnapshot<TSnapshot>,
    sample: CollectorSample | null,
    retainSince: string,
  ): Promise<void> {
    const at = new Date(entry.at);
    await this.prisma.collectorSnapshot.upsert({
      where: { namespace_subjectId: { namespace: this.namespace, subjectId: entry.subjectId } },
      create: {
        namespace: this.namespace,
        subjectId: entry.subjectId,
        at,
        data: toJson(entry.snapshot),
      },
      update: { at, data: toJson(entry.snapshot) },
    });

    if (sample) {
      await this.prisma.collectorSample.create({
        data: {
          namespace: this.namespace,
          subjectId: entry.subjectId,
          at: new Date(sample.at),
          state: sample.state,
          latencyMs: sample.latencyMs === null ? null : Math.round(sample.latencyMs),
          metrics: toJson(sample.metrics),
        },
      });
    }

    if (Date.now() - this.lastPrunedAt >= PRUNE_INTERVAL_MS) {
      this.lastPrunedAt = Date.now();
      await this.prisma.collectorSample.deleteMany({
        where: { namespace: this.namespace, at: { lt: new Date(retainSince) } },
      });
    }
  }

  async series(subjectId: string, since: string): Promise<CollectorSample[]> {
    const rows = await this.prisma.collectorSample.findMany({
      where: { namespace: this.namespace, subjectId, at: { gte: new Date(since) } },
      orderBy: { at: 'asc' },
    });
    return rows.map(toSample);
  }

  async allSeries(since: string): Promise<Record<string, CollectorSample[]>> {
    const rows = await this.prisma.collectorSample.findMany({
      where: { namespace: this.namespace, at: { gte: new Date(since) } },
      orderBy: { at: 'asc' },
    });
    const series: Record<string, CollectorSample[]> = {};
    for (const row of rows) (series[row.subjectId] ??= []).push(toSample(row));
    return series;
  }

  async forget(subjectId: string): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.collectorSnapshot.deleteMany({ where: { namespace: this.namespace, subjectId } }),
      this.prisma.collectorSample.deleteMany({ where: { namespace: this.namespace, subjectId } }),
    ]);
  }

  async flush(): Promise<void> {
    // Every write is already durable here; nothing is buffered.
  }
}

function managedService(row: {
  id: string;
  name: string;
  description: string;
  script: string;
  enabled: boolean;
  executionMode: string;
  intervalSeconds: number;
  timeoutSeconds: number;
  status: string;
  lastHeartbeatAt: Date | null;
  lastStartedAt: Date | null;
  lastFinishedAt: Date | null;
  nextRunAt: Date | null;
  lastError: string | null;
  lastResult: Prisma.JsonValue | null;
  updatedAt: Date;
  updatedBy: string | null;
}): ManagedService {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    script: row.script,
    enabled: row.enabled,
    executionMode: executionMode(row.executionMode),
    intervalSeconds: row.intervalSeconds,
    timeoutSeconds: row.timeoutSeconds,
    status: serviceStatus(row.status),
    lastHeartbeatAt: row.lastHeartbeatAt?.toISOString() ?? null,
    lastStartedAt: row.lastStartedAt?.toISOString() ?? null,
    lastFinishedAt: row.lastFinishedAt?.toISOString() ?? null,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    lastError: row.lastError,
    lastResult: row.lastResult === null ? null : fromJson<Record<string, unknown>>(row.lastResult),
    updatedAt: row.updatedAt.toISOString(),
    updatedBy: row.updatedBy,
  };
}

class PostgresServiceControlRepository implements ServiceControlRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async list(): Promise<ManagedService[]> {
    const rows = await this.prisma.serviceDefinition.findMany({ orderBy: { name: 'asc' } });
    return rows.map(managedService);
  }

  async get(id: string): Promise<ManagedService | null> {
    const row = await this.prisma.serviceDefinition.findUnique({ where: { id } });
    return row ? managedService(row) : null;
  }

  async update(
    id: string,
    patch: { enabled?: boolean; executionMode?: ServiceExecutionMode; intervalSeconds?: number },
    actor: string,
  ): Promise<ManagedService | null> {
    const exists = await this.prisma.serviceDefinition.findUnique({ where: { id }, select: { id: true } });
    if (!exists) return null;
    const row = await this.prisma.serviceDefinition.update({
      where: { id },
      data: {
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.executionMode === undefined ? {} : { executionMode: patch.executionMode }),
        ...(patch.intervalSeconds === undefined ? {} : { intervalSeconds: patch.intervalSeconds }),
        ...(patch.executionMode === 'on_demand'
          ? { nextRunAt: null }
          : patch.executionMode === 'scheduled'
            ? { nextRunAt: new Date() }
            : {}),
        updatedBy: actor,
      },
    });
    return managedService(row);
  }

  async requestRun(serviceId: string, actor: string): Promise<string | null> {
    return this.prisma.$transaction(async (tx) => {
      const service = await tx.serviceDefinition.findUnique({ where: { id: serviceId }, select: { id: true } });
      if (!service) return null;
      const pending = await tx.serviceCommand.findFirst({
        where: { serviceId, status: { in: ['pending', 'claimed'] } },
        orderBy: { requestedAt: 'asc' },
      });
      if (pending) return pending.id;
      const command = await tx.serviceCommand.create({
        data: {
          id: randomUUID(),
          serviceId,
          requestedAt: new Date(),
          requestedBy: actor,
          status: 'pending',
        },
      });
      return command.id;
    });
  }

  async listRuns(serviceId: string, limit: number): Promise<ServiceRun[]> {
    const rows = await this.prisma.serviceRunRecord.findMany({
      where: { serviceId },
      orderBy: { startedAt: 'desc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      serviceId: row.serviceId,
      trigger: runTrigger(row.trigger),
      status:
        row.status === 'running' || row.status === 'succeeded' || row.status === 'failed'
          ? row.status
          : 'idle',
      startedAt: row.startedAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      durationMs: row.durationMs,
      result: row.result === null ? null : fromJson<Record<string, unknown>>(row.result),
      error: row.error,
    }));
  }
}

class PostgresAuditRepository implements AuditRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async init(): Promise<void> {
    await this.prisma.$connect();
  }

  async append(entry: AuditEntry): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        at: new Date(entry.at),
        actor: entry.actor,
        action: entry.action,
        target: entry.target,
        ...(entry.detail ? { detail: toJson(entry.detail) } : {}),
      },
    });
  }

  async list(limit = 100): Promise<AuditEntry[]> {
    const rows = await this.prisma.auditLog.findMany({ orderBy: { at: 'desc' }, take: limit });
    return rows.map((row) => ({
      at: row.at.toISOString(),
      actor: row.actor,
      action: row.action,
      target: row.target,
      ...(row.detail !== null
        ? { detail: fromJson<Record<string, unknown>>(row.detail) }
        : {}),
    }));
  }
}

export interface PostgresRepositories {
  settings: SettingsRepository;
  branches: BranchRepository;
  snmp: SnmpRepository;
  watchdog: TunnelWatchdogRepository;
  ucm: UcmRepository;
  voiceQuality: VoiceQualityRepository;
  audit: AuditRepository;
  services: ServiceControlRepository;
  /** One collector store per feature, namespaced by feature id. */
  collector<TSnapshot>(namespace: string): CollectorRepository<TSnapshot>;
  disconnect(): Promise<void>;
}

export function createPostgresRepositories(connectionString: string, dataDir: string): PostgresRepositories {
  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });
  return {
    settings: new PostgresSettingsRepository(prisma),
    branches: new PostgresBranchRepository(prisma),
    snmp: new PostgresSnmpRepository(prisma, dataDir),
    watchdog: new PostgresTunnelWatchdogRepository(prisma),
    ucm: new PostgresUcmRepository(prisma),
    voiceQuality: new PostgresVoiceQualityRepository(prisma),
    audit: new PostgresAuditRepository(prisma),
    services: new PostgresServiceControlRepository(prisma),
    collector: <TSnapshot>(namespace: string) => new PostgresCollectorRepository<TSnapshot>(prisma, namespace),
    disconnect: () => prisma.$disconnect(),
  };
}
