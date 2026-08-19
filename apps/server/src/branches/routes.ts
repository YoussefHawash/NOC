import { randomUUID } from 'node:crypto';
import { Router, type Response } from 'express';
import { z } from 'zod';
import type { BranchRepository } from '@noc/db';
import type { Branch } from '@noc/shared';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { logger } from '../config/logger.js';
import type { SettingsService } from '../settings/service.js';

const branchInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  code: z.string().trim().max(40).optional().default(''),
  location: z.string().trim().max(160).optional().default(''),
});

type BranchSource = 'manual' | 'api' | 'unconfigured';

async function branchSource(settings: SettingsService): Promise<BranchSource> {
  const config = await settings.getConfig('branches');
  if (config.source === 'manual' || config.source === 'api') return config.source;
  return 'unconfigured';
}

async function requireManualSource(settings: SettingsService, res: Response): Promise<boolean> {
  const source = await branchSource(settings);
  if (source === 'manual') return true;
  res.status(409).json(
    source === 'api'
      ? {
          error: 'managed_externally',
          message: 'Branches are managed by the configured inventory API',
        }
      : {
          error: 'source_not_configured',
          message: 'Choose an inventory source in Settings before managing branches',
        },
  );
  return false;
}

export function createBranchesRouter(
  settings: SettingsService,
  branches: BranchRepository,
): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (_req, res, next) => {
    try {
      res.json({ branches: await branches.list(), source: await branchSource(settings) });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await requireManualSource(settings, res))) return;
      const parsed = branchInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', message: 'Enter a branch name' });
      }

      const existing = await branches.list();
      if (
        parsed.data.code &&
        existing.some((branch) => branch.code.toLowerCase() === parsed.data.code.toLowerCase())
      ) {
        return res.status(409).json({ error: 'duplicate_code', message: 'Branch code is already in use' });
      }

      const now = new Date().toISOString();
      const branch: Branch = {
        id: randomUUID(),
        ...parsed.data,
        createdAt: now,
        updatedAt: now,
      };
      await branches.put(branch);
      logger.info({ branchId: branch.id, actor: req.user!.email }, 'Branch created');
      res.status(201).json({ branch });
    } catch (error) {
      next(error);
    }
  });

  router.put('/:id', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await requireManualSource(settings, res))) return;
      const current = await branches.get(req.params.id ?? '');
      if (!current) return res.status(404).json({ error: 'not_found', message: 'Branch not found' });

      const parsed = branchInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'invalid_request', message: 'Enter a branch name' });
      }
      const existing = await branches.list();
      if (
        parsed.data.code &&
        existing.some(
          (branch) =>
            branch.id !== current.id &&
            branch.code.toLowerCase() === parsed.data.code.toLowerCase(),
        )
      ) {
        return res.status(409).json({ error: 'duplicate_code', message: 'Branch code is already in use' });
      }

      const branch: Branch = { ...current, ...parsed.data, updatedAt: new Date().toISOString() };
      await branches.put(branch);
      logger.info({ branchId: branch.id, actor: req.user!.email }, 'Branch updated');
      res.json({ branch });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:id', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await requireManualSource(settings, res))) return;
      const branchId = req.params.id ?? '';
      if (!(await branches.delete(branchId))) {
        return res.status(404).json({ error: 'not_found', message: 'Branch not found' });
      }
      logger.info({ branchId, actor: req.user!.email }, 'Branch deleted');
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  return router;
}
