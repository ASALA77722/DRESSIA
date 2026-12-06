import { createSign } from 'node:crypto';
import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from './http';
import type { ProviderContext } from './types';

export interface ServiceAccount {
  client_email: string;
  private_key: string;
  private_key_id?: string;
  token_uri?: string;
  project_id?: string;
}

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
}

const b64url = (input: Buffer | string): string =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const tokens = new Map<string, { token: string; expiresAt: number }>();

export function parseServiceAccount(secret: string): ServiceAccount {
  let sa: ServiceAccount;
  try {
    sa = JSON.parse(secret) as ServiceAccount;
  } catch {
    throw new ProviderError('PROVIDER_AUTH', 'Identifiants Google invalides : fournissez le JSON du compte de service.');
  }
  if (!sa.client_email || !sa.private_key) {
    throw new ProviderError('PROVIDER_AUTH', 'Le JSON du compte de service est incomplet (client_email, private_key).');
  }
  return sa;
}

/**
 * Jeton d'accès OAuth2 à partir du JSON d'un compte de service (flux JWT bearer).
 * Le jeton est mis en cache jusqu'à une minute avant son expiration ; la clé privée ne quitte jamais le serveur.
 */
export async function googleAccessToken(ctx: ProviderContext): Promise<{ token: string; sa: ServiceAccount }> {
  const sa = parseServiceAccount(ctx.secret);
  const cacheKey = `${sa.client_email}:${sa.private_key_id ?? ''}`;
  const cached = tokens.get(cacheKey);
  const now = Date.now();
  if (cached && cached.expiresAt > now + 60_000) return { token: cached.token, sa };

  const tokenUrl = String(ctx.config.tokenUrl ?? sa.token_uri ?? 'https://oauth2.googleapis.com/token');
  const iat = Math.floor(now / 1000);
  const header = { alg: 'RS256', typ: 'JWT', ...(sa.private_key_id ? { kid: sa.private_key_id } : {}) };
  const claims = {
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: tokenUrl,
    iat,
    exp: iat + 3600,
  };
  const signingInput = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  let signature: Buffer;
  try {
    signature = createSign('RSA-SHA256').update(signingInput).sign(sa.private_key);
  } catch {
    throw new ProviderError('PROVIDER_AUTH', 'La clé privée du compte de service est invalide.');
  }
  const assertion = `${signingInput}.${b64url(signature)}`;
  const res = await request(
    tokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    },
    ctx
  );
  const body = (await jsonOrThrow('google', res)) as TokenResponse;
  if (!body.access_token) throw new ProviderError('PROVIDER_AUTH', 'Google n’a pas délivré de jeton d’accès.');
  tokens.set(cacheKey, { token: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000 });
  return { token: body.access_token, sa };
}

/**
 * Hôte de l'API Gemini Enterprise Agent Platform (Vertex AI) selon l'emplacement :
 * - `global` : `aiplatform.googleapis.com` (aucune garantie de résidence des données) ;
 * - `us` / `eu` : `aiplatform.<région>.rep.googleapis.com` (traitement dans l'Union européenne ou aux États-Unis) ;
 * - région classique : `<région>-aiplatform.googleapis.com`.
 */
export function vertexHost(location: string): string {
  if (location === 'global') return 'https://aiplatform.googleapis.com';
  if (location === 'us' || location === 'eu') return `https://aiplatform.${location}.rep.googleapis.com`;
  return `https://${location}-aiplatform.googleapis.com`;
}
