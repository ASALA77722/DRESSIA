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

/** Réessais d'une soumission refusée pour dépassement de débit ou de concurrence (rien n'est facturé). */
const MAX_SUBMIT_RETRIES = 3;
/** Échecs consécutifs de lecture du statut avant d'abandonner (la prédiction continue chez FASHN). */
const MAX_STATUS_FAILURES = 3;
const MAX_BACKOFF_MS = 10_000;
/**
 * Intervalle minimal entre deux lectures de statut. Limite documentée de `/v1/status` : 50 requêtes par
 * 10 secondes, partagées par toutes les générations en cours (une seule clé API).
 */
const DEFAULT_STATUS_MIN_INTERVAL_MS = 250;

interface StatusGate {
  next: number;
  chain: Promise<void>;
}

const statusGates = new Map<string, StatusGate>();

/**
 * Espace les lectures de statut d'un même fournisseur : chaque appel attend que le précédent ait eu lieu
 * depuis au moins `minIntervalMs`. Les générations concurrentes sont ainsi sérialisées sous la limite.
 */
export async function waitForStatusSlot(key: string, minIntervalMs: number, now: () => number = Date.now): Promise<void> {
  if (!(minIntervalMs > 0)) return;
  let gate = statusGates.get(key);
  if (!gate) {
    gate = { next: 0, chain: Promise.resolve() };
    statusGates.set(key, gate);
  }
  const g = gate;
  const run = g.chain.then(async () => {
    const wait = g.next - now();
    if (wait > 0) await sleep(wait);
    g.next = now() + minIntervalMs;
  });
  g.chain = run.catch(() => undefined);
  await run;
}

/** Délai avant un réessai : en-tête `Retry-After` (secondes) s'il est présent, sinon doublement de l'intervalle. */
function backoffMs(attempt: number, interval: number, res?: Response): number {
  const header = res?.headers.get('retry-after');
  const retryAfter = header !== null && header !== undefined && header.trim() !== '' && Number.isFinite(Number(header)) ? Number(header) * 1000 : 0;
  return Math.min(MAX_BACKOFF_MS, Math.max(retryAfter, interval * 2 ** attempt));
}

/** Lit le corps JSON sans consommer la réponse (pour classer une erreur avant de la lever). */
async function peekJson(res: Response): Promise<unknown> {
  try {
    return await res.clone().json();
  } catch {
    return null;
  }
}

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

/**
 * Qualifie les erreurs de niveau API (page « Error Handling » : `{ "error": "OutOfCredits", "message": … }`).
 * FASHN renvoie 429 pour un quota, une concurrence excessive… mais aussi pour « OutOfCredits ».
 */
function classify(status: number, body: unknown): { code: string; retryable: boolean } | null {
  if (!body || typeof body !== 'object') return null;
  const name = errorName((body as { error?: FashnError | string | null }).error);
  if (status === 429) {
    if (name === 'OutOfCredits') return { code: 'PROVIDER_BILLING', retryable: false };
    if (name === 'ConcurrencyLimitExceeded' || name === 'RateLimitExceeded') return { code: 'PROVIDER_RATE_LIMIT', retryable: true };
    return null; // 429 sans nom reconnu : traité comme une limite de débit réessayable
  }
  if (status === 400) return { code: 'PROVIDER_REQUEST', retryable: false };
  if (status === 404) return { code: 'PROVIDER_NOT_FOUND', retryable: false };
  return null;
}

