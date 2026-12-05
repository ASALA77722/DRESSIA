import type { AppConfig } from '../../../config';
import { FalTryOnProvider, FAL_FASHN_MODEL, FAL_KLING_MODEL } from './fal';
import { FashnProvider, FASHN_MAX_MODEL, FASHN_MODELS, FASHN_V16_MODEL } from './fashn';
import { FAKE_MODEL, FAKE_PROVIDER_ID, fakeProviderAvailable, LocalFakeProvider } from './fake';
import { GeminiTryOnProvider } from './gemini';
import { falCallCost, fashnCallCost, geminiActualCost, geminiEstimatedCost, geminiModel, GEMINI_MODELS, type CallCost } from './pricing';
import type { TryOnProvider, TryOnUsage } from './types';
import { VertexTryOnProvider } from './vertex';

export type ProviderStatus = 'active' | 'retired';

export interface ActualCost {
  cost: CallCost;
  /** Vrai si le montant provient de la consommation renvoyée par le fournisseur ou d'un tarif déterministe. */
  certain: boolean;
}

/**
 * Description déclarative d'un fournisseur d'essayage. Le registre, le routage, l'administration et le
 * calcul des coûts s'appuient uniquement sur cette fiche : changer de fournisseur revient à modifier une
 * entrée ici (ou à en ajouter une), sans toucher au reste de l'application.
 */
export interface TryOnCatalogEntry {
  id: string;
  label: string;
  status: ProviderStatus;
  /** Motif affiché lorsque le fournisseur ne peut pas être activé. */
  retiredReason?: string;
  docsUrl: string;
  /** Variable d'environnement contenant le secret (repli si aucun secret n'est enregistré en base). */
  secretEnv?: string;
  secretLabel: string;
  defaultConfig: Record<string, unknown>;
  /** Modèles acceptés ; tout autre identifiant est refusé. */
  models: string[];
  /** Modèles explicitement interdits, avec le motif. */
  blockedModels: Record<string, string>;
  /** Le fournisseur accepte-t-il une graine (`seed`) pour reproduire une génération ? */
  deterministicSeed: boolean;
  /**
   * Fournisseur purement local (outil de test) : aucun appel réseau, aucun coût, aucun secret. Il n'est
   * jamais choisi tant qu'un fournisseur externe est opérationnel et ne peut pas servir de repli.
   */
  localOnly?: boolean;
  /** Disponibilité selon la configuration du serveur (par défaut : toujours disponible). */
  available?: (config: AppConfig) => boolean;
  create(): TryOnProvider;
  /** Coût estimé d'un appel pour `imageCount` images envoyées (une personne + les vêtements). */
  estimateCost(config: Record<string, unknown>, imageCount: number): CallCost | null;
  /** Coût réel d'un appel à partir de la consommation renvoyée par le fournisseur. */
  actualCost(config: Record<string, unknown>, usage: TryOnUsage | undefined): ActualCost | null;
}

const GEMINI_MODEL_IDS = Object.keys(GEMINI_MODELS);
const GEMINI_BLOCKED: Record<string, string> = {
  'gemini-2.5-flash-image': 'Modèle legacy : Google recommande de migrer vers Nano Banana 2.1.',
  'gemini-3.1-flash-lite-image': 'Non optimisé pour plusieurs images de référence : inadapté à l’essayage.',
  'virtual-try-on-001': 'Déprécié le 14 septembre 2026, retiré le 15 mars 2027.',
};

function geminiEstimate(config: Record<string, unknown>, imageCount: number): CallCost | null {
  const spec = geminiModel(String(config.model ?? ''));
  return spec ? geminiEstimatedCost(spec, config, imageCount) : null;
}

function geminiActual(config: Record<string, unknown>, usage: TryOnUsage | undefined): ActualCost | null {
  const spec = geminiModel(String(config.model ?? ''));
  if (!spec || !usage) return null;
  return { cost: geminiActualCost(spec, config, usage), certain: true };
}

