/**
 * Exports the feature registry as JSON for consumers that cannot import
 * TypeScript — today that is the Python data plane in `services/`.
 *
 * The manifest in `features.ts` stays the single declaration of every feature.
 * This writes a derived, read-only projection of it: exactly the fields needed
 * to resolve configuration (env override -> stored value -> default), and
 * nothing that would tempt anyone to declare a feature here instead.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FEATURES } from '../src/features.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outputFile = path.resolve(here, '../generated/features.json');

const payload = {
  version: 1 as const,
  features: FEATURES.map((feature) => ({
    id: feature.id,
    name: feature.name,
    alwaysOn: feature.alwaysOn ?? false,
    enabledByDefault: feature.enabledByDefault,
    settings: feature.settings.map((field) => ({
      key: field.key,
      type: field.type,
      defaultValue: field.defaultValue ?? null,
      envVar: field.envVar ?? null,
      envOnly: field.envOnly ?? false,
    })),
  })),
};

await fs.mkdir(path.dirname(outputFile), { recursive: true });
await fs.writeFile(outputFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
process.stdout.write(`Wrote ${payload.features.length} feature manifests to ${outputFile}\n`);
