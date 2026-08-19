import { Router } from 'express';
import { env, entraConfigured, localLoginEnabled } from '../config/env.js';

const startedAt = Date.now();

export function createHealthRouter(): Router {
  const router = Router();

  // Liveness: is the process up? Keep it dependency-free.
  router.get('/healthz', (_req, res) => {
    res.json({ status: 'ok', uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000) });
  });

  // Readiness: is it safe to send traffic here?
  router.get('/readyz', (_req, res) => {
    const ready = env.AUTH_MODE === 'dev' || entraConfigured || localLoginEnabled;
    res.status(ready ? 200 : 503).json({
      status: ready ? 'ready' : 'degraded',
      authMode: env.AUTH_MODE,
      ssoConfigured: entraConfigured,
      localLoginEnabled,
      version: process.env.npm_package_version ?? '0.1.0',
    });
  });

  return router;
}