/**
 * FASHN.ai — Virtual Try-On v1.6 (1 crédit/image) ou Try-On Max (1 à 5 crédits selon mode et résolution).
 * Documentation vérifiée le 4 décembre 2026 :
 * - https://docs.fashn.ai/api-reference/tryon-v1-6 et https://docs.fashn.ai/api-reference/tryon-max
 * - https://docs.fashn.ai/api-overview/api-fundamentals (authentification, `/v1/run`, `/v1/status`, limites)
 * - https://docs.fashn.ai/api-overview/error-handling et https://docs.fashn.ai/api-overview/data-retention-privacy
 *
 * Confidentialité : les images sont envoyées en base64 (aucune URL publique) et la sortie est récupérée en
 * base64 (`return_base64`), ce qui limite sa conservation côté fournisseur à 60 minutes au lieu de 3 jours.
 * Facturation : les prédictions échouées ne consomment pas de crédits ; l'en-tête `x-fashn-credits-used`
 * du statut indique les crédits réellement consommés.
 * Limites : `/v1/run` 100 requêtes par 60 s, `/v1/status` 50 requêtes par 10 s, 6 prédictions simultanées.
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
    const interval = ctx.pollIntervalMs ?? 2_000;
    const deadline = Date.now() + (ctx.timeoutMs ?? 120_000);
    const body = JSON.stringify({ model_name: model, inputs });

    let runRes: Response;
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await request(`${this.baseUrl}/v1/run`, { method: 'POST', headers, body }, ctx);
      } catch (err) {
        // Coupure ou délai dépassé pendant l'envoi : la prédiction a pu être acceptée et facturée.
        throw uncertainCost(err, estimate.usd);
      }
      // Dépassement de débit ou de concurrence : la requête est refusée (rien n'est facturé), on réessaie.
      if (res.status === 429 && attempt < MAX_SUBMIT_RETRIES && classify(429, await peekJson(res))?.retryable) {
        await sleep(backoffMs(attempt, interval, res));
        continue;
      }
      runRes = res;
      break;
    }
    const run = (await jsonOrThrow(this.id, runRes, { classify })) as FashnRunResponse;
    if (!run.id) {
      throw new ProviderError(
        errorName(run.error) ?? 'SUBMIT_FAILED',
        errorMessage(run.error) ?? 'La requête a été refusée par FASHN.'
      );
    }

    const statusUrl = `${this.baseUrl}/v1/status/${encodeURIComponent(run.id)}`;
    let creditsUsed: number | undefined;
    let failures = 0;
    while (Date.now() < deadline) {
      await sleep(interval);
      await waitForStatusSlot(this.baseUrl, ctx.statusMinIntervalMs ?? DEFAULT_STATUS_MIN_INTERVAL_MS);
      let statusRes: Response;
      try {
        statusRes = await request(statusUrl, { method: 'GET', headers }, ctx);
      } catch (err) {
        // Coupure pendant l'interrogation : la prédiction continue chez FASHN. On réessaie tant que le délai
        // global le permet ; en cas d'abandon, le coût devient incertain (la prédiction a pu être facturée).
        if (++failures > MAX_STATUS_FAILURES || Date.now() >= deadline) throw uncertainCost(err, estimate.usd);
        await sleep(backoffMs(failures - 1, interval));
        continue;
      }
      if (statusRes.status === 429 || statusRes.status >= 500) {
        const kind = classify(statusRes.status, await peekJson(statusRes));
        if ((kind ? kind.retryable : statusRes.status >= 500) && failures < MAX_STATUS_FAILURES && Date.now() < deadline) {
          failures += 1;
          await sleep(backoffMs(failures - 1, interval, statusRes));
          continue;
        }
      }
      // La prédiction a été acceptée : toute lecture de statut qui n'aboutit pas laisse le coût incertain
      // (FASHN a pu terminer et facturer), sauf si FASHN ne connaît pas la prédiction (404).
      if (!statusRes.ok && statusRes.status !== 404) {
        const err = await jsonOrThrow(this.id, statusRes, { classify }).catch((e: unknown) => e);
        throw uncertainCost(err, estimate.usd);
      }
      const header = statusRes.headers.get('x-fashn-credits-used');
      if (header !== null && header.trim() !== '' && Number.isFinite(Number(header))) creditsUsed = Number(header);
      const status = (await jsonOrThrow(this.id, statusRes, { classify })) as FashnStatusResponse;
      failures = 0;
      if (status.status === 'completed') {
        const cost = fashnCallCost(model, ctx.config, creditsUsed);
        if (status.output?.[0] === '<base64>_expired') {
          // Sortie base64 disponible 60 minutes seulement : la génération a été facturée, l'image est perdue.
          throw new ProviderError('OUTPUT_EXPIRED', 'La sortie base64 de FASHN a expiré (60 minutes après la génération).', {
            cost: { usd: cost.usd, certain: true },
          });
        }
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
      // `starting`, `in_queue`, `processing` : la génération se poursuit.
    }
    throw new ProviderError('TIMEOUT', 'FASHN n’a pas terminé la génération à temps.', {
      retryable: true,
      cost: { usd: estimate.usd, certain: false },
    });
  }
}
