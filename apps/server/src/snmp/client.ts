import {
  AuthProtocols,
  ObjectType,
  PrivProtocols,
  SecurityLevel,
  Version1,
  Version2c,
  createSession,
  createV3Session,
  isVarbindError,
  varbindError,
  type Session,
  type Varbind,
} from 'net-snmp';
import type {
  SnmpAuthProtocol,
  SnmpObject,
  SnmpPrivProtocol,
  SnmpReading,
  SnmpSecurityLevel,
  SnmpSystemInfo,
  SnmpVarbind,
  SnmpVersion,
} from '@noc/shared';

/**
 * The SNMP manager. It runs inside the API server — the portal polls devices
 * itself, so there is no separate collector to install anywhere. Nothing here
 * touches storage or Express: give it a target and it speaks SNMP.
 */

/** SNMPv2-MIB system group. Polled on every cycle as the reachability probe. */
const SYSTEM_OIDS = {
  descr: '1.3.6.1.2.1.1.1.0',
  uptime: '1.3.6.1.2.1.1.3.0',
  contact: '1.3.6.1.2.1.1.4.0',
  name: '1.3.6.1.2.1.1.5.0',
  location: '1.3.6.1.2.1.1.6.0',
} as const;

const EMPTY_SYSTEM: SnmpSystemInfo = {
  descr: null,
  name: null,
  location: null,
  contact: null,
  uptimeSeconds: null,
};

const SECURITY_LEVELS: Record<SnmpSecurityLevel, SecurityLevel> = {
  noAuthNoPriv: SecurityLevel.noAuthNoPriv,
  authNoPriv: SecurityLevel.authNoPriv,
  authPriv: SecurityLevel.authPriv,
};

const AUTH_PROTOCOLS: Record<SnmpAuthProtocol, AuthProtocols> = {
  md5: AuthProtocols.md5,
  sha: AuthProtocols.sha,
  sha224: AuthProtocols.sha224,
  sha256: AuthProtocols.sha256,
  sha384: AuthProtocols.sha384,
  sha512: AuthProtocols.sha512,
};

const PRIV_PROTOCOLS: Record<SnmpPrivProtocol, PrivProtocols> = {
  des: PrivProtocols.des,
  aes: PrivProtocols.aes,
  aes256b: PrivProtocols.aes256b,
  aes256r: PrivProtocols.aes256r,
};

export interface SnmpTarget {
  host: string;
  port: number;
  version: SnmpVersion;
  /** Decrypted credentials. Never log or serialize this object. */
  community: string | null;
  securityName: string | null;
  securityLevel: SnmpSecurityLevel | null;
  authProtocol: SnmpAuthProtocol | null;
  authKey: string | null;
  privProtocol: SnmpPrivProtocol | null;
  privKey: string | null;
  timeoutMs: number;
  retries: number;
  walkMaxRows: number;
}

export interface PollOutcome {
  reachable: boolean;
  latencyMs: number | null;
  error: string | null;
  system: SnmpSystemInfo;
  readings: SnmpReading[];
}

/** Raised for problems we can explain to an operator, unlike a raw socket error. */
export class SnmpConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnmpConfigurationError';
  }
}

function typeName(type: ObjectType | undefined): string {
  if (type === undefined) return 'unknown';
  return ObjectType[type] ?? String(type);
}

/**
 * An OctetString carries both text (sysDescr) and binary (a MAC address), and
 * the protocol does not say which. Print it when it is printable, hex when it
 * is not — a MAC rendered as mojibake is worse than no value at all.
 */
function renderBuffer(buffer: Buffer): string {
  const text = buffer.toString('utf8');
  if (/^[\t\r\n\x20-\x7e]*$/.test(text)) return text;
  return buffer.toString('hex').replace(/(..)(?=.)/g, '$1:');
}

function renderValue(varbind: Varbind): string | number | null {
  const value = varbind.value;
  if (value === null || value === undefined) return null;
  // 64-bit counters arrive as BigInt; Number() would silently lose precision.
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (Buffer.isBuffer(value)) return renderBuffer(value);
  return null;
}

function toWire(varbind: Varbind): SnmpVarbind {
  return { oid: varbind.oid, value: renderValue(varbind), type: typeName(varbind.type) };
}

function createTargetSession(target: SnmpTarget): Session {
  if (target.version === '3') {
    if (!target.securityName) {
      throw new SnmpConfigurationError('SNMPv3 needs a security (user) name — add one to the device');
    }
    const level = target.securityLevel ?? 'authNoPriv';
    if (level !== 'noAuthNoPriv' && !target.authKey) {
      throw new SnmpConfigurationError('SNMPv3 authentication is selected but no authentication key is stored');
    }
    if (level === 'authPriv' && !target.privKey) {
      throw new SnmpConfigurationError('SNMPv3 privacy is selected but no privacy key is stored');
    }

    return createV3Session(
      target.host,
      {
        name: target.securityName,
        level: SECURITY_LEVELS[level],
        ...(target.authProtocol ? { authProtocol: AUTH_PROTOCOLS[target.authProtocol] } : {}),
        ...(target.authKey ? { authKey: target.authKey } : {}),
        ...(target.privProtocol ? { privProtocol: PRIV_PROTOCOLS[target.privProtocol] } : {}),
        ...(target.privKey ? { privKey: target.privKey } : {}),
      },
      { port: target.port, timeout: target.timeoutMs, retries: target.retries, version: 3 },
    );
  }

  if (!target.community) {
    throw new SnmpConfigurationError(
      'No community string for this device, and no default community is set in Settings',
    );
  }

  return createSession(target.host, target.community, {
    port: target.port,
    timeout: target.timeoutMs,
    retries: target.retries,
    version: target.version === '1' ? Version1 : Version2c,
  });
}

