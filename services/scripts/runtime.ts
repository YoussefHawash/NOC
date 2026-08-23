import {
  JsonFileBranchRepository,
  JsonFileCollectorRepository,
  JsonFileServiceControlRepository,
  JsonFileSettingsRepository,
  JsonFileSnmpRepository,
  JsonFileTunnelWatchdogRepository,
  JsonFileUcmRepository,
  JsonFileVoiceQualityRepository,
  JsonlAuditRepository,
  createPostgresRepositories,
  parseEncryptionKey,
  type CollectorRepository,
} from '../../packages/db/src/index.js';
import type { SnmpDeviceStatus, UcmApplianceStatus } from '../../packages/shared/src/index.js';
import { env } from '../../apps/server/src/config/env.js';
import { SettingsService } from '../../apps/server/src/settings/service.js';
import { CollectorStore } from '../../apps/server/src/collectors/store.js';
import { SnmpService } from '../../apps/server/src/snmp/service.js';
import {
  TunnelWatchdogService,
  type TunnelSnapshot,
} from '../../apps/server/src/tunnel-watchdog/service.js';
import { UcmService } from '../../apps/server/src/ucm/service.js';

/** Builds the data-plane objects without creating an Express application. */
export async function createCollectorRuntime() {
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

  await Promise.all([
    repositories.settings.init(),
    repositories.snmp.init(),
    repositories.watchdog.init(),
    repositories.ucm.init(),
    repositories.audit.init(),
    repositories.services.init(),
  ]);

  const snmpSamples = repositories.collector<SnmpDeviceStatus>('snmp-monitoring');
  const watchdogSamples = repositories.collector<TunnelSnapshot>('tunnel-watchdog');
  const ucmSamples = repositories.collector<UcmApplianceStatus>('ucm');
  await Promise.all([snmpSamples.init(), watchdogSamples.init(), ucmSamples.init()]);

  const settings = new SettingsService(
    repositories.settings,
    repositories.audit,
    parseEncryptionKey(env.SETTINGS_ENCRYPTION_KEY),
  );
  const watchdog = new TunnelWatchdogService(
    repositories.watchdog,
    settings,
    repositories.audit,
    new CollectorStore(watchdogSamples),
    repositories.services,
  );
  const snmp = new SnmpService(
    repositories.snmp,
    settings,
    repositories.audit,
    parseEncryptionKey(env.SETTINGS_ENCRYPTION_KEY),
    new CollectorStore(snmpSamples),
    repositories.services,
  );
  const ucm = new UcmService(
    repositories.ucm,
    settings,
    repositories.audit,
    parseEncryptionKey(env.SETTINGS_ENCRYPTION_KEY),
    watchdog,
    new CollectorStore(ucmSamples),
    repositories.services,
  );

  return {
    snmp,
    watchdog,
    ucm,
    close: async () => {
      await Promise.all([snmpSamples.flush(), watchdogSamples.flush(), ucmSamples.flush()]);
      await repositories.disconnect();
    },
  };
}

export async function runStandalone(
  select: (runtime: Awaited<ReturnType<typeof createCollectorRuntime>>) => {
    init(): Promise<void>;
    runServiceCycle(): Promise<Record<string, unknown>>;
  },
): Promise<void> {
  const runtime = await createCollectorRuntime();
  try {
    const service = select(runtime);
    await service.init();
    const result = await service.runServiceCycle();
    process.stdout.write(`NOC_SERVICE_RESULT=${JSON.stringify(result)}\n`);
  } finally {
    await runtime.close();
  }
}
