import { SignJWT, jwtVerify } from 'jose';
import type { Request, Response } from 'express';
import type { AuthUser } from '@noc/shared';
import { env, isProduction } from '../config/env.js';

const secret = new TextEncoder().encode(env.SESSION_SECRET);
const ISSUER = 'noc-portal';

export interface SessionPayload {
  user: AuthUser;
  expiresAt: string;
}

export async function issueSession(res: Response, user: AuthUser, hours = env.SESSION_HOURS): Promise<void> {
  const expires = new Date(Date.now() + hours * 3600_000);

  const token = await new SignJWT({ user: user as unknown as Record<string, unknown> })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setSubject(user.id)
    .setIssuedAt()
    .setExpirationTime(Math.floor(expires.getTime() / 1000))
    .sign(secret);

  res.cookie(env.SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    expires,
    path: '/',
  });
}

export async function readSession(req: Request): Promise<SessionPayload | null> {
  const token = req.cookies?.[env.SESSION_COOKIE_NAME];
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER });
    const user = payload.user as AuthUser | undefined;
    if (!user) return null;
    return { user, expiresAt: new Date((payload.exp ?? 0) * 1000).toISOString() };
  } catch {
    return null;
  }
}

export function clearSession(res: Response): void {
  res.clearCookie(env.SESSION_COOKIE_NAME, { path: '/' });
}

/* -------------------------------------------------------------------- */
/* Short-lived cookie holding the in-flight OIDC handshake (state/PKCE)  */
/* -------------------------------------------------------------------- */

const LOGIN_COOKIE = 'noc_login';

export async function stashPendingLogin(res: Response, pending: Record<string, string>): Promise<void> {
  const token = await new SignJWT(pending)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(ISSUER)
    .setIssuedAt()
    .setExpirationTime('10m')
    .sign(secret);

  res.cookie(LOGIN_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction,
    maxAge: 10 * 60_000,
    path: '/',
  });
}

export async function takePendingLogin(req: Request, res: Response): Promise<Record<string, string> | null> {
  const token = req.cookies?.[LOGIN_COOKIE];
  res.clearCookie(LOGIN_COOKIE, { path: '/' });
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, secret, { issuer: ISSUER });
    return payload as Record<string, string>;
  } catch {
    return null;
  }
}
