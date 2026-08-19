import fs from 'node:fs/promises';
import path from 'node:path';
import type { Branch } from '@noc/shared';
import type { BranchRepository } from './types.js';

interface BranchesFile {
  version: 1;
  branches: Branch[];
}

const EMPTY: BranchesFile = { version: 1, branches: [] };

export class JsonFileBranchRepository implements BranchRepository {
  private readonly file: string;
  private cache: BranchesFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'branches.json') {
    this.file = path.join(dataDir, fileName);
  }

  async init(): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    this.cache = await this.read();
  }

  async list(): Promise<Branch[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.branches).sort((a, b) => a.name.localeCompare(b.name));
  }

  async get(id: string): Promise<Branch | null> {
    const branches = await this.list();
    return branches.find((branch) => branch.id === id) ?? null;
  }

  async put(branch: Branch): Promise<Branch> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const index = data.branches.findIndex((item) => item.id === branch.id);
      if (index === -1) data.branches.push(branch);
      else data.branches[index] = branch;
      await this.write(data);
      return structuredClone(branch);
    });
  }

  async delete(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.branches.filter((branch) => branch.id !== id);
      if (next.length === data.branches.length) return false;
      data.branches = next;
      await this.write(data);
      return true;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<BranchesFile> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as BranchesFile;
      this.cache = { version: 1, branches: Array.isArray(parsed.branches) ? parsed.branches : [] };
    } catch {
      this.cache = structuredClone(EMPTY);
    }
    return this.cache;
  }

  private async write(data: BranchesFile): Promise<void> {
    const temporaryFile = `${this.file}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.file);
    this.cache = data;
  }
}
