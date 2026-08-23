import type {
  SnmpAuthProtocol,
  SnmpPrivProtocol,
  SnmpSecurityLevel,
  SnmpVersion,
} from '@noc/shared';
import type { UcmApplianceRecord } from './types.js';

const SNMP_VERSIONS = new Set<SnmpVersion>(['1', '2c', '3']);
const SECURITY_LEVELS = new Set<SnmpSecurityLevel>(['noAuthNoPriv', 'authNoPriv', 'authPriv']);
const AUTH_PROTOCOLS = new Set<SnmpAuthProtocol>(['md5', 'sha', 'sha224', 'sha256', 'sha384', 'sha512']);
const PRIV_PROTOCOLS = new Set<SnmpPrivProtocol>(['des', 'aes', 'aes256b', 'aes256r']);

/**
 * Reads both the current SNMP record and the former HTTPS-monitoring record.
 * Legacy API URLs contribute only their hostname; API credentials are never
 * reinterpreted as SNMP credentials.
 */
export function normalizeUcmRecord(value: unknown): UcmApplianceRecord {
  const record = objectValue(value);
  const now = new Date().toISOString();
  return {
    id: text(record.id) ?? '',
    name: text(record.name) ?? 'Unnamed UCM',
    host: text(record.host) ?? hostFromLegacyEndpoint(record.endpoint),
    port: integer(record.port, 161, 1, 65_535),
    version: member(record.version, SNMP_VERSIONS) ?? '2c',
    branchId: text(record.branchId),
    enabled: typeof record.enabled === 'boolean' ? record.enabled : true,
    securityName: text(record.securityName),
    securityLevel: member(record.securityLevel, SECURITY_LEVELS),
    authProtocol: member(record.authProtocol, AUTH_PROTOCOLS),
    privProtocol: member(record.privProtocol, PRIV_PROTOCOLS),
    community: text(record.community),
    authKey: text(record.authKey),
    privKey: text(record.privKey),
    createdAt: text(record.createdAt) ?? now,
    updatedAt: text(record.updatedAt) ?? now,
  };
}

function objectValue(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function integer(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function member<T extends string>(value: unknown, values: ReadonlySet<T>): T | null {
  return typeof value === 'string' && values.has(value as T) ? value as T : null;
}

function hostFromLegacyEndpoint(value: unknown): string {
  if (typeof value !== 'string') return '';
  try {
    return new URL(value).hostname;
  } catch {
    return '';
  }
}
