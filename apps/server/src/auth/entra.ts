import crypto from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { AuthUser, Role } from '@noc/shared';
import { env } from '../config/env.js';

/**
 * Microsoft Entra ID (Azure AD) OpenID Connect, authorization-code flow with PKCE.
 *
 * The browser never sees an access token: the code exchange happens server-side
 * and the result becomes an httpOnly session cookie. That keeps tokens out of
 * localStorage and makes XSS far less interesting to an attacker.
 */

function tenant(): string {
  return env.AZURE_TENANT_ID ?? 'common';
}

export function authority(): string {
  return `https://login.microsoftonline.com/${tenant()}`;
}

export const endpoints = {
  authorize: () => `${authority()}/oauth2/v2.0/authorize`,
  token: () => `${authority()}/oauth2/v2.0/token`,
  logout: () => `${authority()}/oauth2/v2.0/logout`,
  jwks: () => `${authority()}/discovery/v2.0/keys`,
  issuer: () => `${authority()}/v2.0`,
};

/** Lazily created so a dev-mode server never reaches out to Microsoft. */
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
function getJwks() {
  jwks ??= createRemoteJWKSet(new URL(endpoints.jwks()));
  return jwks;
}

export interface PendingLogin {
  state: string;
  nonce: string;
  codeVerifier: string;
  returnTo: string;
}

export function createPendingLogin(returnTo: string): PendingLogin {
  return {
    state: crypto.randomBytes(16).toString('base64url'),
    nonce: crypto.randomBytes(16).toString('base64url'),
    codeVerifier: crypto.randomBytes(32).toString('base64url'),
    returnTo,
  };
}

function challengeFor(verifier: string): string {
  return crypto.createHash('sha256').update(verifier).digest('base64url');
}

export function buildAuthorizeUrl(pending: PendingLogin): string {
  const url = new URL(endpoints.authorize());
  url.searchParams.set('client_id', env.AZURE_CLIENT_ID ?? '');
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', env.AZURE_REDIRECT_URI);
  url.searchParams.set('response_mode', 'query');
  url.searchParams.set('scope', 'openid profile email offline_access User.Read');
  url.searchParams.set('state', pending.state);
  url.searchParams.set('nonce', pending.nonce);
  url.searchParams.set('code_challenge', challengeFor(pending.codeVerifier));
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

interface TokenResponse {
  id_token: string;
  access_token: string;
  refresh_token?: string;
  expires_in: number;
}

export async function exchangeCode(code: string, codeVerifier: string): Promise<TokenResponse> {
  const body = new URLSearchParams({
    client_id: env.AZURE_CLIENT_ID ?? '',
    client_secret: env.AZURE_CLIENT_SECRET ?? '',
    grant_type: 'authorization_code',
    code,
    redirect_uri: env.AZURE_REDIRECT_URI,
    code_verifier: codeVerifier,
    scope: 'openid profile email offline_access User.Read',
  });

  const res = await fetch(endpoints.token(), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Entra token exchange failed (${res.status}): ${detail.slice(0, 500)}`);
  }
  return (await res.json()) as TokenResponse;
}

export interface EntraClaims extends JWTPayload {
  oid?: string;
  tid?: string;
  name?: string;
  preferred_username?: string;
  email?: string;
  roles?: string[];
  groups?: string[];
}

export async function verifyIdToken(idToken: string, nonce: string): Promise<EntraClaims> {
  const { payload } = await jwtVerify(idToken, getJwks(), {
    issuer: endpoints.issuer(),
    audience: env.AZURE_CLIENT_ID,
    clockTolerance: 60,
  });

  const claims = payload as EntraClaims;
  if (claims.nonce !== nonce) throw new Error('ID token nonce mismatch');
  return claims;
}

/**
 * Maps Entra app roles onto portal roles. Anything unrecognised falls back to
 * `defaultRole`, which an admin can change on the Settings page.
 */
export function toAuthUser(claims: EntraClaims, defaultRole: Role): AuthUser {
  const granted = [...(claims.roles ?? []), ...(claims.groups ?? [])];
  const has = (needle: string) => granted.some((r) => r.toLowerCase() === needle.toLowerCase());

  let role: Role = defaultRole;
  if (has(env.ENTRA_OPERATOR_ROLE)) role = 'operator';
  if (has(env.ENTRA_ADMIN_ROLE)) role = 'admin';

  return {
    id: claims.oid ?? claims.sub ?? 'unknown',
    email: claims.email ?? claims.preferred_username ?? '',
    name: claims.name ?? claims.preferred_username ?? 'Unknown user',
    role,
    claims: granted,
    tenantId: claims.tid ?? null,
    source: 'entra',
  };
}

export function buildLogoutUrl(postLogoutRedirect: string): string {
  const url = new URL(endpoints.logout());
  url.searchParams.set('post_logout_redirect_uri', postLogoutRedirect);
  return url.toString();
}

/** The account used when AUTH_MODE=dev, so the portal is usable before SSO exists. */
export const DEV_USER: AuthUser = {
  id: 'dev-local-admin',
  email: 'dev@localhost',
  name: 'Local Developer',
  role: 'admin',
  claims: ['NOC.Admin'],
  tenantId: null,
  source: 'dev',
};
