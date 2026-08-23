import { Router } from 'express';
import { z } from 'zod';
import type { AuditRepository, ServiceControlRepository } from '@noc/db';
import type { ManagedService, ServicesResponse } from '@noc/shared';
import { requireAuth, requireRole } from '../auth/middleware.js';

const RUNNER_STALE_AFTER_SECONDS = 15;

const updateSchema = z
  .object({
    enabled: z.boolean().optional(),
    executionMode: z.enum(['scheduled', 'on_demand']).optional(),
    intervalSeconds: z.number().int().min(5).max(86_400).optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.enabled !== undefined ||
      value.executionMode !== undefined ||
      value.intervalSeconds !== undefined,
  );

function currentStatus(service: ManagedService): ManagedService {
  if (!service.enabled) return { ...service, status: 'disabled', nextRunAt: null };
  const heartbeat = service.lastHeartbeatAt ? new Date(service.lastHeartbeatAt).getTime() : 0;
  if (!heartbeat || Date.now() - heartbeat > RUNNER_STALE_AFTER_SECONDS * 1000) {
    return { ...service, status: 'stale', nextRunAt: null };
  }
  return service;
}

export function createServicesRouter(
  services: ServiceControlRepository,
  audit: AuditRepository,
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (_req, res, next) => {
    try {
      const payload: ServicesResponse = {
        services: (await services.list()).map(currentStatus),
        runnerStaleAfterSeconds: RUNNER_STALE_AFTER_SECONDS,
      };
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get('/:id/runs', async (req, res, next) => {
    try {
      const service = await services.get(req.params.id ?? '');
      if (!service) return res.status(404).json({ error: 'not_found', message: 'Unknown service' });
      const limit = Math.min(Math.max(Number(req.query.limit) || 20, 1), 100);
      res.json({ runs: await services.listRuns(service.id, limit) });
    } catch (error) {
      next(error);
    }
  });

  router.patch('/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(422).json({
          error: 'validation_failed',
          message: 'Choose Scheduled or On demand, with a cycle time between 5 seconds and 24 hours',
        });
      }
      const actor = req.user!.email || req.user!.id;
      const service = await services.update(req.params.id ?? '', parsed.data, actor);
      if (!service) return res.status(404).json({ error: 'not_found', message: 'Unknown service' });
      await audit.append({
        at: new Date().toISOString(),
        actor,
        action: 'service.update',
        target: service.id,
        detail: { changedKeys: Object.keys(parsed.data) },
      });
      res.json({ service: currentStatus(service) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/:id/run', requireRole('operator'), async (req, res, next) => {
    try {
      const actor = req.user!.email || req.user!.id;
      const service = await services.get(req.params.id ?? '');
      if (!service) return res.status(404).json({ error: 'not_found', message: 'Unknown service' });
      if (!service.enabled) {
        return res.status(409).json({
          error: 'service_disabled',
          message: 'Enable this service before requesting an immediate run',
        });
      }
      const commandId = await services.requestRun(service.id, actor);
      if (!commandId) return res.status(404).json({ error: 'not_found', message: 'Unknown service' });
      await audit.append({
        at: new Date().toISOString(),
        actor,
        action: 'service.run_requested',
        target: service.id,
        detail: { commandId },
      });
      res.status(202).json({ commandId, message: 'Immediate run queued' });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
