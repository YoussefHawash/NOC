import type {
  ApiError,
  Branch,
  BranchInput,
  BranchesResponse,
  SidebarLayout,
  FeatureState,
  FeaturesResponse,
  PingResult,
  PortCheckResult,
  SessionInfo,
  SettingValue,
  SnmpDevice,
  SnmpAgentInstallResult,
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

  pollTunnel: (id: string) =>
    request<{ status: TunnelWatchdogStatus }>(`/tunnel-watchdog/tunnels/${id}/poll`, {
      method: 'POST',
    }),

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

  pollUcm: (id: string) =>
    request<{ status: UcmApplianceStatus }>(`/ucm/appliances/${id}/poll`, { method: 'POST' }),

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

  snmpDevice: (id: string) =>
    request<{ device: SnmpDevice; status: SnmpDeviceStatus }>(`/snmp/devices/${id}`),

  createSnmpDevice: (input: SnmpDeviceInput) =>
    request<{ device: SnmpDevice }>('/snmp/devices', { method: 'POST', body: JSON.stringify(input) }),

  updateSnmpDevice: (id: string, input: SnmpDeviceInput) =>
    request<{ device: SnmpDevice }>(`/snmp/devices/${id}`, { method: 'PUT', body: JSON.stringify(input) }),

  deleteSnmpDevice: (id: string) => request<void>(`/snmp/devices/${id}`, { method: 'DELETE' }),

  pollSnmpDevice: (id: string) =>
    request<{ status: SnmpDeviceStatus }>(`/snmp/devices/${id}/poll`, { method: 'POST' }),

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

/** Full-page redirect into the Microsoft sign-in flow. */
export function startSsoLogin(returnTo = window.location.origin): void {
  window.location.href = `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`;
}
