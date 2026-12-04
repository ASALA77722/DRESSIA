import type { Slot } from '../../wardrobe/catalog';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderContext {
  /** Clé API ou identifiants du fournisseur (jamais exposés au client). */
  secret: string;
  config: Record<string, unknown>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  pollIntervalMs?: number;
  /** Intervalle minimal entre deux lectures de statut chez un même fournisseur (limite de débit documentée). */
  statusMinIntervalMs?: number;
  /** Autorise un fournisseur purement local (faux fournisseur de test) : jamais vrai en production. */
  allowLocal?: boolean;
  signal?: AbortSignal;
}

export interface TryOnGarmentInput {
  image: Buffer;
  mimeType: string;
  slot: Slot;
  name: string;
}

export interface TryOnRequest {
  personImage: Buffer;
  personMimeType: string;
  garments: TryOnGarmentInput[];
}

/** Consommation réelle renvoyée par le fournisseur (crédits FASHN, jetons Gemini). */
export interface TryOnUsage {
  creditsUsed?: number;
  tokensIn?: number;
  tokensOut?: number;
  thoughtsTokens?: number;
  imageTokens?: number;
}

export interface TryOnResult {
  image: Buffer;
  mimeType: string;
  providerJobId?: string;
  model: string;
  usage?: TryOnUsage;
}

export interface TryOnCapabilities {
  /** Le fournisseur accepte-t-il plusieurs vêtements en un seul appel ? */
  multiGarment: boolean;
  maxGarments: number;
  supportedSlots: Slot[];
}

/**
 * Contrat commun à tous les fournisseurs d'essayage virtuel.
 * Pour changer de fournisseur, il suffit d'enregistrer une autre implémentation dans le catalogue.
 */
export interface TryOnProvider {
  id: string;
  capabilities: TryOnCapabilities;
  /** Capacités effectives selon la configuration (le modèle choisi peut changer les pièces acceptées). */
  capabilitiesFor?(config: Record<string, unknown>): TryOnCapabilities;
  generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult>;
}

export interface LlmMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmResult {
  text: string;
  model: string;
  tokensIn?: number;
  tokensOut?: number;
  /** Jetons d'entrée servis par le cache du fournisseur (facturés au tarif « cache »). */
  cachedTokensIn?: number;
  /** Jetons de réflexion, facturés comme des jetons de sortie. */
  reasoningTokens?: number;
}

export interface LlmProvider {
  id: string;
  complete(messages: LlmMessage[], ctx: ProviderContext & { json?: boolean }): Promise<LlmResult>;
}
