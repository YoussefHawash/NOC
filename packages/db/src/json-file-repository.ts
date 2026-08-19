import fs from 'node:fs/promises';
import path from 'node:path';
import type { AuditEntry, AuditRepository, SettingsPatch, SettingsRepository, StoredFeature } from './types.js';

interface SettingsFile {
  version: 1;
  features: Record<string, StoredFeature>;
}

const EMPTY: SettingsFile = { version: 1, features: {} };

/**
 * Zero-dependency settings storage: a single JSON file, written atomically.
 *
 * Good enough for a single-node deployment and for getting started. Swap it for
 * `PostgresSettingsRepository` (same interface) before running more than one
 * server replica — see ARCHITECTURE.md.
 */
export class JsonFileSettingsRepository implements SettingsRepository {
  private readonly file: string;
  private cache: SettingsFile | null = null;
  /** Serialises writes so concurrent PUTs cannot interleave. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'settings.json') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.cache = await this.read();
  }

  async getAll(): Promise<Record<string, StoredFeature>> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.features);
  }

  async get(featureId: string): Promise<StoredFeature | null> {
    const all = await this.getAll();
    return all[featureId] ?? null;
  }

  async put(featureId: string, patch: SettingsPatch): Promise<StoredFeature> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const current: StoredFeature = data.features[featureId] ?? {
        enabled: false,
        values: {},
        updatedAt: null,
        updatedBy: null,
      };

      const next: StoredFeature = {
        enabled: patch.enabled ?? current.enabled,
        values: { ...current.values, ...(patch.values ?? {}) },
        updatedAt: new Date().toISOString(),
        updatedBy: patch.updatedBy ?? current.updatedBy,
      };

      data.features[featureId] = next;
      await this.write(data);
      return structuredClone(next);
    });
  }

  async reset(featureId: string): Promise<void> {
    await this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      delete data.features[featureId];
      await this.write(data);
    });
  }

  private serialize<T>(op: () => Promise<T>): Promise<T> {
    const run = this.queue.then(op, op);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<SettingsFile> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as SettingsFile;
      this.cache = { version: 1, features: parsed.features ?? {} };
    } catch {
      // Missing or corrupt file: start clean rather than refusing to boot.
      this.cache = structuredClone(EMPTY);
    }
    return this.cache;
  }

  private async write(data: SettingsFile): Promise<void> {
    const tmp = `${this.file}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(tmp, this.file);
    this.cache = data;
  }
}

/** Append-only audit log, one JSON object per line. */
export class JsonlAuditRepository implements AuditRepository {
  private readonly file: string;

  constructor(dataDir: string, fileName = 'audit.log') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
  }

  async append(entry: AuditEntry): Promise<void> {
    await fs.appendFile(this.file, `${JSON.stringify(entry)}\n`, 'utf8');
  }

  async list(limit = 100): Promise<AuditEntry[]> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      return raw
        .split('\n')
        .filter(Boolean)
        .slice(-limit)
        .reverse()
        .map((line) => JSON.parse(line) as AuditEntry);
    } catch {
      return [];
    }
  }
}
