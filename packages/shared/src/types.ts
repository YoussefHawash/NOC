/**
 * Core contracts shared by the API server and the web client.
 * Anything in this file is a promise both sides keep — change it deliberately.
 */

/* ------------------------------------------------------------------ */
/* Identity                                                            */
/* ------------------------------------------------------------------ */

/** Roles are ordered: an `admin` satisfies every `operator` check, and so on. */
export const ROLES = ['viewer', 'operator', 'admin'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_RANK: Record<Role, number> = {
  viewer: 0,
  operator: 1,
  admin: 2,
};

export function hasRole(userRole: Role, required: Role): boolean {
  return ROLE_RANK[userRole] >= ROLE_RANK[required];
}

export interface AuthUser {
  /** Entra object id (`oid`), or a stable synthetic id in dev mode. */
  id: string;
  email: string;
  name: string;
  role: Role;
  /** Raw app roles / groups as they arrived from the identity provider. */
  claims: string[];
  tenantId: string | null;
  /**
   * 'entra' — signed in through Microsoft SSO.
   * 'local' — signed in with the break-glass superadmin from the environment.
   * 'dev'   — AUTH_MODE=dev, everyone is an admin (local development only).
   */
  source: 'entra' | 'local' | 'dev';
}

export interface SessionInfo {
  authenticated: boolean;
  user: AuthUser | null;
  /** How the server is configured right now, so the UI can explain itself. */
  authMode: 'entra' | 'dev';
  /** True when Entra is fully configured and the SSO button should work. */
  ssoConfigured: boolean;
  /** True when a superadmin credential exists in the environment. */
  localLoginEnabled: boolean;
  expiresAt: string | null;
}

export interface LocalLoginRequest {
  email: string;
  password: string;
}

/* ------------------------------------------------------------------ */
/* Settings schema                                                     */
/* ------------------------------------------------------------------ */

export type SettingFieldType =
  | 'text'
  | 'textarea'
  | 'secret'
  | 'url'
  | 'number'
  | 'boolean'
  | 'select'
  | 'image'
  | 'duration'; // seconds, rendered with a unit hint

export interface SettingOption {
  value: string;
  label: string;
}

export interface SettingField {
  key: string;
  label: string;
  type: SettingFieldType;
  description?: string;
  placeholder?: string;
  required?: boolean;
  defaultValue?: string | number | boolean;
  options?: SettingOption[];
  /** Numeric / duration bounds, enforced server-side. */
  min?: number;
  max?: number;
  /** Upload constraints for image fields, enforced by both client and server. */
  accept?: string[];
  maxBytes?: number;
  /** Group fields visually inside a feature's settings card. */
  group?: string;
  /**
   * When set, this environment variable takes precedence over the stored value.
   * Fields that must exist before the app can boot (SSO, session keys) are
   * env-only: they render read-only in the UI with their current status.
   */
  envVar?: string;
  envOnly?: boolean;
}

export type FeatureCategory =
  | 'platform'
  | 'monitoring'
  | 'integrations'
  | 'notifications';

export type NavSection = 'operations' | 'network' | 'inventory' | 'system';

export interface SidebarSection {
  id: string;
  label: string;
}

export interface FeatureNav {
  /** Router path, e.g. `/topology`. */
  path: string;
  label: string;
  icon: IconName;
  /** Lower numbers sort higher in the sidebar. */
  order: number;
  section: NavSection;
  /** Minimum role required to see the nav item. */
  minRole?: Role;
}

export interface FeatureManifest {
  /** Stable kebab-case id. Also the settings namespace — never rename casually. */
  id: string;
  name: string;
  description: string;
  category: FeatureCategory;
  icon: IconName;
  /** Platform features cannot be turned off from the UI. */
  alwaysOn?: boolean;
  enabledByDefault: boolean;
  /** Omit for features that are configuration-only (no page of their own). */
  nav?: FeatureNav;
  settings: SettingField[];
  /** Free-form notes rendered at the top of the feature's settings card. */
  docsUrl?: string;
}

/* ------------------------------------------------------------------ */
/* Settings wire format                                                */
/* ------------------------------------------------------------------ */

export type SettingValue = string | number | boolean | null;

/** Secrets never leave the server. The client only learns whether one is set. */
export interface SecretPlaceholder {
  __secret: true;
  isSet: boolean;
}

export type SettingValueOut = SettingValue | SecretPlaceholder;

export interface FeatureState {
  id: string;
  enabled: boolean;
  /** True when every required field resolves to a value. */
  configured: boolean;
  /** Keys currently supplied by the environment (read-only in the UI). */
  lockedKeys: string[];
  values: Record<string, SettingValueOut>;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface FeaturesResponse {
  features: FeatureManifest[];
  state: Record<string, FeatureState>;
  layout: SidebarLayout;
  /** Feature ids with a server-side connection probe registered. */
  testable: string[];
}

/** User-managed ordering and section assignment for sidebar links. */
export interface SidebarLayout {
  sections: SidebarSection[];
  featureOrder: string[];
  featureSections: Record<string, string>;
}

export type UpdateSidebarLayoutRequest = SidebarLayout;

export interface UpdateSettingsRequest {
  values: Record<string, SettingValue>;
  enabled?: boolean;
}

/* ------------------------------------------------------------------ */
/* Isolated services                                                   */
/* ------------------------------------------------------------------ */

export type ManagedServiceStatus =
  | 'idle'
  | 'running'
  | 'succeeded'
  | 'failed'
  | 'disabled'
  | 'stale';

export type ServiceRunTrigger = 'scheduled' | 'manual';
export type ServiceExecutionMode = 'scheduled' | 'on_demand';

/** Runtime state written by the isolated Python service runner. */
export interface ManagedService {
  id: string;
  name: string;
  description: string;
  script: string;
  enabled: boolean;
  executionMode: ServiceExecutionMode;
  intervalSeconds: number;
  timeoutSeconds: number;
  status: ManagedServiceStatus;
  lastHeartbeatAt: string | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  nextRunAt: string | null;
  lastError: string | null;
  /** Service-specific summary. Raw credentials and secrets are never stored here. */
  lastResult: Record<string, unknown> | null;
  updatedAt: string;
  updatedBy: string | null;
}

export interface ServiceRun {
  id: string;
  serviceId: string;
  trigger: ServiceRunTrigger;
  status: Exclude<ManagedServiceStatus, 'disabled' | 'stale'>;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  result: Record<string, unknown> | null;
  error: string | null;
}

export interface ServicesResponse {
  services: ManagedService[];
  runnerStaleAfterSeconds: number;
}

export interface UpdateServiceRequest {
  enabled?: boolean;
  executionMode?: ServiceExecutionMode;
  intervalSeconds?: number;
}

/* ------------------------------------------------------------------ */
/* Branch inventory                                                    */
/* ------------------------------------------------------------------ */

export interface Branch {
  id: string;
  name: string;
  code: string;
  location: string;
  createdAt: string;
  updatedAt: string;
}

export interface BranchInput {
  name: string;
  code?: string;
  location?: string;
}

export interface BranchesResponse {
  branches: Branch[];
  source: 'manual' | 'api' | 'unconfigured';
}

/* ------------------------------------------------------------------ */
/* Voice quality                                                       */
/* ------------------------------------------------------------------ */

export type VoiceCallDirection = 'inbound' | 'outbound' | 'internal' | 'unknown';
export type VoiceCallDisposition = 'answered' | 'missed' | 'busy' | 'failed' | 'unknown';
export type VoiceQualityGrade = 'excellent' | 'good' | 'fair' | 'poor' | 'unrated';

/** One completed call and the media measurements reported by its source. */
export interface VoiceQualityCall {
  id: string;
  externalId: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number;
  direction: VoiceCallDirection;
  disposition: VoiceCallDisposition;
  caller: string;
  callee: string;
  branchId: string | null;
  ucmId: string | null;
  codec: string | null;
  mosLq: number | null;
  jitterMs: number | null;
  packetLossPercent: number | null;
  latencyMs: number | null;
  grade: VoiceQualityGrade;
  source: string;
  receivedAt: string;
}

export interface VoiceQualityCallInput {
  id?: string;
  externalId?: string | null;
  startedAt: string;
  endedAt?: string | null;
  durationSeconds: number;
  direction?: VoiceCallDirection;
  disposition?: VoiceCallDisposition;
  caller: string;
  callee: string;
  branchId?: string | null;
  ucmId?: string | null;
  codec?: string | null;
  mosLq?: number | null;
  jitterMs?: number | null;
  packetLossPercent?: number | null;
  latencyMs?: number | null;
  source?: string;
}

export interface VoiceQualityTrendPoint {
  startedAt: string;
  averageMos: number | null;
  ratedCalls: number;
  totalCalls: number;
}

export interface VoiceQualitySummary {
  totalCalls: number;
  ratedCalls: number;
  averageMos: number | null;
  poorCalls: number;
  unratedCalls: number;
  distribution: Record<VoiceQualityGrade, number>;
  codecs: Array<{ codec: string; calls: number; averageMos: number | null }>;
  branches: Array<{ branchId: string | null; calls: number; averageMos: number | null }>;
  trend: VoiceQualityTrendPoint[];
  worstCalls: VoiceQualityCall[];
}

export interface VoiceQualityResponse {
  calls: VoiceQualityCall[];
  summary: VoiceQualitySummary;
  total: number;
  page: number;
  pageSize: number;
  thresholds: { poor: number; fair: number; good: number };
}

/* ------------------------------------------------------------------ */
/* Collectors                                                          */
/* ------------------------------------------------------------------ */

/**
 * One point in a collector's high-resolution series.
 *
 * Deliberately small. The browser never triggers a collection to read a value:
 * every poller writes its result here on its own schedule and the read API
 * serves what is stored, so this shape is written once per subject per cycle
 * and must stay cheap to persist.
 */
export interface CollectorSample {
  at: string;
  /** The feature's own reachability state, e.g. `ok`, `down`, `up`, `online`. */
  state: string;
  latencyMs: number | null;
  /**
   * Numeric metrics keyed by a stable id — an SNMP object id, a probe id.
   * Non-numeric readings are not sampled; they live in the latest snapshot.
   */
  metrics: Record<string, number>;
}

/** The stored series for one subject, oldest sample first. */
export interface CollectorSeriesResponse {
  subjectId: string;
  samples: CollectorSample[];
  /** How long samples are kept, so the UI can label the window honestly. */
  retentionSeconds: number;
  /** The collector's cycle interval — the expected gap between samples. */
  intervalSeconds: number;
}

/* ------------------------------------------------------------------ */
/* Tunnel watchdog                                                     */
/* ------------------------------------------------------------------ */

export type TunnelWatchdogState = 'up' | 'degraded' | 'down' | 'unknown' | 'paused';
export type TunnelHistoryState = Exclude<TunnelWatchdogState, 'paused'>;
export type TunnelProbeProtocol = 'icmp' | 'tcp';

export interface TunnelProbe {
  id: string;
  name: string;
  target: string;
  protocol: TunnelProbeProtocol;
  port: number | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TunnelProbeInput {
  name: string;
  target: string;
  protocol: TunnelProbeProtocol;
  port?: number | null;
  enabled?: boolean;
}

export interface TunnelWatchdog {
  id: string;
  name: string;
  firewallIp: string;
  branchId: string | null;
  enabled: boolean;
  probes: TunnelProbe[];
  createdAt: string;
  updatedAt: string;
}

export interface TunnelWatchdogInput {
  name: string;
  firewallIp: string;
  branchId?: string | null;
  enabled?: boolean;
}

/** Five-minute rollup retained by the server for availability history. */
export interface TunnelHistoryBucket {
  startedAt: string;
  upChecks: number;
  degradedChecks: number;
  downChecks: number;
  unknownChecks: number;
  latencyTotalMs: number;
  latencyChecks: number;
  maxLatencyMs: number | null;
}

export interface TunnelWatchdogStatus {
  tunnelId: string;
  state: TunnelWatchdogState;
  lastCheckedAt: string | null;
  lastUpAt: string | null;
  latencyMs: number | null;
  consecutiveFailures: number;
  since: string | null;
  error: string | null;
}

export interface TunnelProbeStatus {
  tunnelId: string;
  probeId: string;
  state: TunnelWatchdogState;
  lastCheckedAt: string | null;
  lastUpAt: string | null;
  latencyMs: number | null;
  consecutiveFailures: number;
  since: string | null;
  error: string | null;
}

export interface TunnelWatchdogPollerInfo {
  running: boolean;
  executionMode: ServiceExecutionMode;
  intervalSeconds: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

export interface TunnelWatchdogResponse {
  tunnels: TunnelWatchdog[];
  /** Aggregated firewall + downstream probe state for each tunnel. */
  statuses: Record<string, TunnelWatchdogStatus>;
  gatewayStatuses: Record<string, TunnelWatchdogStatus>;
  probeStatuses: Record<string, TunnelProbeStatus>;
  history: Record<string, TunnelHistoryBucket[]>;
  poller: TunnelWatchdogPollerInfo;
}

/* ------------------------------------------------------------------ */
/* UCM fleet                                                          */
/* ------------------------------------------------------------------ */

export type UcmReachability = 'online' | 'offline' | 'unknown' | 'disabled';
export type UcmExtensionState = 'idle' | 'in-use' | 'busy' | 'ringing' | 'unavailable' | 'unknown';

/** A configured Grandstream UCM as the browser sees it. SNMP secrets never leave the server. */
export interface UcmAppliance {
  id: string;
  name: string;
  host: string;
  port: number;
  version: SnmpVersion;
  branchId: string | null;
  enabled: boolean;
  securityName: string | null;
  securityLevel: SnmpSecurityLevel | null;
  authProtocol: SnmpAuthProtocol | null;
  privProtocol: SnmpPrivProtocol | null;
  hasCommunity: boolean;
  hasAuthKey: boolean;
  hasPrivKey: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UcmApplianceInput {
  name: string;
  host: string;
  port?: number;
  version?: SnmpVersion;
  /** Blank on edit keeps the stored encrypted credential. */
  community?: string;
  securityName?: string;
  securityLevel?: SnmpSecurityLevel;
  authProtocol?: SnmpAuthProtocol;
  authKey?: string;
  privProtocol?: SnmpPrivProtocol;
  privKey?: string;
  branchId?: string | null;
  enabled?: boolean;
}

export interface UcmExtension {
  ucmId: string;
  extension: string;
  /** Grandstream's SNMP MIB does not expose the configured full name. */
  name: string | null;
  accountType: string;
  state: UcmExtensionState;
  registered: boolean | null;
  port: string | null;
  voicemail: string | null;
  /** Reserved for a future control-plane adapter; SNMP does not expose registration addresses. */
  addresses: string[];
}

export interface UcmTrunk {
  ucmId: string;
  id: string;
  name: string;
  host: string | null;
  type: string;
  port: string | null;
  status: string | null;
  username: string | null;
}

export interface UcmCallStatistics {
  total: number | null;
  internal: number | null;
  outbound: number | null;
  inbound: number | null;
  answered: number | null;
  failed: number | null;
  busy: number | null;
  unanswered: number | null;
  concurrent: number | null;
}

export interface UcmNetworkInterface {
  status: string | null;
  name: string | null;
  mac: string | null;
  ipAddress: string | null;
  subnetMask: string | null;
  gateway: string | null;
  connectionType: string | null;
  primaryDns: string | null;
  secondaryDns: string | null;
}

export interface UcmSecurityAttack {
  id: string;
  at: string | null;
  port: string | null;
  ipAddress: string | null;
  protocol: string | null;
}

/**
 * Appliance reachability and identity, written by the `ucm` service.
 *
 * Extensions are deliberately absent: they change on every call and are
 * collected on their own, much faster cycle. Carrying them here would tie the
 * live call view to the slow appliance cycle.
 */
export interface UcmApplianceStatus {
  ucmId: string;
  state: UcmReachability;
  lastCheckedAt: string | null;
  lastOnlineAt: string | null;
  latencyMs: number | null;
  hostName: string | null;
  model: string | null;
  hardwareVersion: string | null;
  firmwareVersion: string | null;
  serialNumber: string | null;
  uptime: string | null;
  diskUsage: string | null;
  memoryUsage: string | null;
  averageCpuLoad: string | null;
  asteriskStatus: string | null;
  cpuTopProcesses: string | null;
  memoryTopProcesses: string | null;
  calls: UcmCallStatistics;
  lan: UcmNetworkInterface;
  wan: UcmNetworkInterface;
  attacks: UcmSecurityAttack[];
  error: string | null;
  trunks: UcmTrunk[];
}

/** One UCM's extension estate, written by the `ucm-extensions` service. */
export interface UcmExtensionsSnapshot {
  ucmId: string;
  state: UcmReachability;
  lastCheckedAt: string | null;
  latencyMs: number | null;
  error: string | null;
  extensions: UcmExtension[];
}

/**
 * Counts only. The fleet page shows the size and shape of an estate without
 * carrying every extension of every UCM on the appliance cycle.
 */
export interface UcmExtensionSummary {
  ucmId: string;
  state: UcmReachability;
  lastCheckedAt: string | null;
  total: number;
  registered: number;
  idle: number;
  inUse: number;
  ringing: number;
  unavailable: number;
}

export interface UcmPollerInfo {
  running: boolean;
  executionMode: ServiceExecutionMode;
  intervalSeconds: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

export interface UcmFleetResponse {
  appliances: UcmAppliance[];
  statuses: Record<string, UcmApplianceStatus>;
  /** Extension totals per UCM, summarised from the `ucm-extensions` collector. */
  extensions: Record<string, UcmExtensionSummary>;
  /** Network tunnels from Tunnel Watchdog, grouped onto a UCM through their shared branch. */
  tunnels: TunnelWatchdog[];
  tunnelStatuses: Record<string, TunnelWatchdogStatus>;
  poller: UcmPollerInfo;
}

/** The live register: every extension of every UCM, on its own fast cycle. */
export interface UcmExtensionsResponse {
  appliances: UcmAppliance[];
  snapshots: Record<string, UcmExtensionsSnapshot>;
  poller: UcmPollerInfo;
}

/* ------------------------------------------------------------------ */
/* SNMP monitoring                                                     */
/* ------------------------------------------------------------------ */

export const SNMP_VERSIONS = ['1', '2c', '3'] as const;
export type SnmpVersion = (typeof SNMP_VERSIONS)[number];

export const SNMP_SECURITY_LEVELS = ['noAuthNoPriv', 'authNoPriv', 'authPriv'] as const;
export type SnmpSecurityLevel = (typeof SNMP_SECURITY_LEVELS)[number];

export const SNMP_AUTH_PROTOCOLS = ['md5', 'sha', 'sha224', 'sha256', 'sha384', 'sha512'] as const;
export type SnmpAuthProtocol = (typeof SNMP_AUTH_PROTOCOLS)[number];

export const SNMP_PRIV_PROTOCOLS = ['des', 'aes', 'aes256b', 'aes256r'] as const;
export type SnmpPrivProtocol = (typeof SNMP_PRIV_PROTOCOLS)[number];

export const SNMP_DEVICE_CATEGORIES = [
  'router',
  'switch',
  'firewall',
  'server',
  'access-point',
  'gateway',
  'other',
] as const;
export type SnmpDeviceCategory = (typeof SNMP_DEVICE_CATEGORIES)[number];

/** `scalar` is a single GET (`.0` appended when needed); `walk` walks a subtree. */
export type SnmpObjectMode = 'scalar' | 'walk';

/** One MIB object a device is polled for. */
export interface SnmpObject {
  id: string;
  label: string;
  oid: string;
  mode: SnmpObjectMode;
  /** MIB module this came from, when it was picked from the library. */
  module: string | null;
  /** MIB object name, e.g. `sysUpTime`. Null for a hand-entered OID. */
  name: string | null;
  unit: string | null;
  description: string | null;
}

export interface SnmpObjectInput {
  label: string;
  oid: string;
  mode?: SnmpObjectMode;
  module?: string | null;
  name?: string | null;
  unit?: string | null;
  description?: string | null;
}

/**
 * A device as the browser sees it. Credentials are never included — only
 * whether one is stored, exactly like a `secret` setting field.
 */
export interface SnmpDevice {
  id: string;
  name: string;
  category: SnmpDeviceCategory;
  host: string;
  port: number;
  version: SnmpVersion;
  description: string;
  enabled: boolean;
  /** Optional link to a branch in the inventory. */
  branchId: string | null;
  securityName: string | null;
  securityLevel: SnmpSecurityLevel | null;
  authProtocol: SnmpAuthProtocol | null;
  privProtocol: SnmpPrivProtocol | null;
  hasCommunity: boolean;
  hasAuthKey: boolean;
  hasPrivKey: boolean;
  objects: SnmpObject[];
  createdAt: string;
  updatedAt: string;
}

export interface SnmpDeviceInput {
  name: string;
  category?: SnmpDeviceCategory;
  host: string;
  port?: number;
  version?: SnmpVersion;
  description?: string;
  enabled?: boolean;
  branchId?: string | null;
  /** Blank means "keep what is stored" so an edit can never wipe a credential. */
  community?: string;
  securityName?: string;
  securityLevel?: SnmpSecurityLevel;
  authProtocol?: SnmpAuthProtocol;
  authKey?: string;
  privProtocol?: SnmpPrivProtocol;
  privKey?: string;
}

export type SnmpReachability = 'ok' | 'down' | 'unknown';

export interface SnmpVarbind {
  oid: string;
  /** Rendered for display: counters arrive as strings so 64-bit values survive. */
  value: string | number | null;
  type: string;
}

export interface SnmpReading {
  objectId: string;
  label: string;
  oid: string;
  mode: SnmpObjectMode;
  unit: string | null;
  ok: boolean;
  error: string | null;
  varbinds: SnmpVarbind[];
}

export interface SnmpSystemInfo {
  descr: string | null;
  name: string | null;
  location: string | null;
  contact: string | null;
  uptimeSeconds: number | null;
}

export interface SnmpDeviceStatus {
  deviceId: string;
  state: SnmpReachability;
  lastPolledAt: string | null;
  lastOkAt: string | null;
  latencyMs: number | null;
  consecutiveFailures: number;
  error: string | null;
  system: SnmpSystemInfo;
  readings: SnmpReading[];
}

export interface SnmpPollerInfo {
  /** False when the feature is disabled — the UI says so rather than looking healthy. */
  running: boolean;
  executionMode: ServiceExecutionMode;
  intervalSeconds: number;
  lastRunAt: string | null;
  nextRunAt: string | null;
}

export interface SnmpDevicesResponse {
  devices: SnmpDevice[];
  statuses: Record<string, SnmpDeviceStatus>;
  poller: SnmpPollerInfo;
}

export interface SnmpDeviceDetailResponse {
  device: SnmpDevice;
  status: SnmpDeviceStatus;
  /** So the page can read on the collector's cadence and date what it shows. */
  poller: SnmpPollerInfo;
}

export interface SnmpAgentInstallResult {
  ok: true;
  message: string;
}

export interface SnmpMibModule {
  id: string;
  /** MIB module name as declared in the file, e.g. `IF-MIB`. */
  name: string;
  fileName: string;
  objectCount: number;
  sizeBytes: number;
  uploadedAt: string | null;
  uploadedBy: string | null;
  /** Shipped with the portal; cannot be deleted. */
  builtIn: boolean;
  /** Modules this MIB imports that are not loaded — its objects may be incomplete. */
  unresolvedImports: string[];
}

export interface SnmpMibObjectDefinition {
  module: string;
  name: string;
  oid: string;
  syntax: string | null;
  access: string | null;
  description: string | null;
  mode: SnmpObjectMode;
}

export interface SnmpMibUploadRequest {
  fileName: string;
  /** Raw text of the .mib / .txt file. */
  content: string;
}

/* ------------------------------------------------------------------ */
/* Diagnostics                                                         */
/* ------------------------------------------------------------------ */

export interface PingRequest {
  host: string;
}

export interface PingLatency {
  min: number;
  average: number;
  max: number;
}

export type PingStatus = 'reachable' | 'degraded' | 'unreachable' | 'unresolved';

export interface PingResult {
  host: string;
  address: string | null;
  reachable: boolean;
  status: PingStatus;
  transmitted: number;
  received: number;
  packetLossPercent: number;
  latencyMs: PingLatency | null;
  durationMs: number;
  message: string;
}

export interface PortCheckRequest {
  host: string;
  port: number;
}

export type PortCheckStatus =
  | 'open'
  | 'refused'
  | 'timeout'
  | 'unresolved'
  | 'unreachable'
  | 'error';

export interface PortCheckResult {
  host: string;
  address: string | null;
  port: number;
  open: boolean;
  status: PortCheckStatus;
  latencyMs: number | null;
  durationMs: number;
  message: string;
}

export interface ApiError {
  error: string;
  message: string;
  /** Field-level validation problems, keyed by setting key. */
  details?: Record<string, string>;
}

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

/**
 * Icon names are resolved by the web app's central icon registry. Most map to
 * `lucide-react`; branded product marks can be registered there as well.
 */
export const ICON_NAMES = [
  'LayoutDashboard',
  'Building2',
  'Router',
  'TriangleAlert',
  'Network',
  'FileChartColumn',
  'Settings',
  'Users',
  'Plug',
  'Bell',
  'ShieldCheck',
  'Activity',
  'Database',
  'Globe',
  'KeyRound',
  'Microsoft',
  'Webhook',
  'Wrench',
  'PhoneCall',
] as const;

export type IconName = (typeof ICON_NAMES)[number];
