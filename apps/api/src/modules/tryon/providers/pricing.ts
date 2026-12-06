/**
 * Grilles tarifaires des fournisseurs d'essayage, relevées dans les documentations officielles
 * le 4 décembre 2026 (voir docs/ETUDE-FOURNISSEURS-ESSAYAGE.md, sections 6 et 7).
 *
 * Les montants sont en dollars américains hors taxes. Un coût est toujours exprimé par appel :
 * une tenue de plusieurs vêtements enchaîne plusieurs appels (ou un seul chez un fournisseur multi-vêtements).
 *
 * FASHN, tarif vérifié le 4 décembre 2026 (https://help.fashn.ai/plans-and-pricing/api-pricing et
 * https://fashn.ai/pricing) : 0,075 USD par crédit à l'unité, achat minimum 7,50 USD (100 crédits),
 * crédits valables 12 mois ; les prédictions échouées ne consomment pas de crédits. Les anciens forfaits
 * API (paliers I à III) ne sont plus proposés aux nouveaux clients : leurs tarifs dégressifs ne concernent
 * que les comptes déjà abonnés.
 */

export interface CallCost {
  /** Coût en USD. */
  usd: number;
  /** Crédits consommés chez le fournisseur, lorsque sa tarification est en crédits. */
  credits?: number;
  /** Détail lisible du calcul, affiché dans l'administration. */
  basis: string;
}

const round = (usd: number): number => Math.round(usd * 1_000_000) / 1_000_000;

// ------------------------------------------------------------------ FASHN AI
/** Prix d'un crédit FASHN à l'unité, tarif public « On-Demand » (minimum d'achat 7,50 USD = 100 crédits). */
export const FASHN_CREDIT_PRICE_USD = 0.075;

/** Crédits par image pour `tryon-max` (documentation FASHN, « Credit cost »). */
export const FASHN_MAX_CREDITS: Record<FashnMaxMode, Record<FashnMaxResolution, number>> = {
  fast: { '1k': 1, '2k': 2, '4k': 3 },
  balanced: { '1k': 2, '2k': 3, '4k': 4 },
  quality: { '1k': 3, '2k': 4, '4k': 5 },
};

export type FashnMaxMode = 'fast' | 'balanced' | 'quality';
export type FashnMaxResolution = '1k' | '2k' | '4k';
export const FASHN_MAX_MODES: FashnMaxMode[] = ['fast', 'balanced', 'quality'];
export const FASHN_MAX_RESOLUTIONS: FashnMaxResolution[] = ['1k', '2k', '4k'];

export function isFashnMaxMode(v: unknown): v is FashnMaxMode {
  return typeof v === 'string' && (FASHN_MAX_MODES as string[]).includes(v);
}
export function isFashnMaxResolution(v: unknown): v is FashnMaxResolution {
  return typeof v === 'string' && (FASHN_MAX_RESOLUTIONS as string[]).includes(v);
}

/**
 * Prix du crédit configuré. Par défaut : tarif public à l'unité (0,075 USD). L'administrateur peut renseigner
 * un autre prix dans `creditPriceUsd` (tarif dégressif d'un ancien forfait API, propre à son compte).
 */
export function fashnCreditPrice(config: Record<string, unknown>): number {
  const v = Number(config.creditPriceUsd);
  return Number.isFinite(v) && v > 0 ? v : FASHN_CREDIT_PRICE_USD;
}

/**
 * Crédits consommés par un appel FASHN.
 * `tryon-v1.6` : 1 crédit par image. `tryon-max` : selon `generation_mode` et `resolution`
 * (mode omis = `balanced`, résolution omise = `1k`). Une seule image est demandée par appel.
 */
export function fashnCredits(model: string, config: Record<string, unknown>): number {
  if (model !== 'tryon-max') return 1;
  const mode = isFashnMaxMode(config.generationMode) ? config.generationMode : 'balanced';
  const resolution = isFashnMaxResolution(config.resolution) ? config.resolution : '1k';
  return FASHN_MAX_CREDITS[mode][resolution];
}

export function fashnCallCost(model: string, config: Record<string, unknown>, actualCredits?: number): CallCost {
  const price = fashnCreditPrice(config);
  const estimated = fashnCredits(model, config);
  const credits = actualCredits !== undefined && Number.isFinite(actualCredits) && actualCredits >= 0 ? actualCredits : estimated;
  const detail =
    model === 'tryon-max'
      ? `${isFashnMaxMode(config.generationMode) ? config.generationMode : 'balanced'} ${isFashnMaxResolution(config.resolution) ? config.resolution : '1k'}`
      : 'v1.6';
  return {
    usd: round(credits * price),
    credits,
    basis:
      actualCredits !== undefined
        ? `${credits} crédit(s) consommé(s) (en-tête x-fashn-credits-used) × ${price} USD`
        : `${credits} crédit(s) estimé(s) (${detail}) × ${price} USD`,
  };
}

