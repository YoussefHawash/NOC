import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { UcmExtension, UcmExtensionState, UcmTrunk } from '@noc/shared';

interface ApiEnvelope {
  status?: number;
  response?: Record<string, unknown>;
}

export interface UcmPollTarget {
  id: string;
  endpoint: string;
  apiUsername: string;
  password: string;
  verifyTls: boolean;
}

export interface UcmPollResult {
  model: string | null;
  firmwareVersion: string | null;
  serialNumber: string | null;
  uptime: string | null;
  systemTime: string | null;
  extensions: UcmExtension[];
  trunks: UcmTrunk[];
}

export async function pollUcm(target: UcmPollTarget, timeoutSeconds: number): Promise<UcmPollResult> {
  const challengeEnvelope = await post(target, { action: 'challenge', user: target.apiUsername, version: '1.0' }, timeoutSeconds);
  const challenge = stringValue(challengeEnvelope.response?.challenge);
  if (!challenge) throw new Error('UCM challenge response did not include a challenge');

  const token = crypto.createHash('md5').update(`${challenge}${target.password}`).digest('hex');
  const loginEnvelope = await post(target, { action: 'login', user: target.apiUsername, token }, timeoutSeconds);
  const cookie = stringValue(loginEnvelope.response?.cookie);
  if (!cookie) throw new Error('UCM login failed: no session cookie returned');

  const [system, general, accounts, trunks] = await Promise.all([
    post(target, { action: 'getSystemStatus', cookie }, timeoutSeconds),
    post(target, { action: 'getSystemGeneralStatus', cookie }, timeoutSeconds),
    post(
      target,
      {
        action: 'listAccount',
        cookie,
        options: 'extension,account_type,fullname,out_of_service,status,addr',
        sidx: 'extension',
        sord: 'asc',
      },
      timeoutSeconds,
    ),
    post(
      target,
      {
        action: 'listVoIPTrunk',
        cookie,
        options: 'trunk_index,trunk_name,host,trunk_type,username,trunks.out_of_service',
      },
      timeoutSeconds,
    ),
  ]);

  return {
    model: stringValue(general.response?.['product-model']),
    firmwareVersion:
      stringValue(general.response?.['prog-version']) ?? stringValue(general.response?.['base-version']),
    serialNumber: stringValue(system.response?.['serial-number']),
    uptime: stringValue(system.response?.['up-time']),
    systemTime: stringValue(system.response?.['system-time']),
    extensions: arrayValue(accounts.response?.account).map((account) => mapExtension(target.id, account)),
    trunks: arrayValue(trunks.response?.voip_trunk).map((trunk) => mapTrunk(target.id, trunk)),
  };
}

async function post(
  target: UcmPollTarget,
  requestBody: Record<string, unknown>,
  timeoutSeconds: number,
): Promise<ApiEnvelope> {
  const url = new URL(target.endpoint);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('UCM endpoint must use HTTP or HTTPS');
  }
  const payload = JSON.stringify({ request: requestBody });
  const transport = url.protocol === 'https:' ? https : http;

  return new Promise<ApiEnvelope>((resolve, reject) => {
    const req = transport.request(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json;charset=UTF-8',
          'content-length': Buffer.byteLength(payload),
          connection: 'close',
        },
        timeout: timeoutSeconds * 1000,
        ...(url.protocol === 'https:' ? { rejectUnauthorized: target.verifyTls } : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8');
          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`UCM answered with HTTP ${res.statusCode ?? 'unknown'}`));
            return;
          }
          try {
            const envelope = JSON.parse(body) as ApiEnvelope;
            if (envelope.status !== 0) {
              reject(new Error(`UCM API returned status ${envelope.status ?? 'unknown'}`));
              return;
            }
            resolve(envelope);
          } catch (error) {
            reject(error instanceof SyntaxError ? new Error('UCM returned invalid JSON') : error);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error(`UCM request timed out after ${timeoutSeconds}s`)));
    req.on('error', reject);
    req.end(payload);
  });
}

function mapExtension(ucmId: string, value: Record<string, unknown>): UcmExtension {
  const status = stringValue(value.status);
  return {
    ucmId,
    extension: stringValue(value.extension) ?? '—',
    name: stringValue(value.fullname),
    accountType: stringValue(value.account_type) ?? 'Unknown endpoint',
    state: extensionState(status, stringValue(value.out_of_service)),
    addresses: (stringValue(value.addr) ?? '')
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item !== '-'),
  };
}

function mapTrunk(ucmId: string, value: Record<string, unknown>): UcmTrunk {
  return {
    ucmId,
    id: stringValue(value.trunk_index) ?? 'unknown',
    name: stringValue(value.trunk_name) ?? 'Unnamed trunk',
    host: stringValue(value.host),
    type: stringValue(value.trunk_type) ?? 'unknown',
  };
}

function extensionState(status: string | null, outOfService: string | null): UcmExtensionState {
  if (outOfService?.toLowerCase() === 'yes') return 'unavailable';
  switch (status?.toLowerCase().replace(/\s+/g, '')) {
    case 'idle': return 'idle';
    case 'inuse': return 'in-use';
    case 'busy': return 'busy';
    case 'ringing': return 'ringing';
    case 'unavailable': return 'unavailable';
    default: return 'unknown';
  }
}

function stringValue(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function arrayValue(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
    : [];
}
