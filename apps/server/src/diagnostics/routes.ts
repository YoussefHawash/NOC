import { execFile } from 'node:child_process';
import { isIP } from 'node:net';
import net from 'node:net';
import { Router } from 'express';
import { z } from 'zod';
import type { PingResult, PortCheckResult, PortCheckStatus } from '@noc/shared';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { logger } from '../config/logger.js';
import type { SettingsService } from '../settings/service.js';

const PING_ATTEMPTS = 4;
const PING_TIMEOUT_MS = 10_000;
const PORT_TIMEOUT_MS = 5_000;
const MAX_CONCURRENT_DIAGNOSTICS = 8;
const MAX_RUNS_PER_MINUTE = 30;
const RATE_WINDOW_MS = 60_000;

let activeDiagnostics = 0;
const recentRuns = new Map<string, number[]>();

type Admission =
  | { accepted: true; release: () => void }
  | { accepted: false; status: 429 | 503; message: string; retryAfterSeconds?: number };

function admitRun(userId: string): Admission {
  if (activeDiagnostics >= MAX_CONCURRENT_DIAGNOSTICS) {
    return {
      accepted: false,
      status: 503,
      message: 'Diagnostic capacity is busy. Try again shortly.',
    };
  }

  const now = Date.now();
  const runs = (recentRuns.get(userId) ?? []).filter((at) => now - at < RATE_WINDOW_MS);
  if (runs.length >= MAX_RUNS_PER_MINUTE) {
    return {
      accepted: false,
      status: 429,
      message: 'Too many diagnostics were started. Wait a moment and try again.',
      retryAfterSeconds: Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - runs[0]!)) / 1000)),
    };
  }

  runs.push(now);
  recentRuns.set(userId, runs);
  activeDiagnostics += 1;
  let released = false;
  return {
    accepted: true,
    release: () => {
      if (released) return;
      released = true;
      activeDiagnostics = Math.max(0, activeDiagnostics - 1);
    },
  };
}

function normalizeHost(value: string): string {
  const trimmed = value.trim();
  return trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
}

function isHostname(value: string): boolean {
  if (!value || value.length > 253) return false;
  return value.split('.').every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label),
  );
}

const hostSchema = z
  .string()
  .transform(normalizeHost)
  .refine((host) => isIP(host) !== 0 || isHostname(host), 'Enter a valid hostname or IP address');

const pingRequestSchema = z.object({ host: hostSchema }).strict();
const portRequestSchema = z
  .object({
    host: hostSchema,
    port: z.number().int().min(1).max(65_535),
  })
  .strict();

function pingInvocation(host: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    return { file: 'ping', args: ['-n', String(PING_ATTEMPTS), '-w', '1000', host] };
  }
  if (process.platform === 'darwin' && isIP(host) === 6) {
    // Darwin's IPv4 ping rejects IPv6 targets, while ping6's -W flag has a
    // different meaning. The process timeout below bounds the whole command.
    return { file: 'ping6', args: ['-c', String(PING_ATTEMPTS), host] };
  }
  if (process.platform === 'darwin') {
    return { file: 'ping', args: ['-c', String(PING_ATTEMPTS), '-W', '1000', host] };
  }
  return { file: 'ping', args: ['-c', String(PING_ATTEMPTS), '-W', '1', host] };
}

function parseAddress(output: string, host: string): string | null {
  if (isIP(host) !== 0) return host;
  return output.match(/\(([^)]+)\)/)?.[1] ?? output.match(/\[([^\]]+)\]/)?.[1] ?? null;
}

function parsePacketCounts(output: string): { transmitted: number; received: number } {
  const unix = output.match(
    /(\d+)\s+packets transmitted,\s+(\d+)\s+(?:packets )?received/i,
  );
  if (unix) {
    return { transmitted: Number(unix[1]), received: Number(unix[2]) };
  }

  const windows = output.match(/Sent = (\d+), Received = (\d+)/i);
  if (windows) {
    return { transmitted: Number(windows[1]), received: Number(windows[2]) };
  }

  const received = (output.match(/(?:icmp_seq=|Reply from )/gi) ?? []).length;
  return { transmitted: PING_ATTEMPTS, received };
}

function parseLatency(output: string): PingResult['latencyMs'] {
  const unix = output.match(/=\s*([\d.]+)\/([\d.]+)\/([\d.]+)\/[\d.]+\s*ms/i);
  if (unix) {
    return { min: Number(unix[1]), average: Number(unix[2]), max: Number(unix[3]) };
  }

  const windows = output.match(
    /Minimum = (\d+)ms, Maximum = (\d+)ms, Average = (\d+)ms/i,
  );
  if (windows) {
    return { min: Number(windows[1]), average: Number(windows[3]), max: Number(windows[2]) };
  }
  return null;
}

type PingOutcome =
  | { ok: true; result: PingResult }
  | { ok: false; message: string };

