import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request, resolveOutputImage, sleep, uncertainCost } from './http';
import { oneOf, seedOf } from './options';
import { fashnCallCost, isFashnMaxMode, isFashnMaxResolution } from './pricing';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface FashnError {
  name?: string;
  message?: string;
}

interface FashnRunResponse {
  id?: string;
  /** Erreur de niveau API (chaîne, ex. « UnauthorizedAccess ») ou d'exécution (objet). */
  error?: FashnError | string | null;
}

interface FashnStatusResponse {
  id?: string;
  status?: 'starting' | 'in_queue' | 'processing' | 'completed' | 'failed';
  output?: string[];
  error?: FashnError | string | null;
}

export const FASHN_V16_MODEL = 'tryon-v1.6';
export const FASHN_MAX_MODEL = 'tryon-max';
export const FASHN_MODELS = [FASHN_V16_MODEL, FASHN_MAX_MODEL];

const V16_MODES = ['performance', 'balanced', 'quality'];
const V16_CATEGORIES = ['auto', 'tops', 'bottoms', 'one-pieces'];
const V16_MODERATION = ['conservative', 'permissive', 'none'];
const V16_PHOTO_TYPES = ['auto', 'flat-lay', 'model'];
const OUTPUT_FORMATS = ['png', 'jpeg'];

/** Erreurs d'exécution pour lesquelles FASHN recommande de réessayer (page « Error Handling »). */
const RETRYABLE_RUNTIME_ERRORS = new Set(['ThirdPartyError', 'UnavailableError', 'PipelineError']);

/** Modèle utilisé : celui de la configuration, sinon celui associé à l'identifiant du fournisseur. */
export function fashnModel(id: string, config: Record<string, unknown>): string {
  return String(config.model ?? (id === 'fashn-max' ? FASHN_MAX_MODEL : FASHN_V16_MODEL));
}

