import {
  FEATURES,
  getFeature,
  normalizeSidebarLayout,
  type FeatureManifest,
  type FeatureState,
  type SettingField,
  type SettingValue,
  type SettingValueOut,
  type SidebarLayout,
} from '@noc/shared';
import {
  decryptSecret,
  encryptSecret,
  isEncrypted,
  type AuditRepository,
  type SettingsRepository,
  type StoredValue,
} from '@noc/db';
import { logger } from '../config/logger.js';

export class SettingsValidationError extends Error {
  constructor(readonly details: Record<string, string>) {
    super('One or more settings are invalid');
    this.name = 'SettingsValidationError';
  }
}

const SIDEBAR_LAYOUT_STORAGE_ID = '__sidebar-layout';

/** Convention for overriding any setting from the environment. */
export function envVarNameFor(featureId: string, field: SettingField): string {
  if (field.envVar) return field.envVar;
  const norm = (s: string) => s.replace(/[^a-zA-Z0-9]+/g, '_').replace(/([a-z0-9])([A-Z])/g, '$1_$2').toUpperCase();
  return `NOC_${norm(featureId)}_${norm(field.key)}`;
}

/**
 * Resolution order for every setting, highest priority first:
 *   1. environment variable   (locked in the UI — infrastructure owns it)
 *   2. value stored via the Settings page
 *   3. `defaultValue` from the manifest
 *   4. null
 */
export class SettingsService {
  constructor(
    private readonly repo: SettingsRepository,
    private readonly audit: AuditRepository,
    private readonly encryptionKey: Buffer,
  ) {}

  /* ---------------------------------------------------------------- */
  /* Reads                                                             */
  /* ---------------------------------------------------------------- */

  /** Everything the Settings page needs, with secrets replaced by placeholders. */
  async getStates(): Promise<Record<string, FeatureState>> {
    const stored = await this.repo.getAll();
    const states: Record<string, FeatureState> = {};

    for (const feature of FEATURES) {
      const row = stored[feature.id];
      const values: Record<string, SettingValueOut> = {};
      const lockedKeys: string[] = [];
      let configured = true;

      for (const field of feature.settings) {
        const envValue = process.env[envVarNameFor(feature.id, field)];
        const hasEnv = envValue !== undefined && envValue !== '';
        if (hasEnv || field.envOnly) lockedKeys.push(field.key);

        const raw = hasEnv ? envValue : (row?.values[field.key] ?? field.defaultValue ?? null);

        if (field.type === 'secret') {
          values[field.key] = { __secret: true, isSet: raw !== null && raw !== '' && raw !== undefined };
        } else {
          values[field.key] = coerceOut(field, raw);
        }

        if (field.required && (raw === null || raw === undefined || raw === '')) configured = false;
      }

      states[feature.id] = {
        id: feature.id,
        enabled: feature.alwaysOn ? true : (row?.enabled ?? feature.enabledByDefault),
        configured,
        lockedKeys,
        values,
        updatedAt: row?.updatedAt ?? null,
        updatedBy: row?.updatedBy ?? null,
      };
    }

    return states;
  }

  async getSidebarLayout(): Promise<SidebarLayout> {
    const row = await this.repo.get(SIDEBAR_LAYOUT_STORAGE_ID);
    const raw = row?.values.layout;
    if (typeof raw !== 'string') return normalizeSidebarLayout();

    try {
      return normalizeSidebarLayout(JSON.parse(raw) as Partial<SidebarLayout>);
    } catch {
      logger.warn('Saved sidebar layout is invalid; using manifest order');
      return normalizeSidebarLayout();
    }
  }

  /**
   * Fully resolved config for feature code to consume — secrets decrypted.
   * Never send the result of this to the browser.
   */
  async getConfig<T extends Record<string, SettingValue> = Record<string, SettingValue>>(
    featureId: string,
  ): Promise<T> {
    const feature = getFeature(featureId);
    if (!feature) throw new Error(`Unknown feature: ${featureId}`);

    const row = await this.repo.get(featureId);
    const out: Record<string, SettingValue> = {};

    for (const field of feature.settings) {
      const envValue = process.env[envVarNameFor(featureId, field)];
      const hasEnv = envValue !== undefined && envValue !== '';
      let raw: StoredValue | undefined = hasEnv ? envValue : row?.values[field.key];

      if (raw === undefined || raw === null) raw = (field.defaultValue as StoredValue) ?? null;
      if (typeof raw === 'string' && isEncrypted(raw)) {
        try {
          raw = decryptSecret(raw, this.encryptionKey);
        } catch (err) {
          logger.error({ featureId, key: field.key, err }, 'Failed to decrypt setting');
          raw = null;
        }
      }
      out[field.key] = coerceOut(field, raw);
    }

    return out as T;
  }

  async isEnabled(featureId: string): Promise<boolean> {
    const feature = getFeature(featureId);
    if (!feature) return false;
    if (feature.alwaysOn) return true;
    const row = await this.repo.get(featureId);
    return row?.enabled ?? feature.enabledByDefault;
  }

  /* ---------------------------------------------------------------- */
  /* Writes                                                            */
  /* ---------------------------------------------------------------- */