function runPing(host: string): Promise<PingOutcome> {
  const started = Date.now();
  const invocation = pingInvocation(host);
  return new Promise((resolve) => {
    execFile(
      invocation.file,
      invocation.args,
      { timeout: PING_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        if (error?.code === 'ENOENT') {
          resolve({ ok: false, message: 'Ping is not installed on the API server' });
          return;
        }

        const output = `${stdout}\n${stderr}`;
        const hasPacketSummary =
          /\d+\s+packets transmitted,\s+\d+\s+(?:packets )?received/i.test(output) ||
          /Sent = \d+, Received = \d+/i.test(output);
        const counts = parsePacketCounts(output);
        const packetLossPercent =
          counts.transmitted > 0
            ? Math.round(((counts.transmitted - counts.received) / counts.transmitted) * 1000) / 10
            : 100;
        const resolutionFailed = /unknown host|name or service not known|cannot resolve|could not find host/i.test(
          output,
        );
        const timedOut = Boolean(error?.killed);
        if (error && !hasPacketSummary && !resolutionFailed && !timedOut) {
          logger.error({ err: error, host }, 'Ping process failed');
          resolve({ ok: false, message: 'Ping could not run on the API server' });
          return;
        }
        const message = resolutionFailed
          ? 'Host could not be resolved'
          : timedOut
            ? 'Ping timed out before all attempts completed'
            : counts.received > 0
              ? `Received ${counts.received} of ${counts.transmitted} replies`
              : 'No replies received';
        const status: PingResult['status'] = resolutionFailed
          ? 'unresolved'
          : counts.received === 0
            ? 'unreachable'
            : packetLossPercent > 0
              ? 'degraded'
              : 'reachable';

        resolve({
          ok: true,
          result: {
            host,
            address: parseAddress(output, host),
            reachable: counts.received > 0,
            status,
            transmitted: counts.transmitted,
            received: counts.received,
            packetLossPercent,
            latencyMs: parseLatency(output),
            durationMs: Date.now() - started,
            message,
          },
        });
      },
    );
  });
}

function portFailure(code: string | undefined): { status: PortCheckStatus; message: string } {
  switch (code) {
    case 'ECONNREFUSED':
      return { status: 'refused', message: 'Connection refused' };
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return { status: 'unresolved', message: 'Host could not be resolved' };
    case 'EHOSTUNREACH':
      return { status: 'unreachable', message: 'Host is unreachable' };
    case 'ENETUNREACH':
      return { status: 'unreachable', message: 'Network is unreachable' };
    case 'ETIMEDOUT':
      return { status: 'timeout', message: 'Connection timed out' };
    default:
      return { status: 'error', message: 'Could not connect to the port' };
  }
}

function runPortCheck(host: string, port: number): Promise<PortCheckResult> {
  const started = Date.now();
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    let settled = false;

    const finish = (result: Omit<PortCheckResult, 'host' | 'port' | 'durationMs'>) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve({ host, port, durationMs: Date.now() - started, ...result });
    };

    socket.setTimeout(PORT_TIMEOUT_MS);
    socket.once('connect', () => {
      finish({
        address: socket.remoteAddress ?? null,
        open: true,
        status: 'open',
        latencyMs: Date.now() - started,
        message: 'TCP connection established',
      });
    });
    socket.once('timeout', () => {
      finish({
        address: socket.remoteAddress ?? null,
        open: false,
        status: 'timeout',
        latencyMs: null,
        message: `Connection timed out after ${PORT_TIMEOUT_MS / 1000} seconds`,
      });
    });
    socket.once('error', (error: NodeJS.ErrnoException) => {
      const failure = portFailure(error.code);
      finish({
        address: socket.remoteAddress ?? null,
        open: false,
        status: failure.status,
        latencyMs: null,
        message: failure.message,
      });
    });
  });
}

export function createDiagnosticsRouter(settings: SettingsService): Router {
  const router = Router();
  router.use(requireAuth);
  router.use(requireRole('operator'));
  router.use(async (_req, res, next) => {
    try {
      if (!(await settings.isEnabled('diagnostics'))) {
        res.status(403).json({
          error: 'feature_disabled',
          message: 'Diagnostics is disabled in portal settings',
        });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  router.post('/ping', async (req, res, next) => {
    try {
      const parsed = pingRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter a valid hostname or IP address',
        });
      }

      const admission = admitRun(req.user!.id);
      if (!admission.accepted) {
        if (admission.retryAfterSeconds) {
          res.set('Retry-After', String(admission.retryAfterSeconds));
        }
        return res.status(admission.status).json({
          error: admission.status === 429 ? 'rate_limited' : 'diagnostic_busy',
          message: admission.message,
        });
      }

      try {
        const outcome = await runPing(parsed.data.host);
        if (!outcome.ok) {
          return res.status(503).json({
            error: 'diagnostic_unavailable',
            message: outcome.message,
          });
        }

        logger.info(
          {
            actor: req.user!.email,
            diagnostic: 'ping',
            host: outcome.result.host,
            reachable: outcome.result.reachable,
            durationMs: outcome.result.durationMs,
          },
          'Diagnostic completed',
        );
        res.set('Cache-Control', 'no-store').json({ result: outcome.result });
      } finally {
        admission.release();
      }
    } catch (error) {
      next(error);
    }
  });

  router.post('/port', async (req, res, next) => {
    try {
      const parsed = portRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter a valid host and TCP port',
        });
      }

      const admission = admitRun(req.user!.id);
      if (!admission.accepted) {
        if (admission.retryAfterSeconds) {
          res.set('Retry-After', String(admission.retryAfterSeconds));
        }
        return res.status(admission.status).json({
          error: admission.status === 429 ? 'rate_limited' : 'diagnostic_busy',
          message: admission.message,
        });
      }

      try {
        const result = await runPortCheck(parsed.data.host, parsed.data.port);
        logger.info(
          {
            actor: req.user!.email,
            diagnostic: 'port',
            host: result.host,
            port: result.port,
            open: result.open,
            durationMs: result.durationMs,
          },
          'Diagnostic completed',
        );
        res.set('Cache-Control', 'no-store').json({ result });
      } finally {
        admission.release();
      }
    } catch (error) {
      next(error);
    }
  });

  return router;
}
