import { createRequire } from 'node:module';
import path from 'node:path';
import { createModuleStore } from 'net-snmp';
import type { SnmpMibModule, SnmpMibObjectDefinition, SnmpObjectMode } from '@noc/shared';
import type { SnmpMibModuleRecord, SnmpRepository } from '@noc/db';
import { logger } from '../config/logger.js';

/**
 * The MIB library: parsed module definitions an operator browses when choosing
 * what to poll. net-snmp's parser only reads from disk, so every uploaded
 * module is a file under `data/mibs/` and the store is rebuilt from those files
 * — there is no in-memory-only state to lose on restart.
 */

/**
 * The published typings return `any` from `createModuleStore()`. This is the
 * slice of it we use, so the rest of the file stays type-checked.
 */
interface MibModuleStore {
  loadFromFile(fileName: string): void;
  getModule(moduleName: string): Record<string, RawMibEntry> | undefined;
  getModuleNames(includeBase: boolean): string[];
}

interface RawMibEntry {
  ObjectName?: string;
  ModuleName?: string;
  MACRO?: string;
  OID?: string;
  SYNTAX?: string | Record<string, unknown>;
  DESCRIPTION?: string;
  'MAX-ACCESS'?: string;
}

/** Bundled with net-snmp, so the system group and interfaces work on day one. */
const BUILT_IN_MIBS = ['IANAifType-MIB', 'IF-MIB'];

interface LoadedModule {
  /** Repository id for uploaded modules; the module name for built-ins. */
  id: string;
  name: string;
  fileName: string;
  sizeBytes: number;
  uploadedAt: string | null;
  uploadedBy: string | null;
  builtIn: boolean;
  objects: SnmpMibObjectDefinition[];
  unresolvedImports: string[];
}

export class MibParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MibParseError';
  }
}

/** Reads the module name a MIB file declares, without a full parse. */
export function mibModuleName(content: string): string | null {
  return content.match(/^\s*([A-Za-z0-9][\w-]*)\s+DEFINITIONS\s*(?:.|\n)*?::=\s*BEGIN/m)?.[1] ?? null;
}

function bundledMibDir(): string {
  const require = createRequire(import.meta.url);
  return path.join(path.dirname(require.resolve('net-snmp')), 'lib', 'mibs');
}

function syntaxName(syntax: RawMibEntry['SYNTAX']): string | null {
  if (typeof syntax === 'string') return syntax;
  if (syntax && typeof syntax === 'object') return Object.keys(syntax)[0] ?? null;
  return null;
}

function unresolvedImports(entries: Record<string, RawMibEntry>, loaded: Set<string>): string[] {
  const imports = (entries as { IMPORTS?: Record<string, unknown> }).IMPORTS;
  if (!imports || typeof imports !== 'object') return [];
  return Object.keys(imports).filter((name) => !loaded.has(name));
}

/**
 * Turns one parsed module into pollable objects. Table columns have to be
 * walked (every interface is a row); everything else is a single GET.
 */
function objectsOf(entries: Record<string, RawMibEntry>): SnmpMibObjectDefinition[] {
  const tableOids: string[] = [];
  for (const entry of Object.values(entries)) {
    if (entry.OID && syntaxName(entry.SYNTAX)?.startsWith('SEQUENCE OF')) tableOids.push(entry.OID);
  }

  const definitions: SnmpMibObjectDefinition[] = [];
  for (const entry of Object.values(entries)) {
    const oid = entry.OID;
    if (entry.MACRO !== 'OBJECT-TYPE' || !oid || !entry.ObjectName) continue;

    const syntax = syntaxName(entry.SYNTAX);
    const isTable = syntax?.startsWith('SEQUENCE OF') ?? false;
    const access = entry['MAX-ACCESS'] ?? null;
    // Row definitions (`ifEntry`) are neither readable nor walkable on their own.
    if (!isTable && access === 'not-accessible') continue;

    const inTable = tableOids.some((tableOid) => oid.startsWith(`${tableOid}.`));
    const mode: SnmpObjectMode = isTable || inTable ? 'walk' : 'scalar';

    definitions.push({
      module: entry.ModuleName ?? '',
      name: entry.ObjectName,
      oid,
      syntax,
      access,
      description: entry.DESCRIPTION?.replace(/\s+/g, ' ').trim() ?? null,
      mode,
    });
  }

  return definitions.sort((a, b) => a.name.localeCompare(b.name));
}

export class MibLibrary {
  private modules = new Map<string, LoadedModule>();

  constructor(private readonly repo: SnmpRepository) {}

  async init(): Promise<void> {
    await this.rebuild();
  }

