import type { NextFunction, Request, Response } from 'express';
import { hasRole, type AuthUser, type Role } from '@noc/shared';
import { env } from '../config/env.js';
import { DEV_USER } from './entra.js';
import { readSession } from './session.js';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      sessionExpiresAt?: string;
    }
  }
}

/** Attaches `req.user` when a valid session exists. Never rejects. */
export async function attachUser(req: Request, _res: Response, next: NextFunction): Promise<void> {
  if (env.AUTH_MODE === 'dev') {
    req.user = DEV_USER;
    return next();
  }

  const session = await readSession(req);
  if (session) {
    req.user = session.user;
    req.sessionExpiresAt = session.expiresAt;
  }
  next();
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'unauthenticated', message: 'Sign in to continue' });
    return;
  }
  next();
}

export function requireRole(role: Role) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'unauthenticated', message: 'Sign in to continue' });
      return;
    }
    if (!hasRole(req.user.role, role)) {
      res.status(403).json({
        error: 'forbidden',
        message: `This action requires the ${role} role`,
      });
      return;
    }
    next();
  };
}
