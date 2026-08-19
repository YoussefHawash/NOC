import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import type { SettingsService } from '../settings/service.js';
import type { UcmService } from './service.js';
import { UcmNotFoundError } from './service.js';

const endpointSchema = z.string().trim().url().refine((value) => {
  const url = new URL(value);
  return (url.protocol === 'http:' || url.protocol === 'https:') && url.pathname !== '/';
}, 'Enter a full HTTP(S) API URL, including /api');

const inputSchema = z.object({
  name: z.string().trim().min(1, 'Enter a UCM name').max(100),
  endpoint: endpointSchema,
  apiUsername: z.string().trim().min(1, 'Enter the API username').max(100),
  password: z.string().max(256).optional(),
  branchId: z.string().uuid().nullable().optional(),
  enabled: z.boolean().optional(),
  verifyTls: z.boolean().optional(),
}).strict();

export function createUcmRouter(settings: SettingsService, ucm: UcmService): Router {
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

  router.post('/appliances/:id/poll', requireRole('operator'), async (req, res, next) => {
    try {
      res.json({ status: await ucm.poll(req.params.id ?? '') });
    } catch (error) {
      if (error instanceof UcmNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  return router;
}

function normalizedEndpoint(value: string): string {
  return value.replace(/\/+$/, '').toLowerCase();
}
