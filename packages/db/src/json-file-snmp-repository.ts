import fs from 'node:fs/promises';
import path from 'node:path';
import type { SnmpDeviceRecord, SnmpMibModuleRecord, SnmpRepository } from './types.js';

interface SnmpFile {
  version: 1;
  devices: SnmpDeviceRecord[];
  mibs: SnmpMibModuleRecord[];
}

const EMPTY: SnmpFile = { version: 1, devices: [], mibs: [] };

/**
 * Devices and MIB metadata in one JSON file, MIB sources as plain files beside
 * it. The parser can only read modules from disk, so the uploaded text has to
 * live as a file — keeping it under `data/` means one directory to back up.
 */
export class JsonFileSnmpRepository implements SnmpRepository {
  private readonly file: string;
  private readonly mibDir: string;
  private cache: SnmpFile | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(dataDir: string, fileName = 'snmp.json') {
    this.file = path.join(dataDir, fileName);
    this.mibDir = path.join(dataDir, 'mibs');
  }

  async init(): Promise<void> {
    await fs.mkdir(this.mibDir, { recursive: true });
    this.cache = await this.read();
  }

  mibFilePath(id: string): string {
    return path.join(this.mibDir, `${id}.mib`);
  }

  async listDevices(): Promise<SnmpDeviceRecord[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.devices).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getDevice(id: string): Promise<SnmpDeviceRecord | null> {
    const devices = await this.listDevices();
    return devices.find((device) => device.id === id) ?? null;
  }

  async putDevice(device: SnmpDeviceRecord): Promise<SnmpDeviceRecord> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const index = data.devices.findIndex((item) => item.id === device.id);
      if (index === -1) data.devices.push(device);
      else data.devices[index] = device;
      await this.write(data);
      return structuredClone(device);
    });
  }

  async deleteDevice(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.devices.filter((device) => device.id !== id);
      if (next.length === data.devices.length) return false;
      data.devices = next;
      await this.write(data);
      return true;
    });
  }

  async listMibModules(): Promise<SnmpMibModuleRecord[]> {
    const data = this.cache ?? (await this.read());
    return structuredClone(data.mibs).sort((a, b) => a.name.localeCompare(b.name));
  }

  async getMibModule(id: string): Promise<SnmpMibModuleRecord | null> {
    const mibs = await this.listMibModules();
    return mibs.find((mib) => mib.id === id) ?? null;
  }

  async saveMibModule(module: SnmpMibModuleRecord, content: string): Promise<SnmpMibModuleRecord> {
    return this.serialize(async () => {
      await fs.mkdir(this.mibDir, { recursive: true });
      await fs.writeFile(this.mibFilePath(module.id), content, 'utf8');

      const data = this.cache ?? (await this.read());
      const index = data.mibs.findIndex((item) => item.id === module.id);
      if (index === -1) data.mibs.push(module);
      else data.mibs[index] = module;
      await this.write(data);
      return structuredClone(module);
    });
  }

  async deleteMibModule(id: string): Promise<boolean> {
    return this.serialize(async () => {
      const data = this.cache ?? (await this.read());
      const next = data.mibs.filter((mib) => mib.id !== id);
      if (next.length === data.mibs.length) return false;
      data.mibs = next;
      await this.write(data);
      await fs.rm(this.mibFilePath(id), { force: true });
      return true;
    });
  }

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation, operation);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async read(): Promise<SnmpFile> {
    try {
      const raw = await fs.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw) as Partial<SnmpFile>;
      this.cache = {
        version: 1,
        devices: Array.isArray(parsed.devices) ? parsed.devices : [],
        mibs: Array.isArray(parsed.mibs) ? parsed.mibs : [],
      };
    } catch {
      this.cache = structuredClone(EMPTY);
    }
    return this.cache;
  }

  private async write(data: SnmpFile): Promise<void> {
    const temporaryFile = `${this.file}.tmp`;
    await fs.writeFile(temporaryFile, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporaryFile, this.file);
    this.cache = data;
  }
}
