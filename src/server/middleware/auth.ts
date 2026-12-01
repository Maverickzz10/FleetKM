import type { NextFunction, Request, Response } from 'express';
import type { AppDatabase } from '../../db/index.ts';
import type { UserRole } from '../../db/schema.ts';
import { getUserBySessionToken, type SafeUser } from '../../services/authService.ts';
import { AppError } from '../../services/errors.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: SafeUser;
  sessionToken?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return null;
  }
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

export function createRequireAuth(database: AppDatabase) {
  return async (req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }

    try {
      const user = await getUserBySessionToken(database, token);
      if (!user) {
        res.status(401).json({ error: 'Session is invalid or has expired.', code: 'UNAUTHORIZED' });
        return;
      }
      req.authUser = user;
      req.sessionToken = token;
      next();
    } catch (error) {
      if (error instanceof AppError) {
        res.status(error.statusCode).json({ error: error.message, code: error.code });
        return;
      }
      console.error('Auth verification error:', error);
      res.status(500).json({ error: 'Unable to verify session.', code: 'INTERNAL_ERROR' });
    }
  };
}

export function requireRole(role: UserRole) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Authentication required.', code: 'UNAUTHORIZED' });
      return;
    }
    if (req.authUser.role !== role) {
      res.status(403).json({
        error: 'Access denied. Administrator privileges are required.',
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };
}
