import fs from 'node:fs/promises';
import path from 'node:path';
import type { VoiceQualityCall } from '@noc/shared';
import type { VoiceQualityRepository } from './types.js';

interface VoiceQualityFile {
  version: 1;
  calls: VoiceQualityCall[];
}

export class JsonFileVoiceQualityRepository implements VoiceQualityRepository {
  private readonly file: string;
  private cache: VoiceQualityFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'voice-quality.json') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.cache = await this.read();
  }

  async list(since: string, until: string): Promise<VoiceQualityCall[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.calls)
      .filter((call) => call.startedAt >= since && call.startedAt <= until)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async upsertMany(calls: VoiceQualityCall[]): Promise<number> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const byId = new Map(data.calls.map((call) => [call.id, call]));
      for (const call of calls) byId.set(call.id, call);
      data.calls = [...byId.values()];
      await this.write(data);
      return calls.length;
    });
  }

  async prune(before: string): Promise<number> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.calls.filter((call) => call.startedAt >= before);
      const removed = data.calls.length - next.length;
      if (removed > 0) {
        data.calls = next;
        await this.write(data);
      }
      return removed;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<VoiceQualityFile> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.file, 'utf8')) as Partial<VoiceQualityFile>;
      this.cache = { version: 1, calls: Array.isArray(parsed.calls) ? parsed.calls : [] };
    } catch {
      this.cache = { version: 1, calls: [] };
    }
    return this.cache;
  }

  private async write(data: VoiceQualityFile): Promise<void> {
    const temporaryFile = `${this.file}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.file);
    this.cache = data;
  }
}