// ------------------------------------------------------------------ Google Gemini (images)
export interface GeminiRates {
  /** USD par million de jetons d'entrée (texte et images). */
  inputUsdPerMillion: number;
  /** USD par million de jetons de texte en sortie (réponse et raisonnement). */
  textOutputUsdPerMillion: number;
  /** USD par million de jetons d'image en sortie. */
  imageOutputUsdPerMillion: number;
}

export type GeminiImageSize = '512' | '1K' | '2K' | '4K';

export interface GeminiModelSpec {
  id: string;
  label: string;
  /** Étape du cycle de vie publiée par Google. */
  stage: 'stable' | 'preview' | 'deprecated' | 'retired';
  releasedAt: string;
  /** Date de retrait annoncée ; le modèle est refusé à partir de cette date. */
  retiresAt?: string;
  /** Emplacements acceptés (Vertex AI). */
  regions: string[];
  /** Tarifs de l'emplacement global et des emplacements non globaux (multi-régions, régions). */
  rates: { global: GeminiRates; nonGlobal: GeminiRates };
  /** Jetons consommés par une image en entrée. */
  inputTokensPerImage: number;
  /** Jetons d'une image en sortie selon la résolution. */
  outputImageTokens: Partial<Record<GeminiImageSize, number>>;
  maxImagesPerPrompt: number;
  notes?: string;
}

const GLOBAL = (input: number, text: number, image: number): GeminiRates => ({
  inputUsdPerMillion: input,
  textOutputUsdPerMillion: text,
  imageOutputUsdPerMillion: image,
});

/**
 * Modèles d'image Gemini encore pris en charge et compatibles avec l'essayage
 * (page « Generate Virtual Try-On Images » et pages de modèles, consultées le 4 décembre 2026).
 * `gemini-2.5-flash-image` (legacy) et `gemini-3.1-flash-lite-image` (non optimisé pour plusieurs
 * images de référence) sont volontairement absents.
 */
export const GEMINI_MODELS: Record<string, GeminiModelSpec> = {
  'gemini-3.1-flash-image': {
    id: 'gemini-3.1-flash-image',
    label: 'Gemini 3.1 Flash Image (Nano Banana 2)',
    stage: 'stable',
    releasedAt: '2026-05-28',
    retiresAt: '2027-05-28',
    regions: ['global', 'us', 'eu'],
    rates: { global: GLOBAL(0.5, 3, 60), nonGlobal: GLOBAL(0.55, 3.3, 66) },
    inputTokensPerImage: 1120,
    outputImageTokens: { '512': 747, '1K': 1120, '2K': 1680, '4K': 2520 },
    maxImagesPerPrompt: 14,
    notes: 'Retrait annoncé « 28 mai 2027 ou plus tard ». Résidence des données possible en multi-région UE.',
  },
  'gemini-nano-banana-2.1': {
    id: 'gemini-nano-banana-2.1',
    label: 'Gemini Nano Banana 2.1',
    stage: 'stable',
    releasedAt: '2026-10-06',
    regions: ['global'],
    rates: { global: GLOBAL(1.5, 7.5, 30), nonGlobal: GLOBAL(1.5, 7.5, 30) },
    inputTokensPerImage: 1120,
    outputImageTokens: { '1K': 1120, '2K': 1680, '4K': 3780 },
    maxImagesPerPrompt: 14,
    notes: 'Aucune date de retrait publiée. Emplacement global uniquement : pas de résidence des données.',
  },
  'gemini-3-pro-image': {
    id: 'gemini-3-pro-image',
    label: 'Gemini 3 Pro Image (Nano Banana Pro)',
    stage: 'stable',
    releasedAt: '2026-05-28',
    retiresAt: '2027-05-28',
    regions: ['global'],
    rates: { global: GLOBAL(2, 12, 120), nonGlobal: GLOBAL(2, 12, 120) },
    inputTokensPerImage: 560,
    outputImageTokens: { '1K': 1120, '2K': 1120, '4K': 2000 },
    maxImagesPerPrompt: 14,
    notes: 'Retrait annoncé « 28 mai 2027 ou plus tard ». Raisonnement toujours actif. Emplacement global uniquement.',
  },
};