export const TRYON_CATALOG: TryOnCatalogEntry[] = [
  {
    id: 'fashn',
    label: 'FASHN Try-On v1.6',
    status: 'active',
    docsUrl: 'https://docs.fashn.ai/api-reference/tryon-v1-6',
    secretEnv: 'FASHN_API_KEY',
    secretLabel: 'Clé API FASHN',
    defaultConfig: { model: FASHN_V16_MODEL, mode: 'balanced', moderationLevel: 'permissive', outputFormat: 'jpeg', creditPriceUsd: 0.075 },
    models: [...FASHN_MODELS],
    blockedModels: {},
    deterministicSeed: true,
    create: () => new FashnProvider('fashn'),
    estimateCost: (config) => fashnCallCost(String(config.model ?? FASHN_V16_MODEL), config),
    actualCost: (config, usage) => ({
      cost: fashnCallCost(String(config.model ?? FASHN_V16_MODEL), config, usage?.creditsUsed),
      certain: true,
    }),
  },
  {
    id: 'fashn-max',
    label: 'FASHN Try-On Max',
    status: 'active',
    docsUrl: 'https://docs.fashn.ai/api-reference/tryon-max',
    secretEnv: 'FASHN_API_KEY',
    secretLabel: 'Clé API FASHN',
    defaultConfig: { model: FASHN_MAX_MODEL, generationMode: 'balanced', resolution: '1k', outputFormat: 'jpeg', creditPriceUsd: 0.075 },
    models: [...FASHN_MODELS],
    blockedModels: {},
    deterministicSeed: true,
    create: () => new FashnProvider('fashn-max'),
    estimateCost: (config) => fashnCallCost(String(config.model ?? FASHN_MAX_MODEL), config),
    actualCost: (config, usage) => ({
      cost: fashnCallCost(String(config.model ?? FASHN_MAX_MODEL), config, usage?.creditsUsed),
      certain: true,
    }),
  },
  {
    id: 'gemini-vertex',
    label: 'Google Gemini sur Vertex AI',
    status: 'active',
    docsUrl: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/capabilities/generate-virtual-try-on-images',
    secretEnv: 'GOOGLE_SERVICE_ACCOUNT_JSON',
    secretLabel: 'JSON du compte de service Google',
    // Multi-région UE : le traitement des photos reste dans l'Union européenne (modèle 3.1 Flash Image).
    defaultConfig: { model: 'gemini-3.1-flash-image', location: 'eu', imageSize: '1K' },
    models: GEMINI_MODEL_IDS,
    blockedModels: GEMINI_BLOCKED,
    deterministicSeed: false,
    create: () => new GeminiTryOnProvider('gemini-vertex', 'vertex'),
    estimateCost: geminiEstimate,
    actualCost: geminiActual,
  },
  {
    id: 'gemini',
    label: 'Google Gemini (API Developer)',
    status: 'active',
    docsUrl: 'https://ai.google.dev/gemini-api/docs/image-generation',
    secretEnv: 'GEMINI_API_KEY',
    secretLabel: 'Clé API Gemini',
    defaultConfig: { model: 'gemini-nano-banana-2.1', location: 'global', imageSize: '1K' },
    models: GEMINI_MODEL_IDS,
    blockedModels: GEMINI_BLOCKED,
    deterministicSeed: false,
    create: () => new GeminiTryOnProvider('gemini', 'developer'),
    estimateCost: geminiEstimate,
    actualCost: geminiActual,
  },
  {
    id: 'fal',
    label: 'fal.ai — FASHN Try-On v1.6',
    status: 'active',
    docsUrl: 'https://fal.ai/models/fal-ai/fashn/tryon/v1.6',
    secretEnv: 'FAL_KEY',
    secretLabel: 'Clé fal.ai',
    defaultConfig: { model: FAL_FASHN_MODEL, priceUsd: 0.075 },
    models: [FAL_FASHN_MODEL],
    blockedModels: { [FAL_KLING_MODEL]: 'Kling Kolors v1.5 est déprécié (« no longer supported »).' },
    deterministicSeed: true,
    create: () => new FalTryOnProvider(),
    estimateCost: (config) => falCallCost(config),
    // fal.ai ne renvoie aucune consommation : le prix publié est enregistré comme coût non vérifié.
    actualCost: (config) => {
      const cost = falCallCost(config);
      return cost ? { cost, certain: false } : null;
    },
  },
  {
    id: 'vertex',
    label: 'Google Vertex AI Virtual Try-On (retiré)',
    status: 'retired',
    retiredReason:
      'Le modèle virtual-try-on-001 est déprécié depuis le 14 septembre 2026 et retiré le 15 mars 2027, sans remplaçant documenté. Utilisez « Google Gemini sur Vertex AI ».',
    docsUrl: 'https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/vto/virtual-try-on-001',
    secretEnv: 'GOOGLE_SERVICE_ACCOUNT_JSON',
    secretLabel: 'JSON du compte de service Google',
    defaultConfig: { model: 'virtual-try-on-001', location: 'us-central1' },
    models: ['virtual-try-on-001'],
    blockedModels: {},
    deterministicSeed: true,
    create: () => new VertexTryOnProvider(),
    estimateCost: () => ({ usd: 0.06, basis: '0,06 USD par image de sortie (tarif historique)' }),
    actualCost: () => null,
  },
  {
    id: FAKE_PROVIDER_ID,
    label: 'Faux fournisseur local (tests)',
    status: 'active',
    docsUrl: 'https://github.com/ASALA77722/DRESSIA',
    secretLabel: '',
    defaultConfig: { model: FAKE_MODEL },
    models: [FAKE_MODEL],
    blockedModels: {},
    deterministicSeed: true,
    localOnly: true,
    available: fakeProviderAvailable,
    create: () => new LocalFakeProvider(),
    estimateCost: () => ({ usd: 0, basis: 'aucun coût : traitement local, aucun appel externe' }),
    actualCost: () => ({ cost: { usd: 0, basis: 'aucun coût : traitement local, aucun appel externe' }, certain: true }),
  },
];

export function tryOnEntry(provider: string): TryOnCatalogEntry | null {
  return TRYON_CATALOG.find((e) => e.id === provider) ?? null;
}
