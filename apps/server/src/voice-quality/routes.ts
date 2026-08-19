import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { VoiceQualityRepository } from '@noc/db';
import type {
  VoiceQualityCall,
  VoiceQualityCallInput,
  VoiceQualityGrade,
  VoiceQualityResponse,
  VoiceQualitySummary,
} from '@noc/shared';
import { hasRole } from '@noc/shared';
import { requireAuth } from '../auth/middleware.js';
import type { SettingsService } from '../settings/service.js';

const callSchema = z.object({
  id: z.string().trim().min(1).max(200).optional(),
  externalId: z.string().trim().max(200).nullable().optional(),
  startedAt: z.string().datetime({ offset: true }),
  endedAt: z.string().datetime({ offset: true }).nullable().optional(),
  durationSeconds: z.number().int().min(0).max(604800),
  direction: z.enum(['inbound', 'outbound', 'internal', 'unknown']).optional(),
  disposition: z.enum(['answered', 'missed', 'busy', 'failed', 'unknown']).optional(),
  caller: z.string().trim().min(1).max(200),
  callee: z.string().trim().min(1).max(200),
  branchId: z.string().trim().max(200).nullable().optional(),
  ucmId: z.string().trim().max(200).nullable().optional(),
  codec: z.string().trim().max(80).nullable().optional(),
  mosLq: z.number().min(1).max(5).nullable().optional(),
  jitterMs: z.number().min(0).max(60000).nullable().optional(),
  packetLossPercent: z.number().min(0).max(100).nullable().optional(),
  latencyMs: z.number().min(0).max(120000).nullable().optional(),
  source: z.string().trim().min(1).max(100).optional(),
}).strict();

const batchSchema = z.object({ calls: z.array(callSchema).min(1).max(1000) }).strict();