export const GEMINI_IMAGE_SIZES: GeminiImageSize[] = ['512', '1K', '2K', '4K'];

export function geminiModel(model: string): GeminiModelSpec | null {
  return GEMINI_MODELS[model] ?? null;
}

export function isGeminiImageSize(v: unknown): v is GeminiImageSize {
  return typeof v === 'string' && (GEMINI_IMAGE_SIZES as string[]).includes(v);
}

export function geminiRates(spec: GeminiModelSpec, location: string): GeminiRates {
  return location === 'global' ? spec.rates.global : spec.rates.nonGlobal;
}

/** Jetons de la consigne texte (environ 4 caractères par jeton). */
const PROMPT_TOKENS_ESTIMATE = 150;

export function geminiEstimatedCost(
  spec: GeminiModelSpec,
  config: Record<string, unknown>,
  imageCount: number
): CallCost {
  const location = String(config.location ?? 'global');
  const rates = geminiRates(spec, location);
  const size: GeminiImageSize = isGeminiImageSize(config.imageSize) ? config.imageSize : '1K';
  const outputTokens = spec.outputImageTokens[size] ?? spec.outputImageTokens['1K'] ?? 1120;
  const inputTokens = imageCount * spec.inputTokensPerImage + PROMPT_TOKENS_ESTIMATE;
  const usd =
    (inputTokens / 1_000_000) * rates.inputUsdPerMillion + (outputTokens / 1_000_000) * rates.imageOutputUsdPerMillion;
  return {
    usd: round(usd),
    basis: `estimation : ${inputTokens} jetons d'entrée × ${rates.inputUsdPerMillion} USD/M + ${outputTokens} jetons d'image ${size} × ${rates.imageOutputUsdPerMillion} USD/M (hors raisonnement)`,
  };
}

export interface GeminiUsage {
  tokensIn?: number;
  tokensOut?: number;
  thoughtsTokens?: number;
  imageTokens?: number;
}

/**
 * Coût réel d'un appel Gemini à partir de `usageMetadata` : jetons d'entrée, jetons d'image en sortie,
 * jetons de texte et de raisonnement (facturés au tarif du texte en sortie).
 * Si le détail par modalité manque, les jetons d'image sont déduits de la résolution demandée.
 */
export function geminiActualCost(spec: GeminiModelSpec, config: Record<string, unknown>, usage: GeminiUsage): CallCost {
  const location = String(config.location ?? 'global');
  const rates = geminiRates(spec, location);
  const size: GeminiImageSize = isGeminiImageSize(config.imageSize) ? config.imageSize : '1K';
  const tokensIn = Math.max(0, usage.tokensIn ?? 0);
  const tokensOut = Math.max(0, usage.tokensOut ?? 0);
  const thoughts = Math.max(0, usage.thoughtsTokens ?? 0);
  const fallbackImageTokens = spec.outputImageTokens[size] ?? spec.outputImageTokens['1K'] ?? 1120;
  const imageTokens =
    usage.imageTokens !== undefined ? Math.max(0, usage.imageTokens) : Math.min(tokensOut, fallbackImageTokens);
  const textTokens = Math.max(0, tokensOut - imageTokens) + thoughts;
  const usd =
    (tokensIn / 1_000_000) * rates.inputUsdPerMillion +
    (imageTokens / 1_000_000) * rates.imageOutputUsdPerMillion +
    (textTokens / 1_000_000) * rates.textOutputUsdPerMillion;
  return {
    usd: round(usd),
    basis: `${tokensIn} jetons d'entrée × ${rates.inputUsdPerMillion} USD/M + ${imageTokens} jetons d'image × ${rates.imageOutputUsdPerMillion} USD/M + ${textTokens} jetons de texte/raisonnement × ${rates.textOutputUsdPerMillion} USD/M`,
  };
}

// ------------------------------------------------------------------ fal.ai
export function falCallCost(config: Record<string, unknown>): CallCost | null {
  const price = Number(config.priceUsd);
  if (!Number.isFinite(price) || price < 0) return null;
  return { usd: round(price), basis: `prix par image du modèle ${String(config.model ?? '')} sur fal.ai (non vérifié par le fournisseur)` };
}

/** Arrondi au dix-millième de centime (les tarifs sont en USD ; 1 USD = 100 centimes). */
export function roundCostCents(cents: number): number {
  return Math.round(cents * 10_000) / 10_000;
}