  list(): SnmpMibModule[] {
    return [...this.modules.values()]
      // Bundled SMI/type modules define no pollable objects — listing them would
      // only give an operator empty drawers to open.
      .filter((module) => !module.builtIn || module.objects.length > 0)
      .map((module) => ({
        id: module.id,
        name: module.name,
        fileName: module.fileName,
        objectCount: module.objects.length,
        sizeBytes: module.sizeBytes,
        uploadedAt: module.uploadedAt,
        uploadedBy: module.uploadedBy,
        builtIn: module.builtIn,
        unresolvedImports: module.unresolvedImports,
      }))
      .sort((a, b) => Number(b.builtIn) - Number(a.builtIn) || a.name.localeCompare(b.name));
  }

  objects(moduleId: string): SnmpMibObjectDefinition[] | null {
    return this.modules.get(moduleId)?.objects ?? null;
  }

  get(moduleId: string): SnmpMibModule | null {
    return this.list().find((module) => module.id === moduleId) ?? null;
  }

  /**
   * Parses a candidate file alongside everything already loaded and reports
   * what it contains, without touching the live library. Uploads are validated
   * this way so a broken file is rejected with a reason instead of half-loading.
   */
  async inspect(filePath: string): Promise<{ name: string; objectCount: number; unresolvedImports: string[] }> {
    const stored = await this.repo.listMibModules();
    const { store, names: before } = this.buildStore(stored);

    try {
      store.loadFromFile(filePath);
    } catch (error) {
      throw new MibParseError(
        error instanceof Error ? `MIB could not be parsed: ${error.message}` : 'MIB could not be parsed',
      );
    }

    const loaded = new Set(store.getModuleNames(true));
    const name = [...loaded].find((moduleName) => !before.has(moduleName));
    if (!name) throw new MibParseError('No new MIB module definition was found in this file');

    const entries = store.getModule(name) ?? {};
    return {
      name,
      objectCount: objectsOf(entries).length,
      unresolvedImports: unresolvedImports(entries, loaded),
    };
  }

  /** Persists an inspected module and reloads the library so it is usable at once. */
  async save(record: SnmpMibModuleRecord, content: string): Promise<void> {
    await this.repo.saveMibModule(record, content);
    await this.rebuild();
  }

  async remove(moduleId: string): Promise<boolean> {
    const removed = await this.repo.deleteMibModule(moduleId);
    if (removed) await this.rebuild();
    return removed;
  }

  /** Rebuilds the library from disk — the parser has no way to unload a module. */
  async rebuild(): Promise<void> {
    const stored = await this.repo.listMibModules();
    const { store, builtInNames } = this.buildStore(stored);
    const loadedNames = new Set(store.getModuleNames(true));
    const modules = new Map<string, LoadedModule>();

    const add = (id: string, name: string, meta: Omit<LoadedModule, 'id' | 'name' | 'objects' | 'unresolvedImports'>) => {
      const entries = store.getModule(name) ?? {};
      modules.set(id, {
        ...meta,
        id,
        name,
        objects: objectsOf(entries),
        unresolvedImports: unresolvedImports(entries, loadedNames),
      });
    };

    for (const name of builtInNames) {
      add(name, name, {
        fileName: `${name}.mib`,
        sizeBytes: 0,
        uploadedAt: null,
        uploadedBy: null,
        builtIn: true,
      });
    }
    for (const record of stored) {
      add(record.id, record.name, {
        fileName: record.fileName,
        sizeBytes: record.sizeBytes,
        uploadedAt: record.uploadedAt,
        uploadedBy: record.uploadedBy,
        builtIn: false,
      });
    }

    this.modules = modules;
    logger.info({ modules: modules.size }, 'SNMP MIB library loaded');
  }

  private buildStore(stored: SnmpMibModuleRecord[]): {
    store: MibModuleStore;
    builtInNames: Set<string>;
    names: Set<string>;
  } {
    // The typings declare `any` here; assigning to a typed local keeps the
    // untyped surface confined to this one line.
    const store: MibModuleStore = createModuleStore();
    const bundled = bundledMibDir();

    for (const name of BUILT_IN_MIBS) {
      try {
        store.loadFromFile(path.join(bundled, `${name}.mib`));
      } catch (error) {
        logger.warn({ err: error, module: name }, 'Bundled MIB module failed to load');
      }
    }
    const builtInNames = new Set(store.getModuleNames(true));

    for (const record of stored) {
      try {
        store.loadFromFile(this.repo.mibFilePath(record.id));
      } catch (error) {
        // One bad file must not take the library down; it is listed with no objects.
        logger.error({ err: error, module: record.name }, 'Stored MIB module failed to load');
      }
    }

    return { store, builtInNames, names: new Set(store.getModuleNames(true)) };
  }
}
