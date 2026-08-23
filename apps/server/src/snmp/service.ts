import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import { isIPv4 } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decryptSecret,
  encryptSecret,
  type AuditRepository,
  type SnmpDeviceRecord,
  type SnmpRepository,
} from '@noc/db';
import type {
  CollectorSample,
  SnmpDevice,
  SnmpAgentInstallResult,
  SnmpDeviceInput,
  SnmpDeviceStatus,
  SnmpObject,
  SnmpObjectInput,
  SnmpPollerInfo,
  SnmpReachability,
  SnmpVersion,
} from '@noc/shared';
import { logger } from '../config/logger.js';
import { CollectorStore, numericVarbind } from '../collectors/store.js';
import type { SettingsService } from '../settings/service.js';
import { MibLibrary } from './mib-library.js';
import { pollDevice, probeDevice, type PollOutcome, type ProbeResult, type SnmpTarget } from './client.js';

const FEATURE_ID = 'snmp-monitoring';
const here = path.dirname(fileURLToPath(import.meta.url));
const installerPath = path.resolve(here, '../../../../scripts/install-local-snmp-agent.sh');

interface PollSettings {
  pollIntervalSeconds: number;
  timeoutSeconds: number;
  retries: number;
  maxConcurrentPolls: number;
  failuresBeforeDown: number;
  defaultVersion: SnmpVersion;
  defaultCommunity: string | null;
  walkMaxRows: number;
  retentionSeconds: number;
  manualCollectMinIntervalSeconds: number;
}

interface LocalAgentSettings {
  [key: string]: string | number | boolean | null;
  localAgentListenAddress: string;
  localAgentAllowedSource: string;
  localAgentLocation: string;
  localAgentContact: string;
  localAgentCommunity: string | null;
  allowLocalAgentInstall: boolean;
}

export class SnmpAgentInstallError extends Error {
  constructor(
    readonly code: 'not_allowed' | 'unsupported_host' | 'invalid_config' | 'install_failed' | 'busy',
    message: string,
  ) {
    super(message);
    this.name = 'SnmpAgentInstallError';
  }
}

export class SnmpDeviceNotFoundError extends Error {
  constructor() {
    super('Device not found');
    this.name = 'SnmpDeviceNotFoundError';
  }
}

/** Runs `worker` over `items` with at most `limit` in flight. */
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

/**
 * Everything the SNMP feature knows how to do, behind one object: device
 * inventory, credential handling, the MIB library and the poll loop. Routes
 * hold no state and make no protocol decisions.
 *
 * The poller runs on its own schedule and writes every result to the collector
 * store. Nothing the browser does reaches a device to read a value: `statuses`
 * is the hot copy of what is stored, rehydrated at boot from the retained
 * window, and anything older than that window is dropped rather than replayed
 * as if it were fresh.
 */
export class SnmpService {
  readonly library: MibLibrary;

  private readonly statuses = new Map<string, SnmpDeviceStatus>();
  private readonly pollsInFlight = new Map<string, Promise<SnmpDeviceStatus>>();
  private timer: NodeJS.Timeout | null = null;
  private cycleInFlight = false;
  private lastRunAt: string | null = null;
  private nextRunAt: string | null = null;
  private stopped = false;
  private agentInstallInFlight = false;

  constructor(
    private readonly repo: SnmpRepository,
    private readonly settings: SettingsService,
    private readonly audit: AuditRepository,
    private readonly encryptionKey: Buffer,
    private readonly store: CollectorStore<SnmpDeviceStatus>,
  ) {
    this.library = new MibLibrary(repo);
  }

  async init(): Promise<void> {
    await this.library.init();
    const config = await this.pollSettings();
    for (const [deviceId, status] of await this.store.hydrate(config.retentionSeconds)) {
      this.statuses.set(deviceId, status);
    }
    // First cycle is delayed a little so boot is not competing with the network.
    this.schedule(Math.min(10, config.pollIntervalSeconds));
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.store.flush().catch((error) => {
      logger.error({ err: error }, 'Failed to flush the SNMP collector store');
    });
  }

  /* ---------------------------------------------------------------- */
  /* Devices                                                           */
  /* ---------------------------------------------------------------- */

