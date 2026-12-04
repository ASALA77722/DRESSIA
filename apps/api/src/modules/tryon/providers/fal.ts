import { ProviderError } from '../../../lib/errors';
import { dataUri, jsonOrThrow, request, resolveOutputImage, sleep } from './http';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface FalSubmitResponse {
  request_id?: string;
  status_url?: string;
  response_url?: string;
}

interface FalStatusResponse {
  status?: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED';
}

interface FalResultResponse {
  image?: { url?: string; content_type?: string };
}

/**
 * fal.ai — file d'attente (queue) d'un modèle d'essayage, par défaut Kling Kolors Virtual Try-On v1.5.
 * Documentation : https://fal.ai/docs/documentation/model-apis/inference/queue
 *
 * Les URL renvoyées par la soumission (`status_url`, `response_url`) doivent être utilisées telles quelles.
 */
export class FalTryOnProvider implements TryOnProvider {
  readonly id = 'fal';
  readonly capabilities: TryOnCapabilities = {
    multiGarment: false,
    maxGarments: 1,
    supportedSlots: ['top', 'bottom', 'dress'],
  };

  constructor(private readonly baseUrl = 'https://queue.fal.run') {}

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    const garment = req.garments[0];
    if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const model = String(ctx.config.model ?? 'fal-ai/kling/v1-5/kolors-virtual-try-on-v1-5');
    const headers = { Authorization: `Key ${ctx.secret}`, 'Content-Type': 'application/json' };

    const submitRes = await request(
      `${this.baseUrl}/${model}`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model_image_url: dataUri(req.personImage, req.personMimeType),
          garment_image_url: dataUri(garment.image, garment.mimeType),
        }),
      },
      ctx
    );
    const queued = (await jsonOrThrow(this.id, submitRes)) as FalSubmitResponse;
    if (!queued.request_id || !queued.status_url || !queued.response_url) {
      throw new ProviderError('SUBMIT_FAILED', 'fal.ai n’a pas accepté la requête.');
    }

    const deadline = Date.now() + (ctx.timeoutMs ?? 180_000);
    const interval = ctx.pollIntervalMs ?? 2_000;
    while (Date.now() < deadline) {
      await sleep(interval);
      const statusRes = await request(queued.status_url, { method: 'GET', headers }, ctx);
      const status = (await jsonOrThrow(this.id, statusRes)) as FalStatusResponse;
      if (status.status === 'COMPLETED') {
        const resultRes = await request(queued.response_url, { method: 'GET', headers }, ctx);
        const result = (await jsonOrThrow(this.id, resultRes)) as FalResultResponse;
        const image = await resolveOutputImage(result.image?.url, ctx);
        return { image: image.buffer, mimeType: image.mimeType, providerJobId: queued.request_id, model };
      }
    }
    throw new ProviderError('TIMEOUT', 'fal.ai n’a pas terminé la génération à temps.', { retryable: true });
  }
}
