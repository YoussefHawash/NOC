import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  SNMP_AUTH_PROTOCOLS,
  SNMP_DEVICE_CATEGORIES,
  SNMP_PRIV_PROTOCOLS,
  SNMP_SECURITY_LEVELS,
  SNMP_VERSIONS,
  type CollectorSeriesResponse,
  type SnmpDeviceDetailResponse,
  type SnmpDevicesResponse,
} from '@noc/shared';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { logger } from '../config/logger.js';
import { ManualCollectThrottledError } from '../collectors/store.js';
import { MibParseError, mibModuleName } from './mib-library.js';
import { STARTER_OBJECTS } from './presets.js';
import { SnmpAgentInstallError, SnmpDeviceNotFoundError, type SnmpService } from './service.js';

/** Same rule as Diagnostics: a hostname or a literal IP, nothing else. */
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
  .trim()
  .refine((host) => isIP(host) !== 0 || isHostname(host), 'Enter a valid hostname or IP address');

const credential = (label: string) =>
  z
    .string()
    .max(200)
    .optional()
    .refine((value) => !value || value.length >= 8, `${label} must be at least 8 characters`);

const deviceSchema = z.object({
  name: z.string().trim().min(1, 'Enter a device name').max(120),
  category: z.enum(SNMP_DEVICE_CATEGORIES).optional(),
  host: hostSchema,
  port: z.number().int().min(1).max(65_535).optional(),
  version: z.enum(SNMP_VERSIONS).optional(),
  description: z.string().trim().max(500).optional(),
  enabled: z.boolean().optional(),
  branchId: z.string().max(64).nullable().optional(),
  community: z.string().max(200).optional(),
  securityName: z.string().trim().max(64).optional(),
  securityLevel: z.enum(SNMP_SECURITY_LEVELS).optional(),
  authProtocol: z.enum(SNMP_AUTH_PROTOCOLS).optional(),
  authKey: credential('Authentication key'),
  privProtocol: z.enum(SNMP_PRIV_PROTOCOLS).optional(),
  privKey: credential('Privacy key'),
});

const objectSchema = z.object({
  label: z.string().trim().min(1, 'Enter a label').max(120),
  oid: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)+$/, 'OID must be dotted numbers, for example 1.3.6.1.2.1.1.3.0'),
  mode: z.enum(['scalar', 'walk']).optional(),
  module: z.string().max(120).nullable().optional(),
  name: z.string().max(120).nullable().optional(),
  unit: z.string().max(24).nullable().optional(),
  description: z.string().max(2000).nullable().optional(),
});

/** Optional `?windowSeconds=` on a history read; the service clamps it to retention. */
const windowSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .refine((value) => value >= 60 && value <= 86_400)
  .optional();

const mibUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  content: z.string().min(1, 'The file is empty'),
});

/** Zod issues keyed by field, so the form can render them against the input. */
function fieldErrors(error: z.ZodError): Record<string, string> {
  const details: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    details[key] ??= issue.message;
  }
  return details;
}

