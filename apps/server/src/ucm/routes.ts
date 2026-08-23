import { Router } from 'express';
import { z } from 'zod';
import type { CollectorSeriesResponse } from '@noc/shared';
import type { ServiceControlRepository } from '@noc/db';
import { requireAuth, requireRole } from '../auth/middleware.js';
import type { SettingsService } from '../settings/service.js';
import type { UcmService } from './service.js';
import { UcmNotFoundError } from './service.js';

const endpointSchema = z.string().trim().url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.pathname !== '/';
}, 'Enter a full HTTP(S) API URL, including /api');

/** Optional `?windowSeconds=` on a history read; the service clamps it to retention. */
const windowSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine((value) => value >= 60 && value <= 86_400)
  .optional();

const inputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a UCM name').max(100),
  endpoint: endpointSchema,
  apiUsername: z.string().trim().min(1, 'Enter the API username').max(100),
  password: z.string().max(256).optional(),
  branchId: z.string().uuid().nullable().optional(),
  enabled: z.boolean().optional(),
  verifyTls: z.boolean().optional(),
}).strict();

export function createUcmRouter(
  settings: SettingsService,
  ucm: UcmService,
  services: ServiceControlRepository,
): Router {
  const router = Router();
  router.use(requireAuth);
  router.use(async (_req, res, next) => {
    try {
      if (!(await settings.isEnabled('ucm'))) {
        res.status(403).json({ error: 'feature_disabled', message: 'UCM Fleet is disabled in portal settings' });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').json(await ucm.response());
    } catch (error) {
      next(error);
    }
  });

  /** Fast extension snapshots are stored by their own one-second-capable service. */
  router.get('/extensions', async (_req, res, next) => {
    try {
      if (!(await settings.isEnabled('ucm-extensions'))) {
        return res.status(403).json({
          error: 'feature_disabled',
          message: 'UCM Extension Status is disabled in portal settings',
        });
      }
      res.set('Cache-Control', 'no-store').json(await ucm.extensionsResponse());
    } catch (error) {
      next(error);
    }
  });

  router.post('/appliances', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = inputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid UCM details',
        });
      }
      if (!parsed.data.password) {
        return res.status(400).json({ error: 'password_required', message: 'Enter the UCM API password' });
      }
      const existing = (await ucm.response()).appliances;
      if (existing.some((item) => normalizedEndpoint(item.endpoint) === normalizedEndpoint(parsed.data.endpoint))) {
        return res.status(409).json({ error: 'duplicate_endpoint', message: 'That UCM API endpoint is already configured' });
      }
      const appliance = await ucm.create(parsed.data, req.user!.email);
      res.status(201).json({ appliance });
    } catch (error) {
      next(error);
    }
  });

  router.put('/appliances/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = inputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid UCM details',
        });
      }
      const existing = (await ucm.response()).appliances;
      if (existing.some(
        (item) => item.id !== req.params.id && normalizedEndpoint(item.endpoint) === normalizedEndpoint(parsed.data.endpoint),
      )) {
        return res.status(409).json({ error: 'duplicate_endpoint', message: 'That UCM API endpoint is already configured' });
      }
      res.json({ appliance: await ucm.update(req.params.id ?? '', parsed.data, req.user!.email) });
    } catch (error) {
      if (error instanceof UcmNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  router.delete('/appliances/:id', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await ucm.delete(req.params.id ?? '', req.user!.email))) {
        return res.status(404).json({ error: 'not_found', message: 'UCM not found' });
      }
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  /** The stored sample window. Reads never call the appliance. */
  router.get('/appliances/:id/history', async (req, res, next) => {
    try {
      const ucmId = req.params.id ?? '';
      const parsed = windowSchema.safeParse(req.query.windowSeconds);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'windowSeconds must be a whole number of seconds between 60 and 86400',
        });
      }
      const history = await ucm.history(ucmId, parsed.data);
      const payload: CollectorSeriesResponse = { subjectId: ucmId, ...history };
      res.json(payload);
    } catch (error) {
      if (error instanceof UcmNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  /** Queues the standalone collector; this API process never calls a UCM. */
  router.post('/appliances/:id/collect', requireRole('operator'), async (req, res, next) => {
    try {
      if (!(await ucm.get(req.params.id ?? ''))) {
        return res.status(404).json({ error: 'not_found', message: 'UCM not found' });
      }
      const service = await services.get('ucm');
      if (!service?.enabled) {
        return res.status(409).json({
          error: 'service_disabled',
          message: 'Enable UCM Fleet on the Services page before requesting a run',
        });
      }
      const commandId = await services.requestRun('ucm', req.user!.email || req.user!.id);
      if (!commandId) return res.status(503).json({ error: 'service_unavailable', message: 'UCM service is not registered' });
      res.status(202).json({ commandId, message: 'UCM collection queued' });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

function normalizedEndpoint(value: string): string {
  return value.replace(/\/+$/, '').toLowerCase();
}
