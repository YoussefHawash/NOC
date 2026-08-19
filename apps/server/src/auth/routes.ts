import { Router } from 'express';
import { z } from 'zod';
import type { SessionInfo } from '@noc/shared';
import { env, entraConfigured, localLoginEnabled } from '../config/env.js';
import { logger } from '../config/logger.js';
import {
  DEV_USER,
  buildAuthorizeUrl,
  buildLogoutUrl,
  createPendingLogin,
  exchangeCode,
  toAuthUser,
  verifyIdToken,
} from './entra.js';
import { attemptLocalLogin } from './local.js';
import { clearSession, issueSession, readSession, stashPendingLogin, takePendingLogin } from './session.js';
import { requireAuth } from './middleware.js';

/** Only allow redirects back into our own web origin. */
function safeReturnTo(raw: unknown): string {
  const fallback = env.WEB_ORIGIN;
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try {
    const url = new URL(raw, env.WEB_ORIGIN);
    return url.origin === new URL(env.WEB_ORIGIN).origin ? url.toString() : fallback;
  } catch {
    return fallback;
  }
}

export function createAuthRouter(): Router {
  const router = Router();

  router.get('/session', async (req, res) => {
    const session = env.AUTH_MODE === 'dev' ? null : await readSession(req);
    const info: SessionInfo = {
      authenticated: Boolean(req.user),
      user: req.user ?? null,
      authMode: env.AUTH_MODE,
      ssoConfigured: entraConfigured,
      localLoginEnabled,
      expiresAt: session?.expiresAt ?? null,
    };
    res.json(info);
  });

  router.get('/login', async (req, res) => {
    if (env.AUTH_MODE === 'dev') {
      await issueSession(res, DEV_USER);
      return res.redirect(safeReturnTo(req.query.returnTo));
    }
    if (!entraConfigured) {
      return res.status(503).json({
        error: 'sso_not_configured',
        message:
          'Microsoft Entra SSO is not configured. Set AZURE_TENANT_ID, AZURE_CLIENT_ID and AZURE_CLIENT_SECRET.',
      });
    }

    const pending = createPendingLogin(safeReturnTo(req.query.returnTo));
    await stashPendingLogin(res, { ...pending });
    res.redirect(buildAuthorizeUrl(pending));
  });

  router.get('/callback', async (req, res) => {
    const pending = await takePendingLogin(req, res);
    const { code, state, error, error_description: errorDescription } = req.query;

    if (error) {
      logger.warn({ error, errorDescription }, 'Entra returned an error at the callback');
      return res.redirect(`${env.WEB_ORIGIN}/login?error=${encodeURIComponent(String(error))}`);
    }
    if (!pending || typeof code !== 'string' || state !== pending.state) {
      return res.redirect(`${env.WEB_ORIGIN}/login?error=invalid_state`);
    }

    try {
      const tokens = await exchangeCode(code, pending.codeVerifier!);
      const claims = await verifyIdToken(tokens.id_token, pending.nonce!);

      const user = toAuthUser(claims, 'viewer');
      await issueSession(res, user);
      logger.info({ user: user.email, role: user.role }, 'Signed in via Entra ID');

      res.redirect(safeReturnTo(pending.returnTo));
    } catch (err) {
      logger.error({ err }, 'Entra callback failed');
      res.redirect(`${env.WEB_ORIGIN}/login?error=exchange_failed`);
    }
  });

  /**
   * Break-glass sign-in for the superadmin defined in the environment.
   * Keep it available until Entra SSO is configured and verified, then remove
   * SUPERADMIN_PASSWORD from the environment to switch it off.
   */
  router.post('/login/local', async (req, res) => {
    if (!localLoginEnabled) {
      return res.status(404).json({
        error: 'local_login_disabled',
        message: 'Local sign-in is not enabled on this server',
      });
    }

    const body = z
      .object({ email: z.string().min(1), password: z.string().min(1) })
      .safeParse(req.body);

    if (!body.success) {
      return res.status(400).json({ error: 'invalid_request', message: 'Email and password are required' });
    }

    const clientKey = `${req.ip ?? 'unknown'}:${body.data.email.toLowerCase()}`;
    const outcome = attemptLocalLogin(body.data.email, body.data.password, clientKey);

    if (!outcome.ok) {
      if (outcome.reason === 'throttled') {
        logger.warn({ ip: req.ip }, 'Local sign-in throttled');
        return res.status(429).json({
          error: 'too_many_attempts',
          message: `Too many attempts. Try again in ${Math.ceil((outcome.retryAfterSeconds ?? 0) / 60)} minutes.`,
        });
      }
      logger.warn({ ip: req.ip, email: body.data.email }, 'Local sign-in failed');
      return res.status(401).json({ error: 'invalid_credentials', message: 'Incorrect email or password' });
    }

    await issueSession(res, outcome.user);
    logger.info({ user: outcome.user.email }, 'Signed in with the local superadmin account');
    res.json({ ok: true, user: outcome.user });
  });

  router.post('/logout', requireAuth, (req, res) => {
    const user = req.user;
    clearSession(res);
    const redirectTo = `${env.WEB_ORIGIN}/login`;
    res.json({
      ok: true,
      // The browser should follow this to end the Microsoft session too.
      logoutUrl: user?.source === 'entra' ? buildLogoutUrl(redirectTo) : redirectTo,
    });
  });

  return router;
}
