import { and, asc, eq } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { Db } from '../../db/client';
import { providerConfigs } from '../../db/schema';
import { decryptSecret, encryptSecret, maskSecret } from '../../lib/crypto';
import { FashnProvider } from '../tryon/providers/fashn';
import { FalTryOnProvider } from '../tryon/providers/fal';
import { GeminiTryOnProvider } from '../tryon/providers/gemini';
import { VertexTryOnProvider } from '../tryon/providers/vertex';
import type { FetchLike, LlmProvider, TryOnProvider } from '../tryon/providers/types';
import { GeminiLlmProvider } from '../stylist/providers/gemini';
import { OpenAiCompatibleLlmProvider } from '../stylist/providers/openai';

export type ProviderKind = 'tryon' | 'llm';

export interface ResolvedProvider {
  kind: ProviderKind;
  provider: string;
  config: Record<string, unknown>;
  secret: string;
  costPerGenerationCents: number;
  currency: string;
  trainsOnData: boolean;
  dataRetention: string;
}

export interface ProviderSummary {
  kind: ProviderKind;
  provider: string;
  label: string;
  isEnabled: boolean;
  isDefault: boolean;
  ready: boolean;
  hasSecret: boolean;
  secretMasked: string | null;
  config: Record<string, unknown>;
  costPerGenerationCents: number;
  currency: string;
  dataRetention: string;
  trainsOnData: boolean;
  notes: string;
}

export interface ProviderUpdate {
  isEnabled?: boolean;
  isDefault?: boolean;
  config?: Record<string, unknown>;
  /** Nouveau secret ; `null` supprime le secret enregistré ; absent = inchangé. */
  secret?: string | null;
  costPerGenerationCents?: number;
  currency?: string;
  dataRetention?: string;
  trainsOnData?: boolean;
  notes?: string;
}

const LABELS: Record<string, string> = {
  'tryon:fashn': 'FASHN Try-On v1.6',
  'tryon:fashn-max': 'FASHN Try-On Max',
  'tryon:vertex': 'Google Vertex AI Virtual Try-On',
  'tryon:fal': 'fal.ai — Kling Kolors Virtual Try-On',
  'tryon:gemini': 'Google Gemini (Nano Banana)',
  'llm:gemini': 'Google Gemini (texte)',
  'llm:openai-compatible': 'API compatible OpenAI (Groq, Mistral…)',
};

const TRYON_PROVIDERS: Record<string, TryOnProvider> = {
  fashn: new FashnProvider('fashn'),
  'fashn-max': new FashnProvider('fashn-max'),
  vertex: new VertexTryOnProvider(),
  fal: new FalTryOnProvider(),
  gemini: new GeminiTryOnProvider(),
};

const LLM_PROVIDERS: Record<string, LlmProvider> = {
  gemini: new GeminiLlmProvider(),
  'openai-compatible': new OpenAiCompatibleLlmProvider(),
};

/**
 * Registre des fournisseurs IA. Les clés sont stockées chiffrées (AES-256-GCM) en base
 * ou lues dans l'environnement du serveur ; elles ne sont jamais renvoyées au client.
 */
export class ProviderRegistry {
  /** `fetchImpl` permet d'injecter un client HTTP (tests) sans toucher au code des fournisseurs. */
  constructor(
    private readonly db: Db,
    private readonly config: AppConfig,
    public fetchImpl?: FetchLike
  ) {}

  private envSecret(kind: ProviderKind, provider: string): string | undefined {
    const s = this.config.secrets;
    if (kind === 'tryon') {
      if (provider === 'fashn' || provider === 'fashn-max') return s.fashnApiKey;
      if (provider === 'fal') return s.falKey;
      if (provider === 'vertex') return s.googleServiceAccountJson;
      if (provider === 'gemini') return s.geminiApiKey;
    } else {
      if (provider === 'gemini') return s.geminiApiKey;
      if (provider === 'openai-compatible') return s.groqApiKey ?? s.openAiApiKey;
    }
    return undefined;
  }

  private envConfig(kind: ProviderKind, provider: string): Record<string, unknown> {
    const s = this.config.secrets;
    if (kind === 'tryon' && provider === 'vertex') {
      return {
        ...(s.googleProjectId ? { projectId: s.googleProjectId } : {}),
        ...(s.googleLocation ? { location: s.googleLocation } : {}),
      };
    }
    if (kind === 'llm' && provider === 'openai-compatible' && s.openAiBaseUrl) {
      return { baseUrl: s.openAiBaseUrl };
    }
    return {};
  }

  /**
   * Au démarrage : active les fournisseurs dont la clé est présente dans l'environnement
   * et qui n'ont pas encore de secret enregistré en base (l'administrateur garde la main).
   */
  async applyEnvironmentSecrets(): Promise<void> {
    const rows = await this.db.select().from(providerConfigs);
    for (const row of rows) {
      const env = this.envSecret(row.kind, row.provider);
      if (env && !row.secretEnc && !row.isEnabled) {
        await this.db
          .update(providerConfigs)
          .set({ isEnabled: true, updatedAt: new Date() })
          .where(eq(providerConfigs.id, row.id));
      }
    }
  }

