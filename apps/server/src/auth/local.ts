import crypto from 'node:crypto';
import type { AuthUser } from '@noc/shared';
import { env, localLoginEnabled } from '../config/env.js';

/**
 * Break-glass local superadmin.
 *
 * Exists so the portal is usable before Entra SSO is configured, and so a
 * broken IdP can never lock every admin out. It is intentionally boring:
 * one account, from the environment, always `admin`.
 *
 * Hash a password with:
 *   node -e "const c=require('crypto');const s=c.randomBytes(16);console.log('scrypt:'+s.toString('hex')+':'+c.scryptSync(process.argv[1],s,64).toString('hex'))" 'your-password'
 */

export function superadminUser(): AuthUser {
  return {
    id: 'local-superadmin',
    email: env.SUPERADMIN_EMAIL ?? 'superadmin@localhost',
    name: env.SUPERADMIN_NAME,
    role: 'admin',
    claims: ['NOC.Admin'],
    tenantId: null,
    source: 'local',
  };
}

function timingSafeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) {
    // Still burn a comparison so length differences are not measurably faster.
    crypto.timingSafeEqual(bufA, bufA);
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPassword(candidate: string): boolean {
  const hash = env.SUPERADMIN_PASSWORD_HASH;
  if (hash) {
    const [scheme, saltHex, digestHex] = hash.split(':');
    if (scheme !== 'scrypt' || !saltHex || !digestHex) return false;
    const derived = crypto.scryptSync(candidate, Buffer.from(saltHex, 'hex'), digestHex.length / 2);
    return timingSafeEqual(derived.toString('hex'), digestHex);
  }
  if (env.SUPERADMIN_PASSWORD) return timingSafeEqual(candidate, env.SUPERADMIN_PASSWORD);
  return false;
}

/* ------------------------------------------------------------------ */
/* Throttling — a password endpoint on the public internet needs one   */
/* ------------------------------------------------------------------ */

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 15 * 60_000;
const attempts = new Map<string, { count: number; firstAt: number }>();

export function throttleStatus(key: string): { blocked: boolean; retryAfterSeconds: number } {
  const record = attempts.get(key);
  if (!record) return { blocked: false, retryAfterSeconds: 0 };

  const age = Date.now() - record.firstAt;
  if (age > WINDOW_MS) {
    attempts.delete(key);
    return { blocked: false, retryAfterSeconds: 0 };
  }
  return {
    blocked: record.count >= MAX_ATTEMPTS,
    retryAfterSeconds: Math.ceil((WINDOW_MS - age) / 1000),
  };
}

function recordFailure(key: string): void {
  const record = attempts.get(key);
  if (!record || Date.now() - record.firstAt > WINDOW_MS) {
    attempts.set(key, { count: 1, firstAt: Date.now() });
    return;
  }
  record.count += 1;
}

export type LocalLoginOutcome =
  | { ok: true; user: AuthUser }
  | { ok: false; reason: 'disabled' | 'invalid' | 'throttled'; retryAfterSeconds?: number };

export function attemptLocalLogin(email: string, password: string, clientKey: string): LocalLoginOutcome {
  if (!localLoginEnabled) return { ok: false, reason: 'disabled' };

  const throttle = throttleStatus(clientKey);
  if (throttle.blocked) {
    return { ok: false, reason: 'throttled', retryAfterSeconds: throttle.retryAfterSeconds };
  }

  const emailMatches = timingSafeEqual(
    email.trim().toLowerCase(),
    (env.SUPERADMIN_EMAIL ?? '').trim().toLowerCase(),
  );
  const passwordMatches = verifyPassword(password);

  if (!emailMatches || !passwordMatches) {
    recordFailure(clientKey);
    return { ok: false, reason: 'invalid' };
  }

  attempts.delete(clientKey);
  return { ok: true, user: superadminUser() };
}
