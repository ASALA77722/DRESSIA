import { eq } from 'drizzle-orm';
import type { FastifyRequest, preHandlerHookHandler } from 'fastify';
import type { AppContext } from '../context';
import { sessions, users } from '../db/schema';
import { forbidden, unauthorized } from '../lib/errors';
import { verifyAccessToken } from '../lib/jwt';

export interface AuthInfo {
  userId: string;
  role: 'user' | 'admin';
  sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    auth: AuthInfo | null;
    rawBody?: Buffer;
  }
}

export function createAuthGuards(ctx: AppContext): {
  requireAuth: preHandlerHookHandler;
  requireAdmin: preHandlerHookHandler;
} {
  const authenticate = async (req: FastifyRequest): Promise<void> => {
    const header = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      throw unauthorized('UNAUTHORIZED', 'Authentification requise.');
    }
    let payload;
    try {
      payload = await verifyAccessToken(header.slice(7).trim(), ctx.config.jwtSecret);
    } catch {
      throw unauthorized('INVALID_TOKEN', 'Session expirée ou invalide. Reconnectez-vous.');
    }
    const [session] = await ctx.db
      .select({ id: sessions.id, expiresAt: sessions.expiresAt, revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.id, payload.sid));
    if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
      throw unauthorized('SESSION_EXPIRED', 'Session expirée. Reconnectez-vous.');
    }
    const [user] = await ctx.db
      .select({ id: users.id, role: users.role, status: users.status })
      .from(users)
      .where(eq(users.id, payload.sub));
    if (!user) throw unauthorized('UNAUTHORIZED', 'Compte introuvable.');
    if (user.status !== 'active') throw forbidden('ACCOUNT_SUSPENDED', 'Ce compte est suspendu.');
    req.auth = { userId: user.id, role: user.role, sessionId: session.id };
  };

  const requireAuth: preHandlerHookHandler = async (req) => {
    await authenticate(req);
  };

  const requireAdmin: preHandlerHookHandler = async (req) => {
    await authenticate(req);
    if (req.auth?.role !== 'admin') {
      throw forbidden('FORBIDDEN', 'Accès réservé à l’administration.');
    }
  };

  return { requireAuth, requireAdmin };
}

export function authOf(req: FastifyRequest): AuthInfo {
  if (!req.auth) throw unauthorized('UNAUTHORIZED', 'Authentification requise.');
  return req.auth;
}