function get(session: Session, oids: string[]): Promise<Varbind[]> {
  return new Promise((resolve, reject) => {
    session.get(oids, (error, varbinds) => {
      if (error) reject(error);
      else resolve(varbinds ?? []);
    });
  });
}

function walk(session: Session, oid: string, maxRows: number): Promise<Varbind[]> {
  return new Promise((resolve, reject) => {
    const rows: Varbind[] = [];
    session.subtree(
      oid,
      20,
      (varbinds) => {
        for (const varbind of varbinds) {
          if (rows.length >= maxRows) break;
          rows.push(varbind);
        }
        // Returning true stops the walk *and* still fires the done callback, so a
        // chassis with ten thousand interfaces cannot stall the poll cycle.
        if (rows.length >= maxRows) return true;
      },
      (error) => {
        if (error) reject(error);
        else resolve(rows);
      },
    );
  });
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    // net-snmp's timeout message is bare; say what actually happened.
    if (error.name === 'RequestTimedOutError') return 'No answer before the timeout';
    return error.message;
  }
  return 'SNMP request failed';
}

/**
 * A GET against an OID an operator typed by hand: MIB browsers show scalars
 * without their `.0` instance, so retry once with it rather than reporting a
 * "no such instance" they cannot act on.
 */
async function getScalar(session: Session, oid: string): Promise<Varbind[]> {
  const varbinds = await get(session, [oid]);
  const first = varbinds[0];
  const missing =
    first !== undefined &&
    (first.type === ObjectType.NoSuchInstance || first.type === ObjectType.NoSuchObject);

  if (missing && !oid.endsWith('.0')) return get(session, [`${oid}.0`]);
  return varbinds;
}

function readSystem(varbinds: Varbind[]): SnmpSystemInfo {
  const value = (index: number): string | null => {
    const varbind = varbinds[index];
    if (!varbind || isVarbindError(varbind)) return null;
    const rendered = renderValue(varbind);
    return rendered === null ? null : String(rendered);
  };

  const uptimeTicks = varbinds[1] && !isVarbindError(varbinds[1]) ? renderValue(varbinds[1]) : null;
  return {
    descr: value(0),
    // sysUpTime is TimeTicks: hundredths of a second since the agent started.
    uptimeSeconds: typeof uptimeTicks === 'number' ? Math.floor(uptimeTicks / 100) : null,
    contact: value(2),
    name: value(3),
    location: value(4),
  };
}

async function readObject(
  session: Session,
  target: SnmpTarget,
  object: SnmpObject,
): Promise<SnmpReading> {
  const base: Omit<SnmpReading, 'ok' | 'error' | 'varbinds'> = {
    objectId: object.id,
    label: object.label,
    oid: object.oid,
    mode: object.mode,
    unit: object.unit,
  };

  try {
    const varbinds =
      object.mode === 'walk'
        ? await walk(session, object.oid, target.walkMaxRows)
        : await getScalar(session, object.oid);

    const failed = varbinds.find((varbind) => isVarbindError(varbind));
    if (failed) {
      return { ...base, ok: false, error: varbindError(failed), varbinds: [] };
    }
    if (varbinds.length === 0) {
      return { ...base, ok: false, error: 'The agent returned no value for this OID', varbinds: [] };
    }
    return { ...base, ok: true, error: null, varbinds: varbinds.map(toWire) };
  } catch (error) {
    return { ...base, ok: false, error: errorMessage(error), varbinds: [] };
  }
}

/** Runs one collection against a device: reachability first, then its objects. */
export async function pollDevice(target: SnmpTarget, objects: SnmpObject[]): Promise<PollOutcome> {
  let session: Session;
  try {
    session = createTargetSession(target);
  } catch (error) {
    return {
      reachable: false,
      latencyMs: null,
      error: errorMessage(error),
      system: EMPTY_SYSTEM,
      readings: [],
    };
  }

  // A dgram error (unreachable host, bad interface) surfaces on the session
  // rather than on the request, and an unhandled 'error' event would take the
  // whole API process down with it.
  let socketError: Error | null = null;
  session.on('error', (error) => {
    socketError = error;
  });

  const started = Date.now();
  try {
    const systemVarbinds = await get(session, Object.values(SYSTEM_OIDS));
    const latencyMs = Date.now() - started;
    const readings: SnmpReading[] = [];
    for (const object of objects) {
      readings.push(await readObject(session, target, object));
    }

    return {
      reachable: true,
      latencyMs,
      error: null,
      system: readSystem(systemVarbinds),
      readings,
    };
  } catch (error) {
    return {
      reachable: false,
      latencyMs: null,
      error: errorMessage(socketError ?? error),
      system: EMPTY_SYSTEM,
      readings: [],
    };
  } finally {
    session.close();
  }
}

export interface ProbeResult {
  ok: boolean;
  message: string;
  latencyMs: number | null;
  system: SnmpSystemInfo;
}

/** One-shot credential/reachability check behind the "Test" buttons. */
export async function probeDevice(target: SnmpTarget): Promise<ProbeResult> {
  const outcome = await pollDevice(target, []);
  if (!outcome.reachable) {
    return { ok: false, message: outcome.error ?? 'Device did not answer', latencyMs: null, system: outcome.system };
  }
  const name = outcome.system.name ?? target.host;
  return {
    ok: true,
    message: `${name} answered in ${outcome.latencyMs}ms`,
    latencyMs: outcome.latencyMs,
    system: outcome.system,
  };
}
