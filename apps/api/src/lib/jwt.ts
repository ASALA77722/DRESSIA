import { SignJWT, jwtVerify } from 'jose';

export interface AccessTokenPayload {
  sub: string;
  role: 'user' | 'admin';
  sid: string;
}

const ISSUER = 'ourlet-api';
const AUDIENCE = 'ourlet-app';

export async function signAccessToken(payload: AccessTokenPayload, secret: string, ttlSeconds: number): Promise<string> {
  const key = new TextEncoder().encode(secret);
  return new SignJWT({ role: payload.role, sid: payload.sid })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(payload.sub)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlSeconds}s`)
    .sign(key);
}

export async function verifyAccessToken(token: string, secret: string): Promise<AccessTokenPayload> {
  const key = new TextEncoder().encode(secret);
  const { payload } = await jwtVerify(token, key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ['HS256'] });
  if (!payload.sub || typeof payload.role !== 'string' || typeof payload.sid !== 'string') {
    throw new Error('Jeton invalide.');
  }
  return { sub: payload.sub, role: payload.role as 'user' | 'admin', sid: payload.sid };
}