  async listDevices(): Promise<SnmpDevice[]> {
    return (await this.repo.listDevices()).map(toWire);
  }

  async getDevice(id: string): Promise<SnmpDevice | null> {
    const record = await this.repo.getDevice(id);
    return record ? toWire(record) : null;
  }

  async createDevice(input: SnmpDeviceInput, actor: string): Promise<SnmpDevice> {
    const config = await this.pollSettings();
    const now = new Date().toISOString();
    const record: SnmpDeviceRecord = {
      id: randomUUID(),
      name: input.name,
      category: input.category ?? 'router',
      host: input.host,
      port: input.port ?? 161,
      version: input.version ?? config.defaultVersion,
      description: input.description ?? '',
      enabled: input.enabled ?? true,
      branchId: input.branchId ?? null,
      securityName: input.securityName || null,
      securityLevel: input.securityLevel ?? null,
      authProtocol: input.authProtocol ?? null,
      privProtocol: input.privProtocol ?? null,
      community: this.encryptOrNull(input.community),
      authKey: this.encryptOrNull(input.authKey),
      privKey: this.encryptOrNull(input.privKey),
      objects: [],
      createdAt: now,
      updatedAt: now,
    };

    await this.repo.putDevice(record);
    await this.record('snmp.device.create', record, actor);
    return toWire(record);
  }

  async updateDevice(id: string, input: SnmpDeviceInput, actor: string): Promise<SnmpDevice> {
    const current = await this.requireDevice(id);
    const record: SnmpDeviceRecord = {
      ...current,
      name: input.name,
      category: input.category ?? current.category ?? 'other',
      host: input.host,
      port: input.port ?? current.port,
      version: input.version ?? current.version,
      description: input.description ?? current.description,
      enabled: input.enabled ?? current.enabled,
      branchId: input.branchId === undefined ? current.branchId : input.branchId,
      securityName: input.securityName === undefined ? current.securityName : input.securityName || null,
      securityLevel: input.securityLevel ?? current.securityLevel,
      authProtocol: input.authProtocol ?? current.authProtocol,
      privProtocol: input.privProtocol ?? current.privProtocol,
      // A blank credential means "leave it alone", exactly like a secret setting,
      // so editing a device's name can never silently erase its community string.
      community: this.encryptOrNull(input.community) ?? current.community,
      authKey: this.encryptOrNull(input.authKey) ?? current.authKey,
      privKey: this.encryptOrNull(input.privKey) ?? current.privKey,
      updatedAt: new Date().toISOString(),
    };

    await this.repo.putDevice(record);
    await this.record('snmp.device.update', record, actor);
    return toWire(record);
  }

  async deleteDevice(id: string, actor: string): Promise<boolean> {
    const record = await this.repo.getDevice(id);
    if (!record) return false;
    const deleted = await this.repo.deleteDevice(id);
    if (deleted) {
      this.statuses.delete(id);
      await this.store.forget(id);
      await this.record('snmp.device.delete', record, actor);
    }
    return deleted;
  }

