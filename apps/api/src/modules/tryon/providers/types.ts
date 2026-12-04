import type { Slot } from '../../wardrobe/catalog';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface ProviderContext {
  /** Clé API ou identifiants du fournisseur (jamais exposés au client). */
  secret: string;
  config: Record<string, unknown>;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  pollIntervalMs?: number;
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

export interface TryOnResult {
  image: Buffer;
  mimeType: string;
  providerJobId?: string;
  model: string;
}

export interface TryOnCapabilities {
  /** Le fournisseur accepte-t-il plusieurs vêtements en un seul appel ? */
  multiGarment: boolean;
  maxGarments: number;
  supportedSlots: Slot[];
}

/**
 * Contrat commun à tous les fournisseurs d'essayage virtuel.
 * Pour changer de fournisseur, il suffit d'enregistrer une autre implémentation dans le registre.
 */
export interface TryOnProvider {
  id: string;
  capabilities: TryOnCapabilities;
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
}

export interface LlmProvider {
  id: string;
  complete(messages: LlmMessage[], ctx: ProviderContext & { json?: boolean }): Promise<LlmResult>;
}
