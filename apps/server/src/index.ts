import {
  JsonFileBranchRepository,
  JsonFileCollectorRepository,
  JsonFileSettingsRepository,
  JsonFileServiceControlRepository,
  JsonFileSnmpRepository,
  JsonFileTunnelWatchdogRepository,
  JsonFileUcmRepository,
  JsonFileVoiceQualityRepository,
  JsonlAuditRepository,
  createPostgresRepositories,
  parseEncryptionKey,
  type CollectorRepository,
} from '@noc/db';
import type { SnmpDeviceStatus, UcmApplianceStatus } from '@noc/shared';
import { assertProductionSafety, entraConfigured, env, localLoginEnabled } from './config/env.js';
import { logger } from './config/logger.js';
import { SettingsService } from './settings/service.js';
import { createApp } from './app.js';
import { CollectorStore } from './collectors/store.js';
import { SnmpService } from './snmp/service.js';
import { TunnelWatchdogService, type TunnelSnapshot } from './tunnel-watchdog/service.js';
import { UcmService } from './ucm/service.js';

async function main(): Promise<void> {
  assertProductionSafety();

  const repositories = env.DATABASE_URL
    ? createPostgresRepositories(env.DATABASE_URL, env.DATA_DIR)
    : {
        settings: new JsonFileSettingsRepository(env.DATA_DIR),
        branches: new JsonFileBranchRepository(env.DATA_DIR),
        snmp: new JsonFileSnmpRepository(env.DATA_DIR),
        watchdog: new JsonFileTunnelWatchdogRepository(env.DATA_DIR),
        ucm: new JsonFileUcmRepository(env.DATA_DIR),
        voiceQuality: new JsonFileVoiceQualityRepository(env.DATA_DIR),
        audit: new JsonlAuditRepository(env.DATA_DIR),
        services: new JsonFileServiceControlRepository(env.DATA_DIR),
        collector: <TSnapshot>(namespace: string): CollectorRepository<TSnapshot> =>
          new JsonFileCollectorRepository<TSnapshot>(env.DATA_DIR, namespace),
        disconnect: async () => undefined,
      };
  const {
    settings: settingsRepo,
    branches: branchesRepo,
    snmp: snmpRepo,
    watchdog: watchdogRepo,
    ucm: ucmRepo,
    voiceQuality: voiceQualityRepo,
    audit: auditRepo,
    services: servicesRepo,
  } = repositories;
  await Promise.all([
    settingsRepo.init(),
    branchesRepo.init(),
    snmpRepo.init(),
    watchdogRepo.init(),
    ucmRepo.init(),
    voiceQualityRepo.init(),
    auditRepo.init(),
    servicesRepo.init(),
  ]);

  // One collector window per feature, namespaced by feature id. Pollers write
  // here on their schedule; every read endpoint serves from here, so browser
  // traffic never becomes traffic against the monitored fleet.
  const snmpSamples = repositories.collector<SnmpDeviceStatus>('snmp-monitoring');
  const watchdogSamples = repositories.collector<TunnelSnapshot>('tunnel-watchdog');
  const ucmSamples = repositories.collector<UcmApplianceStatus>('ucm');
  await Promise.all([snmpSamples.init(), watchdogSamples.init(), ucmSamples.init()]);

  const encryptionKey = parseEncryptionKey(env.SETTINGS_ENCRYPTION_KEY);
  const settings = new SettingsService(settingsRepo, auditRepo, encryptionKey);
  const snmp = new SnmpService(
    snmpRepo,
    settings,
    auditRepo,
    encryptionKey,
    new CollectorStore(snmpSamples),
    servicesRepo,
  );
  const watchdog = new TunnelWatchdogService(
    watchdogRepo,
    settings,
    auditRepo,
    new CollectorStore(watchdogSamples),
    servicesRepo,
  );
  const ucm = new UcmService(
    ucmRepo,
    settings,
    auditRepo,
    encryptionKey,
    watchdog,
    new CollectorStore(ucmSamples),
    servicesRepo,
  );
  await Promise.all([snmp.init(), watchdog.init(), ucm.init()]);

  const app = createApp(
    settings,
    branchesRepo,
    snmp,
    watchdog,
    ucm,
    voiceQualityRepo,
    servicesRepo,
    auditRepo,
  );

  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        authMode: env.AUTH_MODE,
        ssoConfigured: entraConfigured,
        localLoginEnabled,
        webOrigin: env.WEB_ORIGIN,
        dataDir: env.DATA_DIR,
        storage: env.DATABASE_URL ? 'postgresql' : 'json',
      },
      `NOC API listening on http://localhost:${env.PORT}`,
    );

    if (env.AUTH_MODE === 'dev') {
      logger.warn('AUTH_MODE=dev — every request is treated as a local admin. Never use this in production.');
    }
    if (localLoginEnabled) {
      logger.warn(
        `Local superadmin sign-in is enabled for ${env.SUPERADMIN_EMAIL}. Disable it once Entra SSO is verified.`,
      );
    }
  });

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down');
    snmp.stop();
    watchdog.stop();
    ucm.stop();
    server.close(() => {
      // Flush the buffered sample windows before the connection goes away,
      // otherwise a clean restart loses the last few seconds of collection.
      void Promise.all([snmpSamples.flush(), watchdogSamples.flush(), ucmSamples.flush()])
        .catch((err) => logger.error({ err }, 'Failed to flush collector stores on shutdown'))
        .then(() => repositories.disconnect())
        .finally(() => process.exit(0));
    });
    // Don't hang forever on a stuck connection.
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.fatal({ err }, 'Failed to start server');
  process.exit(1);
});