  /**
   * Installs the local Ubuntu snmpd package without sending secrets through a
   * command line. The script receives a fixed, validated payload over stdin and
   * is never invoked through a shell.
   */
  async installLocalAgent(actor: string): Promise<SnmpAgentInstallResult> {
    if (this.agentInstallInFlight) {
      throw new SnmpAgentInstallError('busy', 'An agent installation is already running');
    }

    const config = await this.settings.getConfig<LocalAgentSettings>(FEATURE_ID);
    if (!config.allowLocalAgentInstall) {
      throw new SnmpAgentInstallError(
        'not_allowed',
        'Enable server-side agent installation in SNMP settings, save, then try again',
      );
    }
    if (process.platform !== 'linux') {
      throw new SnmpAgentInstallError(
        'unsupported_host',
        'The automatic installer only runs on the Linux host serving this portal',
      );
    }

    const osRelease = await fs.readFile('/etc/os-release', 'utf8').catch(() => '');
    if (!/^ID=["']?ubuntu["']?$/m.test(osRelease)) {
      throw new SnmpAgentInstallError(
        'unsupported_host',
        'The automatic installer requires Ubuntu; install net-snmp manually on this host',
      );
    }

    const values = this.validateLocalAgentSettings(config);
    const useSudo = typeof process.getuid === 'function' && process.getuid() !== 0;
    const command = useSudo ? 'sudo' : installerPath;
    const args = useSudo ? ['-n', installerPath] : [];
    const payload = `${values.community}\n${values.listenAddress}\n${values.allowedSource}\n${values.location}\n${values.contact}\n`;

    this.agentInstallInFlight = true;
    try {
      const output = await runInstaller(command, args, payload);
      await this.audit.append({
        at: new Date().toISOString(),
        actor,
        action: 'snmp.agent.install',
        target: 'local-host',
        detail: {
          listenAddress: values.listenAddress,
          allowedSource: values.allowedSource,
          location: values.location,
        },
      });
      logger.info({ actor, listenAddress: values.listenAddress }, 'Local SNMP agent installed');
      return {
        ok: true,
        message: output || `SNMP agent is running on ${values.listenAddress}:161`,
      };
    } finally {
      this.agentInstallInFlight = false;
    }
  }

  async addObject(deviceId: string, input: SnmpObjectInput, actor: string): Promise<SnmpDevice> {
    const current = await this.requireDevice(deviceId);
    const object: SnmpObject = {
      id: randomUUID(),
      label: input.label,
      oid: input.oid,
      mode: input.mode ?? 'scalar',
      module: input.module ?? null,
      name: input.name ?? null,
      unit: input.unit ?? null,
      description: input.description ?? null,
    };

    const record: SnmpDeviceRecord = {
      ...current,
      objects: [...current.objects, object],
      updatedAt: new Date().toISOString(),
    };
    await this.repo.putDevice(record);
    await this.audit.append({
      at: record.updatedAt,
      actor,
      action: 'snmp.object.add',
      target: record.id,
      detail: { device: record.name, oid: object.oid, name: object.name },
    });
    return toWire(record);
  }

  async removeObject(deviceId: string, objectId: string, actor: string): Promise<SnmpDevice | null> {
    const current = await this.requireDevice(deviceId);
    const objects = current.objects.filter((object) => object.id !== objectId);
    if (objects.length === current.objects.length) return null;

    const record: SnmpDeviceRecord = { ...current, objects, updatedAt: new Date().toISOString() };
    await this.repo.putDevice(record);
    await this.audit.append({
      at: record.updatedAt,
      actor,
      action: 'snmp.object.remove',
      target: record.id,
      detail: { device: record.name, objectId },
    });

    // Drop the reading too, so the UI cannot show a value for something we
    // are no longer collecting. It has to reach the store as well — the page
    // reads from there, and a restart would otherwise bring the value back.
    const status = this.statuses.get(deviceId);
    if (status) {
      const corrected: SnmpDeviceStatus = {
        ...status,
        readings: status.readings.filter((reading) => reading.objectId !== objectId),
      };
      this.statuses.set(deviceId, corrected);
      const config = await this.pollSettings();
      await this.store.record(
        deviceId,
        corrected.lastPolledAt ?? record.updatedAt,
        corrected,
        null,
        config.retentionSeconds,
      );
    }
    return toWire(record);
  }

  /* ---------------------------------------------------------------- */
  /* Polling                                                           */
  /* ---------------------------------------------------------------- */

  statusFor(deviceId: string): SnmpDeviceStatus {
    return this.statuses.get(deviceId) ?? unknownStatus(deviceId);
  }

  allStatuses(deviceIds: string[]): Record<string, SnmpDeviceStatus> {
    return Object.fromEntries(deviceIds.map((id) => [id, this.statusFor(id)]));
  }

  async pollerInfo(): Promise<SnmpPollerInfo> {
    const enabled = await this.settings.isEnabled(FEATURE_ID);
    const config = await this.pollSettings();
    return {
      running: enabled && !this.stopped,
      intervalSeconds: config.pollIntervalSeconds,
      lastRunAt: this.lastRunAt,
      nextRunAt: enabled ? this.nextRunAt : null,
    };
  }

  /**
   * Runs one collection now instead of waiting for the next cycle — the manual
   * refresh behind the "Collect now" button. Throttled per device and shared
   * with any poll already in flight, so however many operators press it, the
   * device sees at most one extra query.
   */
  async collectNow(deviceId: string): Promise<SnmpDeviceStatus> {
    const record = await this.requireDevice(deviceId);
    const config = await this.pollSettings();
    this.store.claimManualRun(deviceId, config.manualCollectMinIntervalSeconds);
    return this.pollOnce(record, config);
  }

  /** The retained sample window for one device, oldest first. */
  async history(deviceId: string, windowSeconds?: number): Promise<{
    samples: CollectorSample[];
    retentionSeconds: number;
    intervalSeconds: number;
  }> {
    await this.requireDevice(deviceId);
    const config = await this.pollSettings();
    const window = Math.min(windowSeconds ?? config.retentionSeconds, config.retentionSeconds);
    return {
      samples: await this.store.series(deviceId, window),
      retentionSeconds: config.retentionSeconds,
      intervalSeconds: config.pollIntervalSeconds,
    };
  }

  /**
   * Credential and reachability check for the device's "Test" button. This is
   * the other path that reaches a device on demand, so it carries the same
   * throttle — under its own key, so testing credentials is not blocked by a
   * collection that just ran.
   */
  async probe(deviceId: string): Promise<ProbeResult> {
    const record = await this.requireDevice(deviceId);
    const config = await this.pollSettings();
    this.store.claimManualRun(`test:${deviceId}`, config.manualCollectMinIntervalSeconds);
    return probeDevice(this.targetFor(record, config));
  }

  private async pollRecord(record: SnmpDeviceRecord, config: PollSettings): Promise<SnmpDeviceStatus> {
    const outcome = await pollDevice(this.targetFor(record, config), record.objects);
    const status = this.applyOutcome(record.id, outcome, config);
    this.statuses.set(record.id, status);
    const at = status.lastPolledAt ?? new Date().toISOString();
    await this.store.record(record.id, at, status, sampleOf(status, at), config.retentionSeconds);
    return status;
  }

  /** Collapses concurrent polls of one device onto a single request. */
  private pollOnce(record: SnmpDeviceRecord, config: PollSettings): Promise<SnmpDeviceStatus> {
    const active = this.pollsInFlight.get(record.id);
    if (active) return active;
    const run = this.pollRecord(record, config).finally(() => {
      if (this.pollsInFlight.get(record.id) === run) this.pollsInFlight.delete(record.id);
    });
    this.pollsInFlight.set(record.id, run);
    return run;
  }

  private applyOutcome(deviceId: string, outcome: PollOutcome, config: PollSettings): SnmpDeviceStatus {
    const previous = this.statuses.get(deviceId);
    const now = new Date().toISOString();
    const consecutiveFailures = outcome.reachable ? 0 : (previous?.consecutiveFailures ?? 0) + 1;

    let state: SnmpReachability;
    if (outcome.reachable) state = 'ok';
    else if (consecutiveFailures >= config.failuresBeforeDown) state = 'down';
    // Below the threshold we keep reporting what we last knew, but the error is
    // still surfaced — a single dropped UDP packet is not an outage.
    else state = previous?.state ?? 'unknown';

    return {
      deviceId,
      state,
      lastPolledAt: now,
      lastOkAt: outcome.reachable ? now : (previous?.lastOkAt ?? null),
      latencyMs: outcome.latencyMs,
      consecutiveFailures,
      error: outcome.error,
      system: outcome.reachable ? outcome.system : (previous?.system ?? outcome.system),
      readings: outcome.reachable ? outcome.readings : (previous?.readings ?? []),
    };
  }

  private schedule(seconds: number): void {
    if (this.stopped) return;
    this.timer = setTimeout(() => void this.tick(), Math.max(1, seconds) * 1000);
    // Never hold the process open just to run a poll cycle.
    this.timer.unref();
    this.nextRunAt = new Date(Date.now() + seconds * 1000).toISOString();
  }

  private async tick(): Promise<void> {
    this.timer = null;
    let intervalSeconds = 60;
    try {
      const config = await this.pollSettings();
      intervalSeconds = config.pollIntervalSeconds;
      if (await this.settings.isEnabled(FEATURE_ID)) await this.runCycle(config);
    } catch (error) {
      logger.error({ err: error }, 'SNMP poll cycle failed');
    } finally {
      this.schedule(intervalSeconds);
    }
  }

  private async runCycle(config: PollSettings): Promise<void> {
    // A slow fleet must not stack cycles on top of each other.
    if (this.cycleInFlight) {
      logger.warn('SNMP poll cycle still running; skipping this interval');
      return;
    }
    this.cycleInFlight = true;
    const started = Date.now();
    try {
      const devices = (await this.repo.listDevices()).filter((device) => device.enabled);
      await mapLimit(devices, config.maxConcurrentPolls, async (device) => {
        try {
          await this.pollOnce(device, config);
        } catch (error) {
          logger.error({ err: error, deviceId: device.id }, 'SNMP device poll failed');
        }
      });
      this.lastRunAt = new Date().toISOString();
      logger.debug({ devices: devices.length, durationMs: Date.now() - started }, 'SNMP poll cycle complete');
    } finally {
      this.cycleInFlight = false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Internals                                                         */
  /* ---------------------------------------------------------------- */

  private async requireDevice(id: string): Promise<SnmpDeviceRecord> {
    const record = await this.repo.getDevice(id);
    if (!record) throw new SnmpDeviceNotFoundError();
    return record;
  }

  private validateLocalAgentSettings(config: LocalAgentSettings): {
    community: string;
    listenAddress: string;
    allowedSource: string;
    location: string;
    contact: string;
  } {
    const community = config.localAgentCommunity ?? '';
    const listenAddress = config.localAgentListenAddress.trim();
    const allowedSource = config.localAgentAllowedSource.trim();
    const location = config.localAgentLocation.trim();
    const contact = config.localAgentContact.trim();
    const sourceParts = allowedSource.split('/');
    const prefix = sourceParts[1];
    const sourceIsValid =
      sourceParts.length <= 2 &&
      isIPv4(sourceParts[0] ?? '') &&
      (prefix === undefined || (/^\d{1,2}$/.test(prefix) && Number(prefix) <= 32));

    if (!/^[A-Za-z0-9._@-]{8,200}$/.test(community)) {
      throw new SnmpAgentInstallError(
        'invalid_config',
        'Set an agent community of 8–200 letters, numbers, dots, underscores, @ signs, or hyphens',
      );
    }
    if (!isIPv4(listenAddress)) {
      throw new SnmpAgentInstallError('invalid_config', 'Agent listen address must be an IPv4 address');
    }
    if (!sourceIsValid) {
      throw new SnmpAgentInstallError('invalid_config', 'Allowed polling source must be an IPv4 address or CIDR');
    }
    if ([location, contact].some((value) => value.length > 160 || /[\r\n]/.test(value))) {
      throw new SnmpAgentInstallError('invalid_config', 'Agent location and contact must be single-line values');
    }

    return { community, listenAddress, allowedSource, location, contact };
  }

  private targetFor(device: SnmpDeviceRecord, config: PollSettings): SnmpTarget {
    return {
      host: device.host,
      port: device.port,
      version: device.version,
      community: this.decryptOrNull(device.community) ?? config.defaultCommunity,
      securityName: device.securityName,
      securityLevel: device.securityLevel,
      authProtocol: device.authProtocol,
      authKey: this.decryptOrNull(device.authKey),
      privProtocol: device.privProtocol,
      privKey: this.decryptOrNull(device.privKey),
      timeoutMs: config.timeoutSeconds * 1000,
      retries: config.retries,
      walkMaxRows: config.walkMaxRows,
    };
  }

  private async pollSettings(): Promise<PollSettings> {
    const config = await this.settings.getConfig(FEATURE_ID);
    const number = (key: string, fallback: number): number => {
      const value = config[key];
      return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    };
    const text = (key: string): string | null => {
      const value = config[key];
      return typeof value === 'string' && value !== '' ? value : null;
    };
    const version = text('defaultVersion');

    return {
      pollIntervalSeconds: number('pollIntervalSeconds', 60),
      timeoutSeconds: number('timeoutSeconds', 5),
      retries: number('retries', 1),
      maxConcurrentPolls: number('maxConcurrentPolls', 10),
      failuresBeforeDown: number('failuresBeforeDown', 2),
      defaultVersion: version === '1' || version === '2c' || version === '3' ? version : '2c',
      defaultCommunity: text('defaultCommunity'),
      walkMaxRows: number('walkMaxRows', 50),
      retentionSeconds: number('retentionSeconds', 3600),
      manualCollectMinIntervalSeconds: number('manualCollectMinIntervalSeconds', 15),
    };
  }

  private encryptOrNull(value: string | undefined): string | null {
    if (value === undefined || value === '') return null;
    return encryptSecret(value, this.encryptionKey);
  }

  private decryptOrNull(value: string | null): string | null {
    if (!value) return null;
    try {
      return decryptSecret(value, this.encryptionKey);
    } catch (error) {
      // Fail closed: a rotated encryption key must not crash the poller.
      logger.error({ err: error }, 'Failed to decrypt an SNMP credential');
      return null;
    }
  }

  private async record(action: string, device: SnmpDeviceRecord, actor: string): Promise<void> {
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action,
      target: device.id,
      // Never the credentials — the host is what an auditor needs to see.
      detail: { name: device.name, host: device.host, port: device.port, version: device.version },
    });
  }
}

function toWire(record: SnmpDeviceRecord): SnmpDevice {
  return {
    id: record.id,
    name: record.name,
    category: record.category ?? 'other',
    host: record.host,
    port: record.port,
    version: record.version,
    description: record.description,
    enabled: record.enabled,
    branchId: record.branchId,
    securityName: record.securityName,
    securityLevel: record.securityLevel,
    authProtocol: record.authProtocol,
    privProtocol: record.privProtocol,
    hasCommunity: Boolean(record.community),
    hasAuthKey: Boolean(record.authKey),
    hasPrivKey: Boolean(record.privKey),
    objects: record.objects,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function runInstaller(command: string, args: string[], payload: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PATH: process.env.PATH ?? '/usr/sbin:/usr/bin:/sbin:/bin' },
    });
    let stdout = '';
    let stderr = '';
    const append = (current: string, chunk: Buffer) => `${current}${chunk.toString()}`.slice(-32_000);
    child.stdout.on('data', (chunk: Buffer) => { stdout = append(stdout, chunk); });
    child.stderr.on('data', (chunk: Buffer) => { stderr = append(stderr, chunk); });
    // A command that fails before reading stdin may close the pipe first; its
    // process error/exit is the actionable failure, not the resulting EPIPE.
    child.stdin.on('error', () => undefined);

    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      reject(new SnmpAgentInstallError('install_failed', 'Agent installation timed out after 10 minutes'));
    }, 10 * 60 * 1000);

    child.once('error', (error) => {
      clearTimeout(timeout);
      reject(
        new SnmpAgentInstallError(
          'install_failed',
          error.message.includes('ENOENT')
            ? 'The installer could not start. Configure passwordless sudo for the portal service or run the script manually.'
            : `The installer could not start: ${error.message}`,
        ),
      );
    });
    child.once('close', (code) => {
      clearTimeout(timeout);
      if (code === 0) {
        resolve(stdout.trim().split('\n').at(-1) ?? 'SNMP agent installed');
        return;
      }
      reject(
        new SnmpAgentInstallError(
          'install_failed',
          stderr.trim().split('\n').at(-1) || `Agent installer exited with status ${code ?? 'unknown'}`,
        ),
      );
    });
    child.stdin.end(payload);
  });
}

/**
 * The compact per-cycle point behind the charts. Only scalar readings become
 * metrics: a walk is a table, and one number cannot honestly stand for it —
 * those rows stay in the snapshot, which is what the device page renders.
 */
function sampleOf(status: SnmpDeviceStatus, at: string): CollectorSample {
  const metrics: Record<string, number> = {};
  for (const reading of status.readings) {
    if (!reading.ok || reading.mode !== 'scalar') continue;
    const value = numericVarbind(reading.varbinds[0]);
    if (value !== null) metrics[reading.objectId] = value;
  }
  return { at, state: status.state, latencyMs: status.latencyMs, metrics };
}

function unknownStatus(deviceId: string): SnmpDeviceStatus {
  return {
    deviceId,
    state: 'unknown',
    lastPolledAt: null,
    lastOkAt: null,
    latencyMs: null,
    consecutiveFailures: 0,
    error: null,
    system: { descr: null, name: null, location: null, contact: null, uptimeSeconds: null },
    readings: [],
  };
}
