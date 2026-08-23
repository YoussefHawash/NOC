import express, { Router, type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import pinoHttp from 'pino-http';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { attachUser } from './auth/middleware.js';
import { createAuthRouter } from './auth/routes.js';
import { createSettingsRouter } from './settings/routes.js';
import { mountFeatureRouters } from './features/index.js';
import { createHealthRouter } from './routes/health.js';
import { createBranchesRouter } from './branches/routes.js';
import { createSnmpRouter } from './snmp/routes.js';
import { createTunnelWatchdogRouter } from './tunnel-watchdog/routes.js';
import { createUcmRouter } from './ucm/routes.js';
import { errorHandler, notFound } from './middleware/error.js';
import type {
  AuditRepository,
  BranchRepository,
  ServiceControlRepository,
  VoiceQualityRepository,
} from '@noc/db';
import type { SnmpService } from './snmp/service.js';
import type { TunnelWatchdogService } from './tunnel-watchdog/service.js';
import type { SettingsService } from './settings/service.js';
import type { UcmService } from './ucm/service.js';
import { createVoiceQualityRouter } from './voice-quality/routes.js';
import { createServicesRouter } from './services/routes.js';

export function createApp(
  settings: SettingsService,
  branches: BranchRepository,
  snmp: SnmpService,
  watchdog: TunnelWatchdogService,
  ucm: UcmService,
  voiceQuality: VoiceQualityRepository,
  services: ServiceControlRepository,
  audit: AuditRepository,
): Express {
  const app = express();

  app.set('trust proxy', 1); // behind a reverse proxy in every real deployment
  app.disable('x-powered-by');

  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(
    cors({
      origin: env.WEB_ORIGIN,
      credentials: true, // the session cookie must travel with XHR
    }),
  );
  // MIB modules are text files that routinely run past a megabyte. Every other
  // endpoint keeps the tight limit; body-parser skips a body already parsed.
  app.use('/api/snmp/mibs', express.json({ limit: '8mb' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/api/healthz' } }));

  app.use(createHealthRouter());

  const api = Router();
  api.use(attachUser);
  api.use('/auth', createAuthRouter());
  api.use('/settings', createSettingsRouter(settings));
  api.use('/branches', createBranchesRouter(settings, branches));
  api.use('/snmp', createSnmpRouter(snmp, services));
  api.use('/tunnel-watchdog', createTunnelWatchdogRouter(settings, watchdog, services));
  api.use('/ucm', createUcmRouter(settings, ucm, services));
  api.use('/voice-quality', createVoiceQualityRouter(settings, voiceQuality));
  api.use('/services', createServicesRouter(services, audit));
  mountFeatureRouters(api, settings);

  app.use('/api', api);

  app.use(notFound);
  app.use(errorHandler);

  return app;
}
