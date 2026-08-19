import type {
  Branch,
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

/** Stored UCM record. `password` is AES-GCM ciphertext, never a wire value. */
export interface UcmApplianceRecord extends Omit<UcmAppliance, 'hasPassword'> {
  password: string | null;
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
