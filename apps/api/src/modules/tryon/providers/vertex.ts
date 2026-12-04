import { createSign } from 'node:crypto';
import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from './http';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface ServiceAccount {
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

interface PredictResponse {
  predictions?: Array<{ mimeType?: string; bytesBase64Encoded?: string }>;
}

const b64url = (input: Buffer | string): string =>
  Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/**
 * Google Vertex AI — Virtual Try-On (`virtual-try-on-001`).
 * Documentation : https://cloud.google.com/vertex-ai/generative-ai/docs/image/virtual-try-on
 *
 * Authentification : JSON d'un compte de service (flux JWT → jeton OAuth2), jamais une clé API.
 * Les images sont envoyées en base64 dans la requête ; la facturation n'a lieu que si la requête réussit.
 */
export class VertexTryOnProvider implements TryOnProvider {
  readonly id = 'vertex';
  readonly capabilities: TryOnCapabilities = {
    multiGarment: false,
    maxGarments: 1,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
  };

  private readonly tokens = new Map<string, { token: string; expiresAt: number }>();

  private parseServiceAccount(secret: string): ServiceAccount {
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

  async accessToken(ctx: ProviderContext): Promise<{ token: string; sa: ServiceAccount }> {
    const sa = this.parseServiceAccount(ctx.secret);
    const cacheKey = `${sa.client_email}:${sa.private_key_id ?? ''}`;
    const cached = this.tokens.get(cacheKey);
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
    const body = (await jsonOrThrow(this.id, res)) as TokenResponse;
    if (!body.access_token) throw new ProviderError('PROVIDER_AUTH', 'Google n’a pas délivré de jeton d’accès.');
    this.tokens.set(cacheKey, { token: body.access_token, expiresAt: now + (body.expires_in ?? 3600) * 1000 });
    return { token: body.access_token, sa };
  }

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    const garment = req.garments[0];
    if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const { token, sa } = await this.accessToken(ctx);
    const location = String(ctx.config.location ?? 'us-central1');
    const projectId = String(ctx.config.projectId ?? sa.project_id ?? '');
    if (!projectId) throw new ProviderError('PROVIDER_AUTH', 'Identifiant de projet Google Cloud manquant.');
    const model = String(ctx.config.model ?? 'virtual-try-on-001');
    const host =
      typeof ctx.config.baseUrl === 'string'
        ? ctx.config.baseUrl.replace(/\/$/, '')
        : location === 'global'
          ? 'https://aiplatform.googleapis.com'
          : `https://${location}-aiplatform.googleapis.com`;
    const url = `${host}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:predict`;

    const body = {
      instances: [
        {
          personImage: { image: { bytesBase64Encoded: req.personImage.toString('base64') } },
          productImages: [{ image: { bytesBase64Encoded: garment.image.toString('base64') } }],
        },
      ],
      parameters: {
        sampleCount: 1,
        personGeneration: String(ctx.config.personGeneration ?? 'allow-adult'),
        safetySetting: String(ctx.config.safetySetting ?? 'block-medium-and-above'),
        addWatermark: ctx.config.addWatermark !== false,
      },
    };
    const res = await request(
      url,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      ctx
    );
    const data = (await jsonOrThrow(this.id, res)) as PredictResponse;
    const prediction = data.predictions?.[0];
    if (!prediction?.bytesBase64Encoded) {
      throw new ProviderError('GENERATION_FAILED', 'Google n’a renvoyé aucune image (filtre de sécurité ou image non reconnue).');
    }
    return {
      image: Buffer.from(prediction.bytesBase64Encoded, 'base64'),
      mimeType: prediction.mimeType ?? 'image/png',
      model,
    };
  }
}
