import fs from 'node:fs/promises';
import path from 'node:path';
import type { UcmApplianceRecord, UcmRepository } from './types.js';
import { normalizeUcmRecord } from './ucm-record.js';

interface UcmFile {
  version: 1;
  appliances: UcmApplianceRecord[];
}

const EMPTY: UcmFile = { version: 1, appliances: [] };

export class JsonFileUcmRepository implements UcmRepository {
  private readonly file: string;
  private cache: UcmFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'ucm.json') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.cache = await this.read();
  }

  async list(): Promise<UcmApplianceRecord[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.appliances).sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<UcmApplianceRecord | null> {
    return (await this.list()).find((appliance) => appliance.id === id) ?? null;
  }

  async put(appliance: UcmApplianceRecord): Promise<UcmApplianceRecord> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const index = data.appliances.findIndex((item) => item.id === appliance.id);
      if (index === -1) data.appliances.push(appliance);
      else data.appliances[index] = appliance;
      await this.write(data);
      return structuredClone(appliance);
    });
  }

  async delete(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.appliances.filter((item) => item.id !== id);
      if (next.length === data.appliances.length) return false;
      data.appliances = next;
      await this.write(data);
      return true;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<UcmFile> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<UcmFile>;
      this.cache = {
        version: 1,
        appliances: Array.isArray(parsed.appliances) ? parsed.appliances.map(normalizeUcmRecord) : [],
      };
    } catch {
      this.cache = structuredClone(EMPTY);
    }
    return this.cache;
  }

  private async write(data: UcmFile): Promise<void> {
    const temporaryFile = `${this.file}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.file);
    this.cache = data;
  }
}
