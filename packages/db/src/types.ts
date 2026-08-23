import type {
  Branch,
  CollectorSample,
  SnmpAuthProtocol,
  SnmpDeviceCategory,
  SnmpObject,
  SnmpPrivProtocol,
  SnmpSecurityLevel,
  SnmpVersion,
  TunnelHistoryBucket,
  TunnelHistoryState,
  TunnelWatchdog,
  UcmAppliance,
  VoiceQualityCall,
  ManagedService,
  ServiceExecutionMode,
  ServiceRun,
} from '@noc/shared';

/**
 * Persistence contracts. The server depends on these interfaces only, so the
 * storage engine can change (JSON file -> Postgres -> Timescale) without any
 * feature code changing with it.
 */

export type StoredValue = string | number | boolean | null;

export interface StoredFeature {
  enabled: boolean;
  /** Secret values are stored as ciphertext strings (`enc:v1:...`). */
  values: Record<string, StoredValue>;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface SettingsPatch {
  enabled?: boolean;
  values?: Record<string, StoredValue>;
  updatedBy?: string | null;
}

export interface SettingsRepository {
  /** Called once at boot. Create tables / files here. */
  init(): Promise<void>;
  getAll(): Promise<Record<string, StoredFeature>>;
  get(featureId: string): Promise<StoredFeature | null>;
  /** Merges `patch.values` into the existing values for the feature. */
  put(featureId: string, patch: SettingsPatch): Promise<StoredFeature>;
  reset(featureId: string): Promise<void>;
}

export interface BranchRepository {
  init(): Promise<void>;
  list(): Promise<Branch[]>;
  get(id: string): Promise<Branch | null>;
  put(branch: Branch): Promise<Branch>;
  delete(id: string): Promise<boolean>;
}

export interface TunnelWatchdogRepository {
  init(): Promise<void>;
  listTunnels(): Promise<TunnelWatchdog[]>;
  getTunnel(id: string): Promise<TunnelWatchdog | null>;
  putTunnel(tunnel: TunnelWatchdog): Promise<TunnelWatchdog>;
  deleteTunnel(id: string): Promise<boolean>;
  getHistory(tunnelId: string, since: string): Promise<TunnelHistoryBucket[]>;
  getAllHistory(since: string): Promise<Record<string, TunnelHistoryBucket[]>>;
  recordCheck(
    tunnelId: string,
    check: { at: string; state: TunnelHistoryState; latencyMs: number | null },
    retainSince: string,
  ): Promise<void>;
}

/** Stored UCM record. SNMP credentials are AES-GCM ciphertext, never wire values. */
export interface UcmApplianceRecord extends Omit<UcmAppliance, 'hasCommunity' | 'hasAuthKey' | 'hasPrivKey'> {
  community: string | null;
  authKey: string | null;
  privKey: string | null;
}

export interface UcmRepository {
  init(): Promise<void>;
  list(): Promise<UcmApplianceRecord[]>;
  get(id: string): Promise<UcmApplianceRecord | null>;
  put(appliance: UcmApplianceRecord): Promise<UcmApplianceRecord>;
  delete(id: string): Promise<boolean>;
}

export interface VoiceQualityRepository {
  init(): Promise<void>;
  list(since: string, until: string): Promise<VoiceQualityCall[]>;
  upsertMany(calls: VoiceQualityCall[]): Promise<number>;
  prune(before: string): Promise<number>;
}

/** The most recent poll result for one subject, exactly as the feature stores it. */
export interface CollectorSnapshot<TSnapshot> {
  subjectId: string;
  /** When the poll that produced this snapshot ran. */
  at: string;
  snapshot: TSnapshot;
}

/**
 * The store behind every poller: the latest snapshot per subject plus a rolling
 * window of samples. Pollers write here on their own schedule and the read API
 * serves only from here, so a burst of browser traffic can never turn into a
 * burst of SNMP, ICMP or HTTP against the monitored fleet.
 *
 * Implementations may buffer writes — `record` is called once per subject per
 * cycle, and monitoring data is worth less than the I/O of a durable write per
 * sample. Call `flush` when durability matters (shutdown).
 */
export interface CollectorRepository<TSnapshot> {
  init(): Promise<void>;
  /** Every stored snapshot, used to rehydrate a poller at boot. */
  latestAll(): Promise<CollectorSnapshot<TSnapshot>[]>;
  /**
   * Stores `entry` as the subject's latest snapshot, appends `sample` to its
   * series, and drops samples older than `retainSince`.
   */
  record(
    entry: CollectorSnapshot<TSnapshot>,
    sample: CollectorSample | null,
    retainSince: string,
  ): Promise<void>;
  series(subjectId: string, since: string): Promise<CollectorSample[]>;
  allSeries(since: string): Promise<Record<string, CollectorSample[]>>;
  /** Removes everything stored for a subject that no longer exists. */
  forget(subjectId: string): Promise<void>;
  flush(): Promise<void>;
}

/**
 * A device as it is stored. Credentials are ciphertext here and are decrypted
 * only inside the poller — the wire type (`SnmpDevice`) has no room for them.
 */
export interface SnmpDeviceRecord {
  id: string;
  name: string;
  /** Optional only for records created before device categories were introduced. */
  category?: SnmpDeviceCategory;
  host: string;
  port: number;
  version: SnmpVersion;
  description: string;
  enabled: boolean;
  branchId: string | null;
  securityName: string | null;
  securityLevel: SnmpSecurityLevel | null;
  authProtocol: SnmpAuthProtocol | null;
  privProtocol: SnmpPrivProtocol | null;
  community: string | null;
  authKey: string | null;
  privKey: string | null;
  objects: SnmpObject[];
  createdAt: string;
  updatedAt: string;
}

export interface SnmpMibModuleRecord {
  id: string;
  name: string;
  fileName: string;
  sizeBytes: number;
  uploadedAt: string;
  uploadedBy: string;
}

export interface SnmpRepository {
  init(): Promise<void>;
  listDevices(): Promise<SnmpDeviceRecord[]>;
  getDevice(id: string): Promise<SnmpDeviceRecord | null>;
  putDevice(device: SnmpDeviceRecord): Promise<SnmpDeviceRecord>;
  deleteDevice(id: string): Promise<boolean>;
  listMibModules(): Promise<SnmpMibModuleRecord[]>;
  getMibModule(id: string): Promise<SnmpMibModuleRecord | null>;
  /** Writes the MIB text to disk; the parser can only load modules from a file. */
  saveMibModule(module: SnmpMibModuleRecord, content: string): Promise<SnmpMibModuleRecord>;
  deleteMibModule(id: string): Promise<boolean>;
  mibFilePath(id: string): string;
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  target: string;
  /** Never contains secret values — only the keys that changed. */
  detail?: Record<string, unknown>;
}

export interface AuditRepository {
  init(): Promise<void>;
  append(entry: AuditEntry): Promise<void>;
  list(limit?: number): Promise<AuditEntry[]>;
}

export interface ServiceControlRepository {
  init(): Promise<void>;
  list(): Promise<ManagedService[]>;
  get(id: string): Promise<ManagedService | null>;
  update(
    id: string,
    patch: { enabled?: boolean; executionMode?: ServiceExecutionMode; intervalSeconds?: number },
    actor: string,
  ): Promise<ManagedService | null>;
  requestRun(serviceId: string, actor: string): Promise<string | null>;
  listRuns(serviceId: string, limit: number): Promise<ServiceRun[]>;
}
