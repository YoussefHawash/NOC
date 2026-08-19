import { Router } from 'express';
import { z } from 'zod';
import {
  FEATURES,
  getFeature,
  type FeaturesResponse,
} from '@noc/shared';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { hasConnectionTest, runConnectionTest, testableFeatureIds } from '../features/index.js';
import { SettingsValidationError, type SettingsService } from './service.js';

const updateSchema = z.object({
  values: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  enabled: z.boolean().optional(),
});

const layoutSchema = z.object({
  sections: z.array(
    z.object({
      id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).max(60),
      label: z.string().trim().min(1).max(60),
    }),
  ).min(1).max(20),
  featureOrder: z.array(z.string()),
  featureSections: z.record(z.string()),
});

/**
 * One generic API for every feature's configuration. Adding a feature to the
 * shared registry is enough — no route changes, no new endpoint.
 */
export function createSettingsRouter(settings: SettingsService): Router {
  const router = Router();

  router.use(requireAuth);

  // Manifests + current state. Any signed-in user may read; secrets are masked.
  router.get('/features', async (_req, res, next) => {
    try {
      const payload: FeaturesResponse = {
        features: FEATURES,
        state: await settings.getStates(),
        layout: await settings.getSidebarLayout(),
        testable: testableFeatureIds(),
      };
      res.json(payload);
    } catch (err) {
      next(err);
    }
  });

  router.put('/layout', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = layoutSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'Sidebar layout is not valid',
        });
      }

      const layout = await settings.updateSidebarLayout(
        parsed.data,
        req.user!.email || req.user!.id,
      );
      res.json({ layout });
    } catch (err) {
      next(err);
    }
  });

  router.get('/features/:id', async (req, res, next) => {
    try {
      const feature = getFeature(req.params.id ?? '');
      if (!feature) return res.status(404).json({ error: 'not_found', message: 'Unknown feature' });
      const state = (await settings.getStates())[feature.id];
      res.json({ feature, state });
    } catch (err) {
      next(err);
    }
  });

  router.put('/features/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const feature = getFeature(req.params.id ?? '');
      if (!feature) return res.status(404).json({ error: 'not_found', message: 'Unknown feature' });

      const parsed = updateSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'Request body is not a valid settings update',
        });
      }

      const state = await settings.update(feature.id, parsed.data, req.user!.email || req.user!.id);
      res.json({ state });
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        return res.status(422).json({
          error: 'validation_failed',
          message: err.message,
          details: err.details,
        });
      }
      next(err);
    }
  });

  router.post('/features/:id/reset', requireRole('admin'), async (req, res, next) => {
    try {
      const feature = getFeature(req.params.id ?? '');
      if (!feature) return res.status(404).json({ error: 'not_found', message: 'Unknown feature' });
      const state = await settings.reset(feature.id, req.user!.email || req.user!.id);
      res.json({ state });
    } catch (err) {
      next(err);
    }
  });

  /**
   * Connectivity check for features that talk to something external.
   * Register a probe in `apps/server/src/features/index.ts` and it appears as a
   * "Test connection" button on the Settings page automatically.
   */
  router.post('/features/:id/test', requireRole('admin'), async (req, res, next) => {
    try {
      const feature = getFeature(req.params.id ?? '');
      if (!feature) return res.status(404).json({ error: 'not_found', message: 'Unknown feature' });

      if (!hasConnectionTest(feature.id)) {
        return res.status(501).json({
          error: 'not_implemented',
          message: `${feature.name} has no connection test yet`,
        });
      }
      res.json(await runConnectionTest(feature.id, settings));
    } catch (err) {
      next(err);
    }
  });

  return router;
}
