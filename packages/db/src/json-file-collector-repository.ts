import fs from 'node:fs/promises';
import path from 'node:path';
import type { CollectorSample } from '@noc/shared';
import type { CollectorRepository, CollectorSnapshot } from './types.js';

interface SubjectFile<TSnapshot> {
  at: string;
  snapshot: TSnapshot;
  /** Oldest first. */
  samples: CollectorSample[];
}

interface CollectorFile<TSnapshot> {
  version: 1;
  subjects: Record<string, SubjectFile<TSnapshot>>;
}

/**
 * A poll cycle calls `record` once per subject, so writing the file on every
 * call would rewrite the whole window tens of times a cycle. Instead writes are
 * coalesced: the first dirty record arms a timer and everything that lands
 * before it fires goes out in the same write.
 *
 * The cost is up to this much recent monitoring data on an unclean exit, which
 * is the right trade — the next cycle replaces it, and `flush` on shutdown
 * covers the ordinary case.
 */
const FLUSH_INTERVAL_MS = 2_000;

/**
 * The zero-setup collector store: one JSON file per feature, holding the latest
 * snapshot and the retained sample window for every subject.
 */
export class JsonFileCollectorRepository<TSnapshot> implements CollectorRepository<TSnapshot> {
  private readonly file: string;
  private data: CollectorFile<TSnapshot> = { version: 1, subjects: {} };
  private flushTimer: NodeJS.Timeout | null = null;
  private dirty = false;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, namespace: string) {
    this.file = path.join(dataDir, `${namespace}-samples.json`);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.data = await this.read();
  }

  async latestAll(): Promise<CollectorSnapshot<TSnapshot>[]> {
    await this.refreshFromDisk();
    return Object.entries(this.data.subjects).map(([subjectId, subject]) => ({
      subjectId,
      at: subject.at,
      snapshot: structuredClone(subject.snapshot),
    }));
  }

  async record(
    entry: CollectorSnapshot<TSnapshot>,
    sample: CollectorSample | null,
    retainSince: string,
  ): Promise<void> {
    const current = this.data.subjects[entry.subjectId];
    const samples = (current?.samples ?? []).filter((item) => item.at >= retainSince);
    if (sample) samples.push(sample);

    this.data.subjects[entry.subjectId] = {
      at: entry.at,
      snapshot: structuredClone(entry.snapshot),
      samples,
    };
    this.markDirty();
  }

  async series(subjectId: string, since: string): Promise<CollectorSample[]> {
    await this.refreshFromDisk();
    const subject = this.data.subjects[subjectId];
    if (!subject) return [];
    return structuredClone(subject.samples.filter((sample) => sample.at >= since));
  }

  async allSeries(since: string): Promise<Record<string, CollectorSample[]>> {
    await this.refreshFromDisk();
    return Object.fromEntries(
      Object.entries(this.data.subjects).map(([subjectId, subject]) => [
        subjectId,
        structuredClone(subject.samples.filter((sample) => sample.at >= since)),
      ]),
    );
  }

  async forget(subjectId: string): Promise<void> {
    await this.refreshFromDisk();
    if (!(subjectId in this.data.subjects)) return;
    delete this.data.subjects[subjectId];
    this.markDirty();
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    await this.write();
  }

  private markDirty(): void {
    this.dirty = true;
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      void this.flush();
    }, FLUSH_INTERVAL_MS);
    // Monitoring data is never a reason to keep the process alive.
    this.flushTimer.unref();
  }

  /** Python collectors are separate processes, so API reads must observe disk. */
  private async refreshFromDisk(): Promise<void> {
    if (!this.dirty) this.data = await this.read();
  }

  private write(): Promise<void> {
    return this.serialize(async () => {
      const temporaryFile = `${this.file}.tmp`;
      await fs.writeFile(temporaryFile, JSON.stringify(this.data), 'utf8');
      await fs.rename(temporaryFile, this.file);
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<CollectorFile<TSnapshot>> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<CollectorFile<TSnapshot>>;
      const subjects: Record<string, SubjectFile<TSnapshot>> = {};
      for (const [subjectId, subject] of Object.entries(parsed.subjects ?? {})) {
        if (!subject || typeof subject.at !== 'string') continue;
        subjects[subjectId] = {
          at: subject.at,
          snapshot: subject.snapshot,
          samples: Array.isArray(subject.samples) ? subject.samples : [],
        };
      }
      return { version: 1, subjects };
    } catch {
      // A missing or corrupt window is not worth failing a boot over: the next
      // cycle refills it, and refusing to start would take the whole NOC down.
      return { version: 1, subjects: {} };
    }
  }
}