export function createVoiceQualityRouter(
  settings: SettingsService,
  repository: VoiceQualityRepository,
): Router {
  const router = Router();
  router.use(async (_req, res, next) => {
    try {
      if (!(await settings.isEnabled('voice-quality'))) {
        res.status(403).json({ error: 'feature_disabled', message: 'Voice Quality is disabled in portal settings' });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  router.post('/calls', authorizeIngest(settings), async (req, res, next) => {
    try {
      const parsed = batchSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid call-quality records',
        });
        return;
      }
      const thresholds = await readThresholds(settings);
      const receivedAt = new Date().toISOString();
      const calls = parsed.data.calls.map((input) => normalize(input, receivedAt, thresholds));
      const stored = await repository.upsertMany(calls);
      const config = await settings.getConfig('voice-quality');
      const retentionDays = numberSetting(config.retentionDays, 90);
      const before = new Date(Date.now() - retentionDays * 86400000).toISOString();
      const pruned = await repository.prune(before);
      res.status(202).json({ stored, pruned });
    } catch (error) {
      next(error);
    }
  });

  router.use(requireAuth);

  router.get('/export', async (req, res, next) => {
    try {
      const now = new Date();
      const since = validDate(req.query.since, new Date(0));
      const until = validDate(req.query.until, now);
      const thresholds = await readThresholds(settings);
      const calls = (await repository.list(since.toISOString(), until.toISOString()))
        .map((call) => ({ ...call, grade: gradeFor(call.mosLq, thresholds) }))
        .filter((call) => matches(call, req.query));
      res
        .set('Content-Type', 'text/csv; charset=utf-8')
        .set('Content-Disposition', `attachment; filename="voice-quality-${now.toISOString().slice(0, 10)}.csv"`)
        .send(toCsv(calls));
    } catch (error) {
      next(error);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const now = new Date();
      const since = validDate(req.query.since, new Date(now.getTime() - 24 * 60 * 60 * 1000));
      const until = validDate(req.query.until, now);
      const page = positiveInteger(req.query.page, 1, 1, 100000);
      const pageSize = positiveInteger(req.query.pageSize, 50, 10, 250);
      const thresholds = await readThresholds(settings);
      const calls = (await repository.list(since.toISOString(), until.toISOString()))
        .map((call) => ({ ...call, grade: gradeFor(call.mosLq, thresholds) }))
        .filter((call) => matches(call, req.query));
      const start = (page - 1) * pageSize;
      const response: VoiceQualityResponse = {
        calls: calls.slice(start, start + pageSize),
        summary: summarize(calls),
        total: calls.length,
        page,
        pageSize,
        thresholds,
      };
      res.set('Cache-Control', 'no-store').json(response);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function authorizeIngest(settings: SettingsService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    if (req.user && hasRole(req.user.role, 'admin')) return next();
    try {
      const config = await settings.getConfig('voice-quality');
      const expected = typeof config.ingestToken === 'string' ? config.ingestToken : '';
      const supplied = req.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1] ?? '';
      const left = Buffer.from(expected);
      const right = Buffer.from(supplied);
      if (left.length > 0 && left.length === right.length && timingSafeEqual(left, right)) return next();
      res.status(401).json({
        error: 'invalid_ingest_credentials',
        message: 'Authenticate as an administrator or send the configured collector bearer token',
      });
    } catch (error) {
      next(error);
    }
  };
}

function normalize(
  input: VoiceQualityCallInput,
  receivedAt: string,
  thresholds: { poor: number; fair: number; good: number },
): VoiceQualityCall {
  const externalId = input.externalId ?? null;
  const source = input.source ?? 'collector';
  const stable = externalId ? `${source}:${externalId}` : null;
  const id = input.id ?? (stable
    ? createHash('sha256').update(stable).digest('hex').slice(0, 32)
    : randomUUID());
  const mosLq = input.mosLq ?? null;
  return {
    id,
    externalId,
    startedAt: input.startedAt,
    endedAt: input.endedAt ?? null,
    durationSeconds: input.durationSeconds,
    direction: input.direction ?? 'unknown',
    disposition: input.disposition ?? 'unknown',
    caller: input.caller,
    callee: input.callee,
    branchId: input.branchId ?? null,
    ucmId: input.ucmId ?? null,
    codec: input.codec ?? null,
    mosLq,
    jitterMs: input.jitterMs ?? null,
    packetLossPercent: input.packetLossPercent ?? null,
    latencyMs: input.latencyMs ?? null,
    grade: gradeFor(mosLq, thresholds),
    source,
    receivedAt,
  };
}

async function readThresholds(settings: SettingsService) {
  const config = await settings.getConfig('voice-quality');
  const poor = numberSetting(config.poorMosThreshold, 3);
  const fair = Math.max(poor, numberSetting(config.fairMosThreshold, 3.5));
  const good = Math.max(fair, numberSetting(config.goodMosThreshold, 4));
  return { poor, fair, good };
}

function numberSetting(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function gradeFor(mos: number | null, thresholds: { poor: number; fair: number; good: number }): VoiceQualityGrade {
  if (mos === null) return 'unrated';
  if (mos < thresholds.poor) return 'poor';
  if (mos < thresholds.fair) return 'fair';
  if (mos < thresholds.good) return 'good';
  return 'excellent';
}

function matches(call: VoiceQualityCall, query: Record<string, unknown>): boolean {
  const eq = (key: string, value: string | null) => !query[key] || query[key] === 'all' || query[key] === value;
  if (!eq('grade', call.grade) || !eq('direction', call.direction)) return false;
  if (!eq('branchId', call.branchId ?? 'unassigned') || !eq('ucmId', call.ucmId ?? 'unassigned')) return false;
  if (!eq('codec', call.codec ?? 'unreported')) return false;
  const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : '';
  return !search || [call.caller, call.callee, call.externalId ?? '', call.source]
    .some((value) => value.toLowerCase().includes(search));
}

function summarize(calls: VoiceQualityCall[]): VoiceQualitySummary {
  const rated = calls.filter((call) => call.mosLq !== null);
  const distribution: VoiceQualitySummary['distribution'] = {
    excellent: 0, good: 0, fair: 0, poor: 0, unrated: 0,
  };
  for (const call of calls) distribution[call.grade] += 1;
  const group = <T extends string | null>(key: (call: VoiceQualityCall) => T) => {
    const map = new Map<T, VoiceQualityCall[]>();
    for (const call of calls) map.set(key(call), [...(map.get(key(call)) ?? []), call]);
    return [...map.entries()].map(([value, items]) => ({ value, items }));
  };
  const trendMap = new Map<string, VoiceQualityCall[]>();
  for (const call of calls) {
    const date = new Date(call.startedAt);
    date.setUTCMinutes(0, 0, 0);
    const key = date.toISOString();
    trendMap.set(key, [...(trendMap.get(key) ?? []), call]);
  }
  const average = (items: VoiceQualityCall[]) => {
    const values = items.flatMap((item) => item.mosLq === null ? [] : [item.mosLq]);
    return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  };
  return {
    totalCalls: calls.length,
    ratedCalls: rated.length,
    averageMos: average(calls),
    poorCalls: distribution.poor,
    unratedCalls: distribution.unrated,
    distribution,
    codecs: group((call) => call.codec ?? 'Unreported')
      .map(({ value, items }) => ({ codec: value ?? 'Unreported', calls: items.length, averageMos: average(items) }))
      .sort((a, b) => b.calls - a.calls),
    branches: group((call) => call.branchId)
      .map(({ value, items }) => ({ branchId: value, calls: items.length, averageMos: average(items) }))
      .sort((a, b) => b.calls - a.calls),
    trend: [...trendMap.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([startedAt, items]) => ({
      startedAt,
      averageMos: average(items),
      ratedCalls: items.filter((item) => item.mosLq !== null).length,
      totalCalls: items.length,
    })),
    worstCalls: rated
      .slice()
      .sort((a, b) => (a.mosLq ?? 5) - (b.mosLq ?? 5))
      .slice(0, 5),
  };
}

function toCsv(calls: VoiceQualityCall[]): string {
  const header = ['Started', 'Ended', 'Caller', 'Callee', 'Direction', 'Disposition', 'Duration seconds', 'Branch ID', 'UCM ID', 'Codec', 'MOS-LQ', 'Jitter ms', 'Packet loss %', 'Latency ms', 'Quality', 'Source', 'External ID'];
  const rows = calls.map((call) => [call.startedAt, call.endedAt ?? '', call.caller, call.callee, call.direction, call.disposition, call.durationSeconds, call.branchId ?? '', call.ucmId ?? '', call.codec ?? '', call.mosLq ?? '', call.jitterMs ?? '', call.packetLossPercent ?? '', call.latencyMs ?? '', call.grade, call.source, call.externalId ?? '']);
  return [header, ...rows].map((row) => row.map((value) => `"${String(value).replaceAll('"', '""')}"`).join(',')).join('\n');
}

function validDate(value: unknown, fallback: Date): Date {
  if (typeof value !== 'string') return fallback;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? fallback : date;
}

function positiveInteger(value: unknown, fallback: number, min: number, max: number): number {
  const parsed = typeof value === 'string' ? Number.parseInt(value, 10) : NaN;
  return Number.isInteger(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}
