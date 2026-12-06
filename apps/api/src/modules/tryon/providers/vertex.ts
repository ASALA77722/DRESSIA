import { ProviderError } from '../../../lib/errors';
import { googleAccessToken, vertexHost } from './google-auth';
import { jsonOrThrow, request } from './http';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface PredictResponse {
  predictions?: Array<{ mimeType?: string; bytesBase64Encoded?: string }>;
}

/**
 * Google Vertex AI — Virtual Try-On (`virtual-try-on-001`).
 *
 * ATTENTION : ce modèle est déprécié depuis le 14 septembre 2026 et retiré le 15 mars 2027
 * (https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001).
 * Le catalogue le déclare « retired » : il ne peut plus être activé. Le fournisseur Google secondaire
 * est `gemini-vertex` (modèles d'image Gemini encore pris en charge).
 *
 * Authentification : JSON d'un compte de service (flux JWT → jeton OAuth2), jamais une clé API.
 */
export class VertexTryOnProvider implements TryOnProvider {
  readonly id = 'vertex';
  readonly capabilities: TryOnCapabilities = {
    multiGarment: false,
    maxGarments: 1,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
  };

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    const garment = req.garments[0];
    if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const { token, sa } = await googleAccessToken(ctx);
    const location = String(ctx.config.location ?? 'us-central1');
    const projectId = String(ctx.config.projectId ?? sa.project_id ?? '');
    if (!projectId) throw new ProviderError('PROVIDER_AUTH', 'Identifiant de projet Google Cloud manquant.');
    const model = String(ctx.config.model ?? 'virtual-try-on-001');
    const host = typeof ctx.config.baseUrl === 'string' ? ctx.config.baseUrl.replace(/\/$/, '') : vertexHost(location);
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
