import type {
  ApiError,
  Branch,
  BranchInput,
  BranchesResponse,
  CollectorSeriesResponse,
  SidebarLayout,
  FeatureState,
  FeaturesResponse,
  PingResult,
  PortCheckResult,
  SessionInfo,
  ServicesResponse,
  ServiceRun,
  ManagedService,
  UpdateServiceRequest,
  SettingValue,
  SnmpDevice,
  SnmpAgentInstallResult,
  SnmpDeviceDetailResponse,
  SnmpDeviceInput,
  SnmpDeviceStatus,
  SnmpDevicesResponse,
  SnmpMibModule,
  SnmpMibObjectDefinition,
  SnmpObjectInput,
  SnmpSystemInfo,
  TunnelWatchdog,
  TunnelWatchdogInput,
  TunnelProbe,
  TunnelProbeInput,
  TunnelWatchdogResponse,
  TunnelWatchdogStatus,
  UcmAppliance,
  UcmApplianceInput,
  UcmApplianceStatus,
  UcmFleetResponse,
  VoiceQualityResponse,
} from '@noc/shared';

/**
 * Thin typed wrapper over fetch. Everything is same-origin (`/api/...`) — the
 * Vite dev server proxies to the API — so the session cookie travels with every
 * request and no token handling is needed in the browser.
 */

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiError,
  ) {
    super(body.message || `Request failed with ${status}`);
    this.name = 'ApiRequestError';
  }

  /** Field-level validation messages, keyed by setting key. */
  get details(): Record<string, string> {
    return this.body.details ?? {};
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    credentials: 'include',
    headers: init?.body ? { 'content-type': 'application/json' } : undefined,
    ...init,
  });

  if (!res.ok) {
    let body: ApiError = { error: 'unknown', message: res.statusText };
    try {
      body = (await res.json()) as ApiError;
    } catch {
      /* non-JSON error body — keep the status text */
    }
    throw new ApiRequestError(res.status, body);
  }

  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export const api = {
  session: () => request<SessionInfo>('/auth/session'),

  localLogin: (email: string, password: string) =>
    request<{ ok: true }>('/auth/login/local', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  logout: () => request<{ ok: true; logoutUrl: string }>('/auth/logout', { method: 'POST' }),

  features: () => request<FeaturesResponse>('/settings/features'),

  services: () => request<ServicesResponse>('/services'),

  updateService: (id: string, payload: UpdateServiceRequest) =>
    request<{ service: ManagedService }>(`/services/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  runService: (id: string) =>
    request<{ commandId: string; message: string }>(`/services/${id}/run`, { method: 'POST' }),

  serviceRuns: (id: string, limit = 20) =>
    request<{ runs: ServiceRun[] }>(`/services/${id}/runs?limit=${limit}`),

  updateFeature: (id: string, payload: { values?: Record<string, SettingValue>; enabled?: boolean }) =>
    request<{ state: FeatureState }>(`/settings/features/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  updateSidebarLayout: (layout: SidebarLayout) =>
    request<{ layout: SidebarLayout }>('/settings/layout', {
      method: 'PUT',
      body: JSON.stringify(layout),
    }),

  resetFeature: (id: string) =>
    request<{ state: FeatureState }>(`/settings/features/${id}/reset`, { method: 'POST' }),

  testFeature: (id: string) =>
    request<{ ok: boolean; message: string }>(`/settings/features/${id}/test`, { method: 'POST' }),

  branches: () => request<BranchesResponse>('/branches'),

  createBranch: (input: BranchInput) =>
    request<{ branch: Branch }>('/branches', { method: 'POST', body: JSON.stringify(input) }),

  updateBranch: (id: string, input: BranchInput) =>
    request<{ branch: Branch }>(`/branches/${id}`, { method: 'PUT', body: JSON.stringify(input) }),

  deleteBranch: (id: string) => request<void>(`/branches/${id}`, { method: 'DELETE' }),

  tunnelWatchdog: () => request<TunnelWatchdogResponse>('/tunnel-watchdog'),

  createTunnel: (input: TunnelWatchdogInput) =>
    request<{ tunnel: TunnelWatchdog }>('/tunnel-watchdog/tunnels', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateTunnel: (id: string, input: TunnelWatchdogInput) =>
    request<{ tunnel: TunnelWatchdog }>(`/tunnel-watchdog/tunnels/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteTunnel: (id: string) =>
    request<void>(`/tunnel-watchdog/tunnels/${id}`, { method: 'DELETE' }),

  /** Asks the server to run this tunnel's checks now. Throttled server-side. */
  collectTunnel: (id: string) =>
    request<{ status: TunnelWatchdogStatus }>(`/tunnel-watchdog/tunnels/${id}/collect`, {
      method: 'POST',
    }),

  tunnelHistory: (id: string, windowSeconds?: number) =>
    request<CollectorSeriesResponse>(
      `/tunnel-watchdog/tunnels/${id}/history${windowQuery(windowSeconds)}`,
    ),

  createTunnelProbe: (tunnelId: string, input: TunnelProbeInput) =>
    request<{ probe: TunnelProbe }>(`/tunnel-watchdog/tunnels/${tunnelId}/probes`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateTunnelProbe: (tunnelId: string, probeId: string, input: TunnelProbeInput) =>
    request<{ probe: TunnelProbe }>(`/tunnel-watchdog/tunnels/${tunnelId}/probes/${probeId}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteTunnelProbe: (tunnelId: string, probeId: string) =>
    request<void>(`/tunnel-watchdog/tunnels/${tunnelId}/probes/${probeId}`, { method: 'DELETE' }),

  ucmFleet: () => request<UcmFleetResponse>('/ucm'),

  createUcm: (input: UcmApplianceInput) =>
    request<{ appliance: UcmAppliance }>('/ucm/appliances', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  updateUcm: (id: string, input: UcmApplianceInput) =>
    request<{ appliance: UcmAppliance }>(`/ucm/appliances/${id}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),

  deleteUcm: (id: string) => request<void>(`/ucm/appliances/${id}`, { method: 'DELETE' }),

  /** Asks the server to refresh this UCM now. Throttled server-side. */
  collectUcm: (id: string) =>
    request<{ status: UcmApplianceStatus }>(`/ucm/appliances/${id}/collect`, { method: 'POST' }),

  ucmHistory: (id: string, windowSeconds?: number) =>
    request<CollectorSeriesResponse>(`/ucm/appliances/${id}/history${windowQuery(windowSeconds)}`),

  voiceQuality: (params: URLSearchParams) =>
    request<VoiceQualityResponse>(`/voice-quality?${params.toString()}`),

  voiceQualityExport: async (params: URLSearchParams) => {
    const response = await fetch(`/api/voice-quality/export?${params.toString()}`, { credentials: 'include' });
    if (!response.ok) throw new Error('Could not export voice-quality calls');
    return response.blob();
  },

  pingHost: (host: string) =>
    request<{ result: PingResult }>('/diagnostics/ping', {
      method: 'POST',
      body: JSON.stringify({ host }),
    }).then(({ result }) => result),

  checkPort: (host: string, port: number) =>
    request<{ result: PortCheckResult }>('/diagnostics/port', {
      method: 'POST',
      body: JSON.stringify({ host, port }),
    }).then(({ result }) => result),

  /* ---------------------------------------------------------------- */
  /* SNMP monitoring                                                   */
  /* ---------------------------------------------------------------- */

  snmp: () => request<SnmpDevicesResponse>('/snmp'),

  installLocalSnmpAgent: () =>
    request<SnmpAgentInstallResult>('/snmp/agent/install', { method: 'POST' }),

  snmpDevice: (id: string) => request<SnmpDeviceDetailResponse>(`/snmp/devices/${id}`),

  createSnmpDevice: (input: SnmpDeviceInput) =>
    request<{ device: SnmpDevice }>('/snmp/devices', { method: 'POST', body: JSON.stringify(input) }),

  updateSnmpDevice: (id: string, input: SnmpDeviceInput) =>
    request<{ device: SnmpDevice }>(`/snmp/devices/${id}`, { method: 'PUT', body: JSON.stringify(input) }),

  deleteSnmpDevice: (id: string) => request<void>(`/snmp/devices/${id}`, { method: 'DELETE' }),

  /** Asks the server to poll this device now. Throttled server-side. */
  collectSnmpDevice: (id: string) =>
    request<{ status: SnmpDeviceStatus }>(`/snmp/devices/${id}/collect`, { method: 'POST' }),

  snmpDeviceHistory: (id: string, windowSeconds?: number) =>
    request<CollectorSeriesResponse>(`/snmp/devices/${id}/history${windowQuery(windowSeconds)}`),

  testSnmpDevice: (id: string) =>
    request<{ ok: boolean; message: string; latencyMs: number | null; system: SnmpSystemInfo }>(
      `/snmp/devices/${id}/test`,
      { method: 'POST' },
    ),

  addSnmpObject: (deviceId: string, input: SnmpObjectInput) =>
    request<{ device: SnmpDevice }>(`/snmp/devices/${deviceId}/objects`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  removeSnmpObject: (deviceId: string, objectId: string) =>
    request<{ device: SnmpDevice }>(`/snmp/devices/${deviceId}/objects/${objectId}`, {
      method: 'DELETE',
    }),

  snmpStarterObjects: () => request<{ objects: SnmpObjectInput[] }>('/snmp/starter-objects'),

  snmpMibs: () => request<{ modules: SnmpMibModule[] }>('/snmp/mibs'),

  snmpMibObjects: (moduleId: string) =>
    request<{ module: SnmpMibModule | null; objects: SnmpMibObjectDefinition[] }>(
      `/snmp/mibs/${moduleId}/objects`,
    ),

  uploadSnmpMib: (fileName: string, content: string) =>
    request<{ module: SnmpMibModule }>('/snmp/mibs', {
      method: 'POST',
      body: JSON.stringify({ fileName, content }),
    }),

  deleteSnmpMib: (id: string) => request<void>(`/snmp/mibs/${id}`, { method: 'DELETE' }),
};

function windowQuery(windowSeconds: number | undefined): string {
  return windowSeconds === undefined ? '' : `?windowSeconds=${windowSeconds}`;
}

/**
 * Every status page reads on the collector's own cadence: there is no point
 * asking more often than the server writes, and no reason to ask less. Kept
 * above a floor so a very short interval cannot turn the browser into a
 * polling loop of its own.
 */
export function collectorRefetchMs(intervalSeconds: number | undefined): number {
  return Math.max(10, intervalSeconds ?? 60) * 1000;
}

/** Full-page redirect into the Microsoft sign-in flow. */
export function startSsoLogin(returnTo = window.location.origin): void {
  window.location.href = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}