  private secretOf(row: typeof providerConfigs.$inferSelect): string | null {
    if (row.secretEnc) {
      try {
        return decryptSecret(row.secretEnc, this.config.encryptionKey);
      } catch {
        return null;
      }
    }
    return this.envSecret(row.kind, row.provider) ?? null;
  }

  private toSummary(row: typeof providerConfigs.$inferSelect): ProviderSummary {
    const secret = this.secretOf(row);
    return {
      kind: row.kind,
      provider: row.provider,
      label: LABELS[`${row.kind}:${row.provider}`] ?? row.provider,
      isEnabled: row.isEnabled,
      isDefault: row.isDefault,
      ready: row.isEnabled && !!secret && !!(row.kind === 'tryon' ? TRYON_PROVIDERS[row.provider] : LLM_PROVIDERS[row.provider]),
      hasSecret: !!secret,
      secretMasked: secret ? maskSecret(secret) : null,
      config: { ...row.config, ...this.envConfig(row.kind, row.provider) },
      costPerGenerationCents: row.costPerGenerationCents,
      currency: row.currency,
      dataRetention: row.dataRetention,
      trainsOnData: row.trainsOnData,
      notes: row.notes,
    };
  }

  async list(kind?: ProviderKind): Promise<ProviderSummary[]> {
    const rows = kind
      ? await this.db.select().from(providerConfigs).where(eq(providerConfigs.kind, kind)).orderBy(asc(providerConfigs.provider))
      : await this.db.select().from(providerConfigs).orderBy(asc(providerConfigs.kind), asc(providerConfigs.provider));
    return rows.map((r) => this.toSummary(r));
  }

  /** Renvoie le fournisseur à utiliser (demandé, puis par défaut, puis premier activé), ou null. */
  async resolve(kind: ProviderKind, preferred?: string): Promise<ResolvedProvider | null> {
    const rows = await this.db
      .select()
      .from(providerConfigs)
      .where(and(eq(providerConfigs.kind, kind), eq(providerConfigs.isEnabled, true)));
    const usable = rows.filter((r) => {
      const impl = kind === 'tryon' ? TRYON_PROVIDERS[r.provider] : LLM_PROVIDERS[r.provider];
      return !!impl && !!this.secretOf(r);
    });
    if (!usable.length) return null;
    const row = (preferred ? usable.find((r) => r.provider === preferred) : undefined) ?? usable.find((r) => r.isDefault) ?? usable[0]!;
    return {
      kind,
      provider: row.provider,
      config: { ...row.config, ...this.envConfig(kind, row.provider) },
      secret: this.secretOf(row)!,
      costPerGenerationCents: row.costPerGenerationCents,
      currency: row.currency,
      trainsOnData: row.trainsOnData,
      dataRetention: row.dataRetention,
    };
  }

  implementation(kind: ProviderKind, provider: string): TryOnProvider | LlmProvider | null {
    return kind === 'tryon' ? (TRYON_PROVIDERS[provider] ?? null) : (LLM_PROVIDERS[provider] ?? null);
  }

  tryOn(provider: string): TryOnProvider | null {
    return TRYON_PROVIDERS[provider] ?? null;
  }

  llm(provider: string): LlmProvider | null {
    return LLM_PROVIDERS[provider] ?? null;
  }

  async save(kind: ProviderKind, provider: string, update: ProviderUpdate, actorId: string | null): Promise<ProviderSummary> {
    const [existing] = await this.db
      .select()
      .from(providerConfigs)
      .where(and(eq(providerConfigs.kind, kind), eq(providerConfigs.provider, provider)));
    if (!existing) throw new Error('Fournisseur inconnu.');

    const patch: Partial<typeof providerConfigs.$inferInsert> = { updatedAt: new Date(), updatedBy: actorId };
    if (update.isEnabled !== undefined) patch.isEnabled = update.isEnabled;
    if (update.config !== undefined) patch.config = update.config;
    if (update.secret !== undefined) {
      patch.secretEnc = update.secret ? encryptSecret(update.secret, this.config.encryptionKey) : null;
    }
    if (update.costPerGenerationCents !== undefined) patch.costPerGenerationCents = update.costPerGenerationCents;
    if (update.currency !== undefined) patch.currency = update.currency;
    if (update.dataRetention !== undefined) patch.dataRetention = update.dataRetention;
    if (update.trainsOnData !== undefined) patch.trainsOnData = update.trainsOnData;
    if (update.notes !== undefined) patch.notes = update.notes;

    if (update.isDefault) {
      await this.db
        .update(providerConfigs)
        .set({ isDefault: false })
        .where(eq(providerConfigs.kind, kind));
      patch.isDefault = true;
    } else if (update.isDefault === false) {
      patch.isDefault = false;
    }

    const [row] = await this.db
      .update(providerConfigs)
      .set(patch)
      .where(eq(providerConfigs.id, existing.id))
      .returning();
    return this.toSummary(row!);
  }
}
