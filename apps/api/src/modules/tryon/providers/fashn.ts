import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request, resolveOutputImage, sleep } from './http';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface FashnRunResponse {
  id?: string;
  error?: { name?: string; message?: string } | null;
}

interface FashnStatusResponse {
  id?: string;
  status?: 'starting' | 'in_queue' | 'processing' | 'completed' | 'failed';
  output?: string[];
  error?: { name?: string; message?: string } | null;
}

/**
 * FASHN.ai — Virtual Try-On v1.6 (1 crédit/image) ou Try-On Max (4 crédits/image).
 * Documentation : https://docs.fashn.ai/api-reference/tryon-v1-6
 *
 * Confidentialité : les images sont envoyées en base64 (aucune URL publique) et la sortie est
 * récupérée en base64 (`return_base64`), ce qui limite sa conservation côté fournisseur à 60 minutes.
 */
export class FashnProvider implements TryOnProvider {
  readonly id: string;
  readonly capabilities: TryOnCapabilities = {
    multiGarment: false,
    maxGarments: 1,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
  };

  constructor(
    id: string,
    private readonly baseUrl = 'https://api.fashn.ai'
  ) {
    this.id = id;
  }

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    const garment = req.garments[0];
    if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const model = String(ctx.config.model ?? (this.id === 'fashn-max' ? 'tryon-max' : 'tryon-v1.6'));
    const isMax = model.startsWith('tryon-max');
    const inputs: Record<string, unknown> = {
      model_image: `data:${req.personMimeType};base64,${req.personImage.toString('base64')}`,
      [isMax ? 'product_image' : 'garment_image']: `data:${garment.mimeType};base64,${garment.image.toString('base64')}`,
      return_base64: true,
      output_format: 'jpeg',
      moderation_level: String(ctx.config.moderationLevel ?? 'permissive'),
    };
    if (isMax) {
      inputs.resolution = String(ctx.config.resolution ?? '1k');
    } else {
      inputs.category = garment.slot === 'bottom' ? 'bottoms' : garment.slot === 'dress' ? 'one-pieces' : 'tops';
      inputs.mode = String(ctx.config.mode ?? 'balanced');
      inputs.num_samples = 1;
      inputs.garment_photo_type = String(ctx.config.garmentPhotoType ?? 'auto');
    }

    const runRes = await request(
      `${this.baseUrl}/v1/run`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.secret}` },
        body: JSON.stringify({ model_name: model, inputs }),
      },
      ctx
    );
    const run = (await jsonOrThrow(this.id, runRes)) as FashnRunResponse;
    if (!run.id) {
      throw new ProviderError(run.error?.name ?? 'SUBMIT_FAILED', run.error?.message ?? 'La requête a été refusée par FASHN.');
    }

    const deadline = Date.now() + (ctx.timeoutMs ?? 120_000);
    const interval = ctx.pollIntervalMs ?? 2_000;
    while (Date.now() < deadline) {
      await sleep(interval);
      const statusRes = await request(
        `${this.baseUrl}/v1/status/${encodeURIComponent(run.id)}`,
        { method: 'GET', headers: { Authorization: `Bearer ${ctx.secret}` } },
        ctx
      );
      const status = (await jsonOrThrow(this.id, statusRes)) as FashnStatusResponse;
      if (status.status === 'completed') {
        const image = await resolveOutputImage(status.output?.[0], ctx);
        return { image: image.buffer, mimeType: image.mimeType, providerJobId: run.id, model };
      }
      if (status.status === 'failed') {
        throw new ProviderError(
          status.error?.name ?? 'GENERATION_FAILED',
          status.error?.message ?? 'La génération a échoué chez FASHN.'
        );
      }
    }
    throw new ProviderError('TIMEOUT', 'FASHN n’a pas terminé la génération à temps.', { retryable: true });
  }
}
