import { ProviderError } from '../../../lib/errors';
import { dataUri, jsonOrThrow, request, resolveOutputImage, sleep, uncertainCost } from './http';
import { oneOf, seedOf } from './options';
import { falCallCost } from './pricing';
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
  images?: Array<{ url?: string; content_type?: string }>;
}

export const FAL_FASHN_MODEL = 'fal-ai/fashn/tryon/v1.6';
/** Kling Kolors v1.5 : déprécié (« no longer supported ») — conservé pour mémoire, jamais proposé par défaut. */
export const FAL_KLING_MODEL = 'fal-ai/kling/v1-5/kolors-virtual-try-on';

const FAL_MODES = ['performance', 'balanced', 'quality'];
const FAL_OUTPUT_FORMATS = ['png', 'jpeg'];

/**
 * fal.ai — file d'attente (queue) du modèle FASHN Try-On v1.6.
 * Documentation : https://fal.ai/docs/documentation/model-apis/inference/queue
 * Schéma des entrées et des sorties : https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=fal-ai/fashn/tryon/v1.6
 *
 * Les URL renvoyées par la soumission (`status_url`, `response_url`) doivent être utilisées telles quelles.
 * L'en-tête `X-Fal-Store-IO: 0` désactive la conservation des charges utiles (90 jours par défaut).
 * fal.ai ne renvoie aucune consommation : le coût d'un appel terminé est le prix publié, signalé comme non vérifié.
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
    const model = String(ctx.config.model ?? FAL_FASHN_MODEL);
    if (model !== FAL_FASHN_MODEL) {
      throw new ProviderError('PROVIDER_CONFIG', `Modèle fal.ai non pris en charge : ${model}. Modèles acceptés : ${FAL_FASHN_MODEL}.`);
    }
    const estimate = falCallCost(ctx.config)?.usd ?? 0;
    const headers = { Authorization: `Key ${ctx.secret}`, 'Content-Type': 'application/json', 'X-Fal-Store-IO': '0' };

    // Champs du schéma OpenAPI du modèle : `model_image` et `garment_image` (URL ou base64), `category`, `mode`,
    // `output_format`, `seed`. Les autres paramètres (`num_samples`, `moderation_level`, `garment_photo_type`,
    // `segmentation_free`) gardent leur valeur par défaut.
    const body: Record<string, unknown> = {
      model_image: dataUri(req.personImage, req.personMimeType),
      garment_image: dataUri(garment.image, garment.mimeType),
      category: garment.slot === 'bottom' ? 'bottoms' : garment.slot === 'dress' ? 'one-pieces' : 'tops',
      mode: oneOf(ctx.config.mode, FAL_MODES, 'balanced', 'mode', 'fal.ai'),
      output_format: oneOf(ctx.config.outputFormat, FAL_OUTPUT_FORMATS, 'jpeg', 'outputFormat', 'fal.ai'),
    };
    const seed = seedOf(ctx.config, 'fal.ai');
    if (seed !== undefined) body.seed = seed;

    let submitRes: Response;
    try {
      submitRes = await request(`${this.baseUrl}/${model}`, { method: 'POST', headers, body: JSON.stringify(body) }, ctx);
    } catch (err) {
      throw uncertainCost(err, estimate);
    }
    let queued: FalSubmitResponse;
    try {
      queued = (await jsonOrThrow(this.id, submitRes)) as FalSubmitResponse;
    } catch (err) {
      // Une erreur 422 peut avoir consommé du temps GPU (facturation possible) ; les 5xx ne sont pas facturées.
      if (err instanceof ProviderError && err.providerStatus === 422) {
        throw new ProviderError(err.code, err.message, { retryable: false, providerStatus: 422, cost: { usd: estimate, certain: false } });
      }
      throw err;
    }
    if (!queued.request_id || !queued.status_url || !queued.response_url) {
      throw new ProviderError('SUBMIT_FAILED', 'fal.ai n’a pas accepté la requête.');
    }

    const deadline = Date.now() + (ctx.timeoutMs ?? 180_000);
    const interval = ctx.pollIntervalMs ?? 2_000;
    while (Date.now() < deadline) {
      await sleep(interval);
      // À partir d'ici la génération est en cours ou terminée : toute panne laisse un coût possible, non vérifiable.
      let statusRes: Response;
      try {
        statusRes = await request(queued.status_url, { method: 'GET', headers }, ctx);
      } catch (err) {
        throw uncertainCost(err, estimate);
      }
      let status: FalStatusResponse;
      try {
        status = (await jsonOrThrow(this.id, statusRes)) as FalStatusResponse;
      } catch (err) {
        throw uncertainCost(err, estimate);
      }
      if (status.status === 'COMPLETED') {
        try {
          const resultRes = await request(queued.response_url, { method: 'GET', headers }, ctx);
          const result = (await jsonOrThrow(this.id, resultRes)) as FalResultResponse;
          const image = await resolveOutputImage(result.images?.[0]?.url, ctx);
          return { image: image.buffer, mimeType: image.mimeType, providerJobId: queued.request_id, model };
        } catch (err) {
          throw uncertainCost(err, estimate);
        }
      }
    }
    throw new ProviderError('TIMEOUT', 'fal.ai n’a pas terminé la génération à temps.', {
      retryable: true,
      cost: { usd: estimate, certain: false },
    });
  }
}
