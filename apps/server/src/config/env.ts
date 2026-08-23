import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');

// Root .env wins for shared values; a package-local .env can override in dev.
loadDotenv({ path: path.join(repoRoot, '.env') });
loadDotenv({ path: path.join(repoRoot, 'apps/server/.env'), override: true });

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  /** Origin of the web client, used for CORS and post-login redirects. */
  WEB_ORIGIN: z.string().url().default('http://localhost:5173'),

  /**
   * `dev`   - no Entra required; every request is a local admin. Never in production.
   * `entra` - real Microsoft Entra ID SSO.
   */
  AUTH_MODE: z.enum(['dev', 'entra']).default('dev'),

  AZURE_TENANT_ID: z.string().optional(),
  AZURE_CLIENT_ID: z.string().optional(),
  AZURE_CLIENT_SECRET: z.string().optional(),
  AZURE_REDIRECT_URI: z.string().url().default('http://localhost:4000/api/auth/callback'),
  ENTRA_ADMIN_ROLE: z.string().default('NOC.Admin'),
  ENTRA_OPERATOR_ROLE: z.string().default('NOC.Operator'),

  /**
   * Break-glass local superadmin. Lets you into the portal before Entra SSO is
   * configured (and back in if it ever breaks). Leave the password blank to
   * disable local login entirely.
   */
  SUPERADMIN_EMAIL: z.string().optional(),
  SUPERADMIN_PASSWORD: z.string().optional(),
  /** Preferred over the plaintext password. Format: `scrypt:<saltHex>:<hashHex>`. */
  SUPERADMIN_PASSWORD_HASH: z.string().optional(),
  SUPERADMIN_NAME: z.string().default('Super Admin'),

  /** HMAC key for the session cookie. Rotating it signs everyone out. */
  SESSION_SECRET: z.string().min(32).default('dev-only-session-secret-change-me-please-32'),
  SESSION_COOKIE_NAME: z.string().default('noc_session'),
  SESSION_HOURS: z.coerce.number().int().positive().max(168).default(8),

  /** 32-byte key, hex or base64, for AES-256-GCM encryption of stored secrets. */
  SETTINGS_ENCRYPTION_KEY: z.string().optional(),

  /** When set, Prisma/PostgreSQL replaces the local JSON repositories. */
  DATABASE_URL: z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
    z.string().url().optional(),
  ),

  // Relative paths resolve against the repo root, not the server's cwd, so
  // `DATA_DIR=./data` means the same thing however the process was started.
  DATA_DIR: z
    .string()
    .default('data')
    .transform((dir) => path.resolve(repoRoot, dir)),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

export const env = parsed.data;

export const isProduction = env.NODE_ENV === 'production';

/** True when Entra SSO has everything it needs to run. */
export const entraConfigured = Boolean(
  env.AZURE_TENANT_ID && env.AZURE_CLIENT_ID && env.AZURE_CLIENT_SECRET,
);

/** True when the break-glass superadmin can sign in with a password. */
export const localLoginEnabled = Boolean(
  env.SUPERADMIN_EMAIL && (env.SUPERADMIN_PASSWORD || env.SUPERADMIN_PASSWORD_HASH),
);

/**
 * Guardrails: a production deployment must never fall back to the dev account,
 * and must never encrypt secrets with a key it derived from nothing.
 */
export function assertProductionSafety(): void {
  if (!isProduction) return;

  const problems: string[] = [];
  if (env.AUTH_MODE === 'dev') problems.push('AUTH_MODE=dev is not allowed in production');
  if (env.AUTH_MODE === 'entra' && !entraConfigured && !localLoginEnabled) {
    problems.push('AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET are required');
  }
  if (localLoginEnabled && env.SUPERADMIN_PASSWORD && !env.SUPERADMIN_PASSWORD_HASH) {
    problems.push(
      'SUPERADMIN_PASSWORD (plaintext) is not allowed in production — use SUPERADMIN_PASSWORD_HASH',
    );
  }
  if (env.SESSION_SECRET.startsWith('dev-only-')) problems.push('SESSION_SECRET must be set');
  if (!env.SETTINGS_ENCRYPTION_KEY) problems.push('SETTINGS_ENCRYPTION_KEY must be set');

  if (problems.length > 0) {
    console.error(`Refusing to start in production:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    process.exit(1);
  }
}
