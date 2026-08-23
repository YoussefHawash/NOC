import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { ManagedService, ServiceExecutionMode, ServiceRun } from '@noc/shared';
import type { ServiceControlRepository } from './types.js';

interface ServiceCommand {
  id: string;
  serviceId: string;
  requestedAt: string;
  requestedBy: string;
  status: 'pending' | 'claimed' | 'completed';
}

interface ServiceControlFile {
  services: Record<string, ManagedService>;
  commands: ServiceCommand[];
  runs: ServiceRun[];
}

const EMPTY: ServiceControlFile = { services: {}, commands: [], runs: [] };

/**
 * Local-development adapter for the cross-process service control store.
 * Production uses PostgreSQL; the Python runner understands this same file
 * format so the complete workflow remains usable without infrastructure.
 */
export class JsonFileServiceControlRepository implements ServiceControlRepository {
  private readonly filePath: string;
  private readonly lockPath: string;

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'services.json');
    this.lockPath = `${this.filePath}.lock`;
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    try {
      await fs.access(this.filePath);
    } catch {
      await this.write(EMPTY);
    }
  }

  async list(): Promise<ManagedService[]> {
    const data = await this.read();
    return Object.values(data.services).sort((left, right) => left.name.localeCompare(right.name));
  }

  async get(id: string): Promise<ManagedService | null> {
    return (await this.read()).services[id] ?? null;
  }

  async update(
    id: string,
    patch: { enabled?: boolean; executionMode?: ServiceExecutionMode; intervalSeconds?: number },
    actor: string,
  ): Promise<ManagedService | null> {
    return this.withLock(async () => {
      const data = await this.read();
      const current = data.services[id];
      if (!current) return null;
      const updated: ManagedService = {
        ...current,
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.executionMode === undefined ? {} : { executionMode: patch.executionMode }),
        ...(patch.intervalSeconds === undefined ? {} : { intervalSeconds: patch.intervalSeconds }),
        ...(patch.executionMode === 'on_demand'
          ? { nextRunAt: null }
          : patch.executionMode === 'scheduled'
            ? { nextRunAt: new Date().toISOString() }
            : {}),
        updatedAt: new Date().toISOString(),
        updatedBy: actor,
      };
      data.services[id] = updated;
      await this.write(data);
      return updated;
    });
  }

  async requestRun(serviceId: string, actor: string): Promise<string | null> {
    return this.withLock(async () => {
      const data = await this.read();
      if (!data.services[serviceId]) return null;
      const existing = data.commands.find(
        (command) => command.serviceId === serviceId && command.status !== 'completed',
      );
      if (existing) return existing.id;
      const id = randomUUID();
      data.commands.push({
        id,
        serviceId,
        requestedAt: new Date().toISOString(),
        requestedBy: actor,
        status: 'pending',
      });
      await this.write(data);
      return id;
    });
  }

  async listRuns(serviceId: string, limit: number): Promise<ServiceRun[]> {
    const data = await this.read();
    return data.runs
      .filter((run) => run.serviceId === serviceId)
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt))
      .slice(0, limit);
  }

  private async read(): Promise<ServiceControlFile> {
    try {
      const parsed = JSON.parse(await fs.readFile(this.filePath, 'utf8')) as Partial<ServiceControlFile>;
      return {
        services: parsed.services ?? {},
        commands: parsed.commands ?? [],
        runs: parsed.runs ?? [],
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return structuredClone(EMPTY);
      throw error;
    }
  }

  private async write(data: ServiceControlFile): Promise<void> {
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    await fs.writeFile(temporaryPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    await fs.rename(temporaryPath, this.filePath);
  }

  private async withLock<T>(operation: () => Promise<T>): Promise<T> {
    const deadline = Date.now() + 5_000;
    for (;;) {
      try {
        const handle = await fs.open(this.lockPath, 'wx', 0o600);
        try {
          return await operation();
        } finally {
          await handle.close();
          await fs.unlink(this.lockPath).catch(() => undefined);
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || Date.now() >= deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    }
  }
}
