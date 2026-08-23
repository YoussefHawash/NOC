import { isIP } from 'node:net';
import { Router } from 'express';
import { z } from 'zod';
import type { TunnelWatchdogService } from './service.js';
import type { ServiceControlRepository } from '@noc/db';
import { TunnelNotFoundError, TunnelProbeNotFoundError } from './service.js';
import { requireAuth, requireRole } from '../auth/middleware.js';
import type { CollectorSeriesResponse } from '@noc/shared';
import type { SettingsService } from '../settings/service.js';

const tunnelInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a tunnel name').max(80),
    firewallIp: z.string().trim().refine((value) => isIP(value) !== 0, 'Enter a valid IPv4 or IPv6 address'),
    branchId: z.string().uuid().nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

function isHostname(value: string): boolean {
  if (!value || value.length > 253) return false;
  return value.split('.').every(
    (label) =>
      label.length > 0 &&
      label.length <= 63 &&
      /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?$/.test(label),
  );
}

/** Optional `?windowSeconds=` on a history read; the service clamps it to retention. */
const windowSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine((value) => value >= 60 && value <= 86_400)
  .optional();

const probeInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Enter a probe name').max(80),
    target: z.string().trim().refine(
      (value) => isIP(value) !== 0 || isHostname(value),
      'Enter a valid hostname or IP address',
    ),
    protocol: z.enum(['icmp', 'tcp']),
    port: z.number().int().min(1).max(65_535).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.protocol === 'tcp' && value.port == null) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ['port'], message: 'Enter a TCP port' });
    }
  });

export function createTunnelWatchdogRouter(
  settings: SettingsService,
  watchdog: TunnelWatchdogService,
  services: ServiceControlRepository,
): Router {
  const router = Router();
  router.use(requireAuth);
  router.use(async (_req, res, next) => {
    try {
      if (!(await settings.isEnabled('tunnel-watchdog'))) {
        res.status(403).json({
          error: 'feature_disabled',
          message: 'Tunnel Watchdog is disabled in portal settings',
        });
        return;
      }
      next();
    } catch (error) {
      next(error);
    }
  });

  router.get('/', async (_req, res, next) => {
    try {
      res.set('Cache-Control', 'no-store').json(await watchdog.response());
    } catch (error) {
      next(error);
    }
  });

  router.post('/tunnels', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = tunnelInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid tunnel details',
        });
      }
      const existing = (await watchdog.response()).tunnels;
      if (existing.some((tunnel) => tunnel.firewallIp === parsed.data.firewallIp)) {
        return res.status(409).json({
          error: 'duplicate_firewall',
          message: 'That firewall is already being watched',
        });
      }
      const tunnel = await watchdog.create(parsed.data, req.user!.email);
      res.status(201).json({ tunnel });
    } catch (error) {
      next(error);
    }
  });

  router.put('/tunnels/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = tunnelInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid tunnel details',
        });
      }
      const existing = (await watchdog.response()).tunnels;
      if (existing.some((tunnel) => tunnel.id !== req.params.id && tunnel.firewallIp === parsed.data.firewallIp)) {
        return res.status(409).json({
          error: 'duplicate_firewall',
          message: 'That firewall is already being watched',
        });
      }
      res.json({ tunnel: await watchdog.update(req.params.id ?? '', parsed.data, req.user!.email) });
    } catch (error) {
      if (error instanceof TunnelNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  router.post('/tunnels/:id/probes', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = probeInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid probe details',
        });
      }
      const tunnel = (await watchdog.response()).tunnels.find((item) => item.id === req.params.id);
      if (!tunnel) return res.status(404).json({ error: 'not_found', message: 'Tunnel not found' });
      if (tunnel.probes.some((probe) =>
        probe.target === parsed.data.target &&
        probe.protocol === parsed.data.protocol &&
        probe.port === (parsed.data.protocol === 'tcp' ? (parsed.data.port ?? null) : null)
      )) {
        return res.status(409).json({
          error: 'duplicate_probe',
          message: 'That target is already being probed with the same protocol',
        });
      }
      const probe = await watchdog.addProbe(tunnel.id, parsed.data, req.user!.email);
      res.status(201).json({ probe });
    } catch (error) {
      next(error);
    }
  });

  router.put('/tunnels/:id/probes/:probeId', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = probeInputSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: parsed.error.issues[0]?.message ?? 'Enter valid probe details',
        });
      }
      const tunnel = (await watchdog.response()).tunnels.find((item) => item.id === req.params.id);
      if (!tunnel) return res.status(404).json({ error: 'not_found', message: 'Tunnel not found' });
      if (tunnel.probes.some((probe) =>
        probe.id !== req.params.probeId &&
        probe.target === parsed.data.target &&
        probe.protocol === parsed.data.protocol &&
        probe.port === (parsed.data.protocol === 'tcp' ? (parsed.data.port ?? null) : null)
      )) {
        return res.status(409).json({
          error: 'duplicate_probe',
          message: 'That target is already being probed with the same protocol',
        });
      }
      const probe = await watchdog.updateProbe(
        tunnel.id,
        req.params.probeId ?? '',
        parsed.data,
        req.user!.email,
      );
      res.json({ probe });
    } catch (error) {
      if (error instanceof TunnelNotFoundError || error instanceof TunnelProbeNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  router.delete('/tunnels/:id/probes/:probeId', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await watchdog.deleteProbe(req.params.id ?? '', req.params.probeId ?? '', req.user!.email))) {
        return res.status(404).json({ error: 'not_found', message: 'Probe not found' });
      }
      res.status(204).send();
    } catch (error) {
      if (error instanceof TunnelNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  router.delete('/tunnels/:id', requireRole('admin'), async (req, res, next) => {
    try {
      if (!(await watchdog.delete(req.params.id ?? '', req.user!.email))) {
        return res.status(404).json({ error: 'not_found', message: 'Tunnel not found' });
      }
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  /** The stored per-check window. Reads never ping anything. */
  router.get('/tunnels/:id/history', async (req, res, next) => {
    try {
      const tunnelId = req.params.id ?? '';
      const parsed = windowSchema.safeParse(req.query.windowSeconds);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'windowSeconds must be a whole number of seconds between 60 and 86400',
        });
      }
      const history = await watchdog.history(tunnelId, parsed.data);
      const payload: CollectorSeriesResponse = { subjectId: tunnelId, ...history };
      res.json(payload);
    } catch (error) {
      if (error instanceof TunnelNotFoundError) {
        return res.status(404).json({ error: 'not_found', message: error.message });
      }
      next(error);
    }
  });

  /** Queues the standalone collector; this API process never pings a tunnel. */
  router.post('/tunnels/:id/collect', requireRole('operator'), async (req, res, next) => {
    try {
      const tunnel = (await watchdog.response()).tunnels.find((item) => item.id === req.params.id);
      if (!tunnel) return res.status(404).json({ error: 'not_found', message: 'Tunnel not found' });
      const service = await services.get('tunnel-watchdog');
      if (!service?.enabled) {
        return res.status(409).json({
          error: 'service_disabled',
          message: 'Enable Tunnel Watchdog on the Services page before requesting a run',
        });
      }
      const commandId = await services.requestRun('tunnel-watchdog', req.user!.email || req.user!.id);
      if (!commandId) return res.status(503).json({ error: 'service_unavailable', message: 'Tunnel service is not registered' });
      res.status(202).json({ commandId, message: 'Tunnel checks queued' });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