export function createSnmpRouter(snmp: SnmpService): Router {
  const router = Router();
  router.use(requireAuth);

  router.get('/', async (_req, res, next) => {
    try {
      const devices = await snmp.listDevices();
      const payload: SnmpDevicesResponse = {
        devices,
        statuses: snmp.allStatuses(devices.map((device) => device.id)),
        poller: await snmp.pollerInfo(),
      };
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.get('/starter-objects', (_req, res) => {
    res.json({ objects: STARTER_OBJECTS });
  });

  router.post('/agent/install', requireRole('admin'), async (req, res, next) => {
    try {
      res.json(await snmp.installLocalAgent(req.user!.email || req.user!.id));
    } catch (error) {
      if (error instanceof SnmpAgentInstallError) {
        const status = error.code === 'not_allowed' ? 403 : error.code === 'busy' ? 409 : 422;
        return res.status(status).json({ error: error.code, message: error.message });
      }
      next(error);
    }
  });

  /* ---------------------------------------------------------------- */
  /* MIB library                                                       */
  /* ---------------------------------------------------------------- */

  router.get('/mibs', (_req, res) => {
    res.json({ modules: snmp.library.list() });
  });

  router.get('/mibs/:id/objects', (req, res) => {
    const id = req.params.id ?? '';
    const objects = snmp.library.objects(id);
    if (!objects) return res.status(404).json({ error: 'not_found', message: 'MIB module not loaded' });
    res.json({ module: snmp.library.get(id), objects });
  });

  router.post('/mibs', requireRole('admin'), async (req, res, next) => {
    const parsed = mibUploadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'invalid_request',
        message: 'Choose a MIB file to upload',
        details: fieldErrors(parsed.error),
      });
    }

    const name = mibModuleName(parsed.data.content);
    if (!name) {
      return res.status(422).json({
        error: 'invalid_mib',
        message: 'This is not a MIB module: no "<NAME> DEFINITIONS ::= BEGIN" was found in the file',
      });
    }
    if (snmp.library.list().some((module) => module.name === name)) {
      return res.status(409).json({
        error: 'duplicate_module',
        message: `${name} is already in the library. Remove it first to replace it.`,
      });
    }

    // Parse a throwaway copy first: a file that breaks the parser must never
    // reach data/, where it would be re-loaded on every restart.
    const scratch = path.join(os.tmpdir(), `noc-mib-${randomUUID()}.mib`);
    try {
      await fs.writeFile(scratch, parsed.data.content, 'utf8');
      const inspected = await snmp.library.inspect(scratch);
      await snmp.library.save(
        {
          id: randomUUID(),
          name: inspected.name,
          fileName: path.basename(parsed.data.fileName),
          sizeBytes: Buffer.byteLength(parsed.data.content, 'utf8'),
          uploadedAt: new Date().toISOString(),
          uploadedBy: req.user!.email || req.user!.id,
        },
        parsed.data.content,
      );

      logger.info({ module: inspected.name, actor: req.user!.email }, 'MIB module uploaded');
      res.status(201).json({ module: snmp.library.list().find((item) => item.name === inspected.name) });
    } catch (error) {
      if (error instanceof MibParseError) {
        return res.status(422).json({ error: 'invalid_mib', message: error.message });
      }
      next(error);
    } finally {
      await fs.rm(scratch, { force: true });
    }
  });

  router.delete('/mibs/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const id = req.params.id ?? '';
      const module = snmp.library.get(id);
      if (!module) return res.status(404).json({ error: 'not_found', message: 'MIB module not found' });
      if (module.builtIn) {
        return res.status(409).json({
          error: 'built_in',
          message: `${module.name} ships with the portal and cannot be removed`,
        });
      }

      await snmp.library.remove(id);
      logger.info({ module: module.name, actor: req.user!.email }, 'MIB module removed');
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  /* ---------------------------------------------------------------- */
  /* Devices                                                           */
  /* ---------------------------------------------------------------- */

  router.post('/devices', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = deviceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'Check the device details',
          details: fieldErrors(parsed.error),
        });
      }
      const device = await snmp.createDevice(parsed.data, req.user!.email || req.user!.id);
      logger.info({ deviceId: device.id, actor: req.user!.email }, 'SNMP device created');
      res.status(201).json({ device });
    } catch (error) {
      next(error);
    }
  });

  router.get('/devices/:id', async (req, res, next) => {
    try {
      const device = await snmp.getDevice(req.params.id ?? '');
      if (!device) return res.status(404).json({ error: 'not_found', message: 'Device not found' });
      const payload: SnmpDeviceDetailResponse = {
        device,
        status: snmp.statusFor(device.id),
        poller: await snmp.pollerInfo(),
      };
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  router.put('/devices/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = deviceSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'Check the device details',
          details: fieldErrors(parsed.error),
        });
      }
      const device = await snmp.updateDevice(req.params.id ?? '', parsed.data, req.user!.email || req.user!.id);
      logger.info({ deviceId: device.id, actor: req.user!.email }, 'SNMP device updated');
      res.json({ device });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/devices/:id', requireRole('admin'), async (req, res, next) => {
    try {
      const deviceId = req.params.id ?? '';
      if (!(await snmp.deleteDevice(deviceId, req.user!.email || req.user!.id))) {
        return res.status(404).json({ error: 'not_found', message: 'Device not found' });
      }
      logger.info({ deviceId, actor: req.user!.email }, 'SNMP device deleted');
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  });

  router.post('/devices/:id/objects', requireRole('admin'), async (req, res, next) => {
    try {
      const parsed = objectSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'Check the object details',
          details: fieldErrors(parsed.error),
        });
      }
      const device = await snmp.addObject(
        req.params.id ?? '',
        parsed.data,
        req.user!.email || req.user!.id,
      );
      res.status(201).json({ device });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/devices/:id/objects/:objectId', requireRole('admin'), async (req, res, next) => {
    try {
      const device = await snmp.removeObject(
        req.params.id ?? '',
        req.params.objectId ?? '',
        req.user!.email || req.user!.id,
      );
      if (!device) return res.status(404).json({ error: 'not_found', message: 'Object not found' });
      res.json({ device });
    } catch (error) {
      next(error);
    }
  });

  /**
   * The stored sample window. Reads never touch the device — the poller filled
   * this on its own schedule.
   */
  router.get('/devices/:id/history', async (req, res, next) => {
    try {
      const deviceId = req.params.id ?? '';
      const parsed = windowSchema.safeParse(req.query.windowSeconds);
      if (!parsed.success) {
        return res.status(400).json({
          error: 'invalid_request',
          message: 'windowSeconds must be a whole number of seconds between 60 and 86400',
        });
      }
      const history = await snmp.history(deviceId, parsed.data);
      const payload: CollectorSeriesResponse = { subjectId: deviceId, ...history };
      res.json(payload);
    } catch (error) {
      next(error);
    }
  });

  /**
   * Runs a collection now rather than waiting for the next cycle. This is the
   * only path from the browser that reaches a device, and it is throttled per
   * device so a refresh loop cannot turn into a flood.
   */
  router.post('/devices/:id/collect', requireRole('operator'), async (req, res, next) => {
    try {
      res.json({ status: await snmp.collectNow(req.params.id ?? '') });
    } catch (error) {
      if (error instanceof ManualCollectThrottledError) {
        return res
          .set('Retry-After', String(error.retryAfterSeconds))
          .status(429)
          .json({
            error: 'too_soon',
            message: `This device was just collected. Try again in ${error.retryAfterSeconds}s.`,
            retryAfterSeconds: error.retryAfterSeconds,
          });
      }
      next(error);
    }
  });

  router.post('/devices/:id/test', requireRole('operator'), async (req, res, next) => {
    try {
      const result = await snmp.probe(req.params.id ?? '');
      res.json(result);
    } catch (error) {
      if (error instanceof ManualCollectThrottledError) {
        return res
          .set('Retry-After', String(error.retryAfterSeconds))
          .status(429)
          .json({
            error: 'too_soon',
            message: `This device was just tested. Try again in ${error.retryAfterSeconds}s.`,
            retryAfterSeconds: error.retryAfterSeconds,
          });
      }
      next(error);
    }
  });

  // A device id that no longer exists is a 404, not a 500.
  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof SnmpDeviceNotFoundError) {
      res.status(404).json({ error: 'not_found', message: 'Device not found' });
      return;
    }
    next(error);
  });

  return router;
}