  async update(
    featureId: string,
    input: { values?: Record<string, SettingValue>; enabled?: boolean },
    actor: string,
  ): Promise<FeatureState> {
    const feature = getFeature(featureId);
    if (!feature) throw new SettingsValidationError({ _: `Unknown feature: ${featureId}` });

    const { values, details } = this.validate(feature, input.values ?? {});
    if (Object.keys(details).length > 0) throw new SettingsValidationError(details);

    if (feature.alwaysOn && input.enabled === false) {
      throw new SettingsValidationError({ _: `${feature.name} cannot be disabled` });
    }

    await this.repo.put(featureId, {
      values,
      enabled: input.enabled,
      updatedBy: actor,
    });

    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action: 'settings.update',
      target: featureId,
      // Keys only — values may be secret.
      detail: { keys: Object.keys(values), enabled: input.enabled },
    });

    const states = await this.getStates();
    return states[featureId]!;
  }

  async updateSidebarLayout(layout: SidebarLayout, actor: string): Promise<SidebarLayout> {
    const normalized = normalizeSidebarLayout(layout);
    await this.repo.put(SIDEBAR_LAYOUT_STORAGE_ID, {
      enabled: true,
      values: { layout: JSON.stringify(normalized) },
      updatedBy: actor,
    });
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action: 'settings.sidebar-layout.update',
      target: SIDEBAR_LAYOUT_STORAGE_ID,
      detail: { featureCount: normalized.featureOrder.length },
    });
    return normalized;
  }

  async reset(featureId: string, actor: string): Promise<FeatureState> {
    await this.repo.reset(featureId);
    await this.audit.append({
      at: new Date().toISOString(),
      actor,
      action: 'settings.reset',
      target: featureId,
    });
    const states = await this.getStates();
    return states[featureId]!;
  }

  /* ---------------------------------------------------------------- */
  /* Validation                                                        */
  /* ---------------------------------------------------------------- */

  private validate(
    feature: FeatureManifest,
    input: Record<string, SettingValue>,
  ): { values: Record<string, StoredValue>; details: Record<string, string> } {
    const values: Record<string, StoredValue> = {};
    const details: Record<string, string> = {};

    for (const [key, incoming] of Object.entries(input)) {
      const field = feature.settings.find((f) => f.key === key);
      if (!field) {
        details[key] = 'Unknown setting';
        continue;
      }
      if (field.envOnly) {
        // Silently ignore rather than fail: the UI renders these read-only.
        continue;
      }

      // An untouched secret arrives as undefined/null and must not clear the stored one.
      if (field.type === 'secret' && (incoming === null || incoming === undefined)) continue;

      if (incoming === '' || incoming === null) {
        if (field.required) {
          details[key] = `${field.label} is required`;
          continue;
        }
        values[key] = null;
        continue;
      }

      switch (field.type) {
        case 'number':
        case 'duration': {
          const num = Number(incoming);
          if (!Number.isFinite(num)) {
            details[key] = `${field.label} must be a number`;
            break;
          }
          if (field.min !== undefined && num < field.min) {
            details[key] = `${field.label} must be at least ${field.min}`;
            break;
          }
          if (field.max !== undefined && num > field.max) {
            details[key] = `${field.label} must be at most ${field.max}`;
            break;
          }
          values[key] = num;
          break;
        }
        case 'boolean': {
          values[key] = incoming === true || incoming === 'true';
          break;
        }
        case 'url': {
          const str = String(incoming).trim();
          try {
            const url = new URL(str);
            if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
            values[key] = str;
          } catch {
            details[key] = `${field.label} must be a valid http(s) URL`;
          }
          break;
        }
        case 'select': {
          const str = String(incoming);
          if (field.options && !field.options.some((o) => o.value === str)) {
            details[key] = `${field.label} must be one of: ${field.options.map((o) => o.value).join(', ')}`;
            break;
          }
          values[key] = str;
          break;
        }
        case 'image': {
          const str = String(incoming);
          const match = /^data:(image\/(?:png|jpeg|webp));base64,([a-zA-Z0-9+/]+={0,2})$/.exec(str);
          if (!match?.[1] || !match[2]) {
            details[key] = `${field.label} must be a PNG, JPEG or WebP image`;
            break;
          }
          const bytes = Buffer.from(match[2], 'base64');
          if (field.maxBytes !== undefined && bytes.length > field.maxBytes) {
            details[key] = `${field.label} must be smaller than ${Math.round(field.maxBytes / 1024)} KB`;
            break;
          }
          const isPng = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
          const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
          const isWebp = bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP';
          if (
            (match[1] === 'image/png' && !isPng) ||
            (match[1] === 'image/jpeg' && !isJpeg) ||
            (match[1] === 'image/webp' && !isWebp)
          ) {
            details[key] = `${field.label} content does not match its file type`;
            break;
          }
          values[key] = str;
          break;
        }
        case 'secret': {
          values[key] = encryptSecret(String(incoming), this.encryptionKey);
          break;
        }
        default: {
          values[key] = String(incoming);
        }
      }
    }

    return { values, details };
  }
}

/** Normalises a stored/env value into the type the manifest promises. */
function coerceOut(field: SettingField, raw: unknown): SettingValue {
  if (raw === null || raw === undefined) return null;
  switch (field.type) {
    case 'number':
    case 'duration': {
      const num = Number(raw);
      return Number.isFinite(num) ? num : null;
    }
    case 'boolean':
      return raw === true || raw === 'true';
    default:
      return String(raw);
  }
}