export function fashnCapabilities(model: string): TryOnCapabilities {
  return model === FASHN_MAX_MODEL
    ? { multiGarment: false, maxGarments: 1, supportedSlots: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'] }
    : { multiGarment: false, maxGarments: 1, supportedSlots: ['top', 'bottom', 'dress', 'outerwear'] };
}

const FASHN_LABEL = 'FASHN';

/**
 * Corps `inputs` d'un appel FASHN, strictement limité aux paramètres documentés du modèle :
 * - `tryon-v1.6` : `model_image`, `garment_image`, `category`, `mode`, `segmentation_free`,
 *   `moderation_level`, `garment_photo_type`, `seed`, `num_samples`, `output_format`, `return_base64` ;
 * - `tryon-max` : `model_image`, `product_image`, `prompt`, `resolution`, `generation_mode`, `seed`,
 *   `num_images`, `output_format`, `return_base64` (`moderation_level` n'existe pas pour Max).
 */
export function buildFashnInputs(model: string, req: TryOnRequest, config: Record<string, unknown>): Record<string, unknown> {
  const garment = req.garments[0];
  if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
  const person = `data:${req.personMimeType};base64,${req.personImage.toString('base64')}`;
  const product = `data:${garment.mimeType};base64,${garment.image.toString('base64')}`;
  const outputFormat = oneOf(config.outputFormat, OUTPUT_FORMATS, 'jpeg', 'outputFormat', FASHN_LABEL);
  const seed = seedOf(config, FASHN_LABEL);

  if (model === FASHN_MAX_MODEL) {
    const inputs: Record<string, unknown> = {
      model_image: person,
      product_image: product,
      resolution: isFashnMaxResolution(config.resolution) ? config.resolution : oneOf(config.resolution, ['1k', '2k', '4k'], '1k', 'resolution', FASHN_LABEL),
      num_images: 1,
      output_format: outputFormat,
      return_base64: true,
    };
    // Mode omis = « balanced » facturé par FASHN ; on ne l'envoie que s'il est explicitement configuré.
    if (config.generationMode !== undefined && config.generationMode !== null) {
      inputs.generation_mode = isFashnMaxMode(config.generationMode)
        ? config.generationMode
        : oneOf(config.generationMode, ['fast', 'balanced', 'quality'], 'balanced', 'generationMode', FASHN_LABEL);
    }
    if (typeof config.prompt === 'string' && config.prompt.trim()) inputs.prompt = config.prompt.trim().slice(0, 2000);
    if (seed !== undefined) inputs.seed = seed;
    return inputs;
  }

  const inputs: Record<string, unknown> = {
    model_image: person,
    garment_image: product,
    category: oneOf(
      config.category,
      V16_CATEGORIES,
      garment.slot === 'bottom' ? 'bottoms' : garment.slot === 'dress' ? 'one-pieces' : 'tops',
      'category',
      FASHN_LABEL
    ),
    mode: oneOf(config.mode, V16_MODES, 'balanced', 'mode', FASHN_LABEL),
    segmentation_free: config.segmentationFree !== false,
    moderation_level: oneOf(config.moderationLevel, V16_MODERATION, 'permissive', 'moderationLevel', FASHN_LABEL),
    garment_photo_type: oneOf(config.garmentPhotoType, V16_PHOTO_TYPES, 'auto', 'garmentPhotoType', FASHN_LABEL),
    num_samples: 1,
    output_format: outputFormat,
    return_base64: true,
  };
  if (seed !== undefined) inputs.seed = seed;
  return inputs;
}

function errorName(error: FashnError | string | null | undefined): string | undefined {
  return typeof error === 'string' ? error : error?.name;
}
function errorMessage(error: FashnError | string | null | undefined): string | undefined {
  return typeof error === 'string' ? undefined : error?.message;
}

/** FASHN renvoie 429 pour un quota, une concurrence excessive… mais aussi pour « OutOfCredits ». */
function classify(status: number, body: unknown): { code: string; retryable: boolean } | null {
  if (status !== 429 || !body || typeof body !== 'object') return null;
  const error = (body as { error?: unknown }).error;
  if (error === 'OutOfCredits') return { code: 'PROVIDER_BILLING', retryable: false };
  if (error === 'ConcurrencyLimitExceeded' || error === 'RateLimitExceeded') return { code: 'PROVIDER_RATE_LIMIT', retryable: true };
  return null;
}

/**
 * FASHN.ai — Virtual Try-On v1.6 (1 crédit/image) ou Try-On Max (1 à 5 crédits selon mode et résolution).
 * Documentation : https://docs.fashn.ai/api-reference/tryon-v1-6 et https://docs.fashn.ai/api-reference/tryon-max
 *
 * Confidentialité : les images sont envoyées en base64 (aucune URL publique) et la sortie est récupérée en
 * base64 (`return_base64`), ce qui limite sa conservation côté fournisseur à 60 minutes au lieu de 3 jours.
 * Facturation : les prédictions échouées ne consomment pas de crédits ; l'en-tête `x-fashn-credits-used`
 * du statut indique les crédits réellement consommés.
 */
export class FashnProvider implements TryOnProvider {
  readonly id: string;
  readonly capabilities: TryOnCapabilities;

  constructor(
    id: string,
    private readonly baseUrl = 'https://api.fashn.ai'
  ) {
    this.id = id;
    this.capabilities = fashnCapabilities(fashnModel(id, {}));
  }

  capabilitiesFor(config: Record<string, unknown>): TryOnCapabilities {
    return fashnCapabilities(fashnModel(this.id, config));
  }

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    const model = fashnModel(this.id, ctx.config);
    if (!FASHN_MODELS.includes(model)) {
      throw new ProviderError('PROVIDER_CONFIG', `Modèle FASHN non pris en charge : ${model}. Modèles acceptés : ${FASHN_MODELS.join(', ')}.`);
    }
    const inputs = buildFashnInputs(model, req, ctx.config);
    const estimate = fashnCallCost(model, ctx.config);
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${ctx.secret}` };

    let runRes: Response;
    try {
      runRes = await request(`${this.baseUrl}/v1/run`, { method: 'POST', headers, body: JSON.stringify({ model_name: model, inputs }) }, ctx);
    } catch (err) {
      // Coupure ou délai dépassé pendant l'envoi : la prédiction a pu être acceptée et facturée.
      throw uncertainCost(err, estimate.usd);
    }
    const run = (await jsonOrThrow(this.id, runRes, { classify })) as FashnRunResponse;
    if (!run.id) {
      throw new ProviderError(
        errorName(run.error) ?? 'SUBMIT_FAILED',
        errorMessage(run.error) ?? 'La requête a été refusée par FASHN.'
      );
    }

    const deadline = Date.now() + (ctx.timeoutMs ?? 120_000);
    const interval = ctx.pollIntervalMs ?? 2_000;
    let creditsUsed: number | undefined;
    while (Date.now() < deadline) {
      await sleep(interval);
      let statusRes: Response;
      try {
        statusRes = await request(`${this.baseUrl}/v1/status/${encodeURIComponent(run.id)}`, { method: 'GET', headers }, ctx);
      } catch (err) {
        throw uncertainCost(err, estimate.usd);
      }
      const header = statusRes.headers.get('x-fashn-credits-used');
      if (header !== null && header.trim() !== '' && Number.isFinite(Number(header))) creditsUsed = Number(header);
      const status = (await jsonOrThrow(this.id, statusRes, { classify })) as FashnStatusResponse;
      if (status.status === 'completed') {
        const cost = fashnCallCost(model, ctx.config, creditsUsed);
        let image: { buffer: Buffer; mimeType: string };
        try {
          image = await resolveOutputImage(status.output?.[0], ctx);
        } catch (err) {
          // La génération a réussi (donc été facturée) mais l'image est inutilisable.
          throw new ProviderError(err instanceof ProviderError ? err.code : 'DOWNLOAD_FAILED', err instanceof Error ? err.message : String(err), {
            cost: { usd: cost.usd, certain: true },
          });
        }
        return {
          image: image.buffer,
          mimeType: image.mimeType,
          providerJobId: run.id,
          model,
          usage: creditsUsed !== undefined ? { creditsUsed } : undefined,
        };
      }
      if (status.status === 'failed') {
        const name = errorName(status.error) ?? 'GENERATION_FAILED';
        throw new ProviderError(name, errorMessage(status.error) ?? 'La génération a échoué chez FASHN.', {
          retryable: RETRYABLE_RUNTIME_ERRORS.has(name),
        });
      }
    }
    throw new ProviderError('TIMEOUT', 'FASHN n’a pas terminé la génération à temps.', {
      retryable: true,
      cost: { usd: estimate.usd, certain: false },
    });
  }
}
