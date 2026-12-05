import { and, asc, eq } from 'drizzle-orm';
import type { AppConfig } from '../../config';
import type { Db } from '../../db/client';
import { providerConfigs } from '../../db/schema';
import { decryptSecret, encryptSecret, secretFingerprint } from '../../lib/crypto';
import { badRequest } from '../../lib/errors';
import { looksLikeSecretKey } from '../../lib/redact';
import { GeminiLlmProvider } from '../stylist/providers/gemini';
import { OpenAiCompatibleLlmProvider } from '../stylist/providers/openai';
import { TRYON_CATALOG, tryOnEntry, type ActualCost, type TryOnCatalogEntry } from '../tryon/providers/catalog';
import { roundCostCents, type CallCost } from '../tryon/providers/pricing';
import type { FetchLike, LlmProvider, TryOnProvider, TryOnUsage } from '../tryon/providers/types';

export type ProviderKind = 'tryon' | 'llm';

export interface ResolvedProvider {
  kind: ProviderKind;
  provider: string;
  config: Record<string, unknown>;
  secret: string;
  /** Coût de référence d'un appel (centimes USD), pour l'affichage. */
  costPerGenerationCents: number;
  costBasis: string;
  currency: string;
  trainsOnData: boolean;
  dataRetention: string;
  /** Fournisseur purement local (outil de test) : aucun appel externe, aucun coût, jamais utilisé comme repli. */
  localOnly: boolean;
  /** Coût estimé d'un appel envoyant `imageCount` images. */
  estimateCost(imageCount?: number): CallCost;
  /** Coût réel d'un appel terminé, à partir de la consommation renvoyée par le fournisseur. */
  actualCost(usage: TryOnUsage | undefined): ActualCost;
}

export interface ProviderSummary {
  kind: ProviderKind;
  provider: string;
  label: string;
  /** `retired` : le fournisseur ne peut plus être activé (modèle retiré ou déprécié). */
  status: 'active' | 'retired';
  retiredReason: string | null;
  docsUrl: string | null;
  secretLabel: string | null;
  isEnabled: boolean;
  isDefault: boolean;
  ready: boolean;
  hasSecret: boolean;
  /** Empreinte non réversible du secret chargé (jamais un caractère de la clé). */
  secretFingerprint: string | null;
  /** Configuration effective (valeurs par défaut du catalogue, réglages enregistrés, environnement). */
  config: Record<string, unknown>;
  /** Réglages réellement enregistrés en base, sans les valeurs par défaut ni l'environnement. */
  storedConfig: Record<string, unknown>;
  model: string | null;
  models: string[];
  supportsSeed: boolean;
  modelAllowed: boolean;
  modelWarning: string | null;
  /** Coût effectif d'un appel : grille tarifaire du catalogue, ou coût forcé par l'administrateur. */
  costPerGenerationCents: number;
  costOverrideCents: number | null;
  costBasis: string;
  currency: string;
  dataRetention: string;
  trainsOnData: boolean;
  /** Fournisseur purement local (outil de test) : aucun secret, aucune conservation externe. */
  localOnly: boolean;
  notes: string;
}

export interface ProviderUpdate {
  isEnabled?: boolean;
  isDefault?: boolean;
  config?: Record<string, unknown>;
  /** Nouveau secret ; `null` supprime le secret enregistré ; absent = inchangé. */
  secret?: string | null;
  /** Coût forcé par appel (centimes) ; `null` revient à la grille tarifaire du catalogue. */
  costPerGenerationCents?: number | null;
  currency?: string;
  dataRetention?: string;
  trainsOnData?: boolean;
  notes?: string;
}

const LLM_LABELS: Record<string, string> = {
  'llm:gemini': 'Google Gemini (texte)',
  'llm:openai-compatible': 'API compatible OpenAI (Groq, Mistral…)',
};

const LLM_PROVIDERS: Record<string, LlmProvider> = {
  gemini: new GeminiLlmProvider(),
  'openai-compatible': new OpenAiCompatibleLlmProvider(),
};

/** Adaptateurs d'essayage, construits à partir du catalogue déclaratif. */
const TRYON_PROVIDERS: Record<string, TryOnProvider> = Object.fromEntries(TRYON_CATALOG.map((e) => [e.id, e.create()]));

const NO_COST: CallCost = { usd: 0, basis: 'aucun coût de référence' };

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
      if (provider === 'vertex' || provider === 'gemini-vertex') return s.googleServiceAccountJson;
      if (provider === 'gemini') return s.geminiApiKey;
    } else {
      if (provider === 'gemini') return s.geminiApiKey;
      if (provider === 'openai-compatible') return s.groqApiKey ?? s.openAiApiKey;
    }
    return undefined;
  }

  private envConfig(kind: ProviderKind, provider: string): Record<string, unknown> {
    const s = this.config.secrets;
    if (kind === 'tryon' && (provider === 'vertex' || provider === 'gemini-vertex')) {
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
   * Le verrou de dépense (`tryon_spend_lock`) reste le garde-fou : aucun appel n'est envoyé tant qu'il est actif.
   */
  async applyEnvironmentSecrets(): Promise<void> {
    const rows = await this.db.select().from(providerConfigs);
    for (const row of rows) {
      const env = this.envSecret(row.kind, row.provider);
      const entry = row.kind === 'tryon' ? tryOnEntry(row.provider) : null;
      if (env && !row.secretEnc && !row.isEnabled && entry?.status !== 'retired') {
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

  /** Configuration effective : valeurs par défaut du catalogue, puis réglages enregistrés, puis environnement. */
  private configOf(row: typeof providerConfigs.$inferSelect): Record<string, unknown> {
    const entry = row.kind === 'tryon' ? tryOnEntry(row.provider) : null;
    return { ...(entry?.defaultConfig ?? {}), ...row.config, ...this.envConfig(row.kind, row.provider) };
  }

  private modelCheck(entry: TryOnCatalogEntry, config: Record<string, unknown>): { allowed: boolean; warning: string | null } {
    const model = String(config.model ?? '');
    if (!model) return { allowed: false, warning: 'Aucun modèle configuré.' };
    if (entry.blockedModels[model]) return { allowed: false, warning: entry.blockedModels[model] };
    if (!entry.models.includes(model)) {
      return { allowed: false, warning: `Modèle inconnu pour ce fournisseur. Modèles acceptés : ${entry.models.join(', ')}.` };
    }
    return { allowed: true, warning: null };
  }

  /** Coût de référence : coût forcé par l'administrateur, sinon grille tarifaire du catalogue. */
  private pricing(row: typeof providerConfigs.$inferSelect, config: Record<string, unknown>): { cost: CallCost; override: boolean } {
    if (row.costPerGenerationCents !== null && row.costPerGenerationCents !== undefined) {
      return {
        cost: { usd: row.costPerGenerationCents / 100, basis: 'coût forcé par l’administrateur' },
        override: true,
      };
    }
    const entry = row.kind === 'tryon' ? tryOnEntry(row.provider) : null;
    const cost = entry?.estimateCost(config, 2) ?? NO_COST;
    return { cost, override: false };
  }

  private toSummary(row: typeof providerConfigs.$inferSelect): ProviderSummary {
    const secret = this.secretOf(row);
    const entry = row.kind === 'tryon' ? tryOnEntry(row.provider) : null;
    const config = this.configOf(row);
    const model = config.model === undefined ? null : String(config.model);
    const check = entry ? this.modelCheck(entry, config) : { allowed: true, warning: null };
    const { cost, override } = this.pricing(row, config);
    const impl = row.kind === 'tryon' ? TRYON_PROVIDERS[row.provider] : LLM_PROVIDERS[row.provider];
    const localOnly = entry?.localOnly === true;
    const available = entry?.available ? entry.available(this.config) : true;
    return {
      kind: row.kind,
      provider: row.provider,
      label: entry?.label ?? LLM_LABELS[`${row.kind}:${row.provider}`] ?? row.provider,
      status: entry?.status ?? 'active',
      retiredReason: entry?.retiredReason ?? null,
      docsUrl: entry?.docsUrl ?? null,
      secretLabel: entry?.secretLabel ?? null,
      isEnabled: row.isEnabled,
      isDefault: row.isDefault,
      ready: row.isEnabled && !!impl && (entry ? entry.status === 'active' && check.allowed && available && (localOnly || !!secret) : !!secret),
      hasSecret: !!secret,
      secretFingerprint: secret ? secretFingerprint(secret) : null,
      config,
      storedConfig: row.config,
      model,
      models: entry?.models ?? [],
      supportsSeed: entry?.deterministicSeed ?? false,
      modelAllowed: check.allowed,
      modelWarning: check.warning,
      costPerGenerationCents: roundCostCents(cost.usd * 100),
      costOverrideCents: row.costPerGenerationCents ?? null,
      costBasis: cost.basis,
      currency: row.currency,
      dataRetention: row.dataRetention,
      trainsOnData: row.trainsOnData,
      localOnly,
      notes: row.notes,
    };
  }

  async list(kind?: ProviderKind): Promise<ProviderSummary[]> {
    const rows = kind
      ? await this.db.select().from(providerConfigs).where(eq(providerConfigs.kind, kind)).orderBy(asc(providerConfigs.provider))
      : await this.db.select().from(providerConfigs).orderBy(asc(providerConfigs.kind), asc(providerConfigs.provider));
    return rows.map((r) => this.toSummary(r));
  }

  private toResolved(row: typeof providerConfigs.$inferSelect): ResolvedProvider {
    const config = this.configOf(row);
    const { cost } = this.pricing(row, config);
    const entry = row.kind === 'tryon' ? tryOnEntry(row.provider) : null;
    return {
      kind: row.kind,
      provider: row.provider,
      config,
      secret: this.secretOf(row) ?? '',
      costPerGenerationCents: roundCostCents(cost.usd * 100),
      costBasis: cost.basis,
      currency: row.currency,
      trainsOnData: row.trainsOnData,
      dataRetention: row.dataRetention,
      localOnly: entry?.localOnly === true,
      estimateCost: (imageCount = 2) => (entry ? (entry.estimateCost(config, imageCount) ?? cost) : cost),
      actualCost: (usage) => {
        const actual = entry?.actualCost(config, usage);
        if (actual) return actual;
        return { cost: entry ? (entry.estimateCost(config, 2) ?? cost) : cost, certain: true };
      },
    };
  }

  /**
   * Fournisseurs opérationnels (activés, secret présent, adaptateur et modèle valides), le fournisseur
   * par défaut en premier puis l'ordre alphabétique. Un fournisseur retiré ou un modèle non pris en charge
   * n'en fait jamais partie.
   */
  async ready(kind: ProviderKind): Promise<ResolvedProvider[]> {
    const rows = await this.db
      .select()
      .from(providerConfigs)
      .where(and(eq(providerConfigs.kind, kind), eq(providerConfigs.isEnabled, true)))
      .orderBy(asc(providerConfigs.provider));
    const usable = rows.filter((r) => {
      if (r.kind === 'tryon') {
        const entry = tryOnEntry(r.provider);
        if (!entry || entry.status !== 'active' || !TRYON_PROVIDERS[r.provider]) return false;
        if (!this.modelCheck(entry, this.configOf(r)).allowed) return false;
        if (entry.available && !entry.available(this.config)) return false;
        return entry.localOnly === true || !!this.secretOf(r);
      }
      return !!LLM_PROVIDERS[r.provider] && !!this.secretOf(r);
    });
    usable.sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.provider.localeCompare(b.provider));
    return usable.map((r) => this.toResolved(r));
  }

  /** Renvoie le fournisseur à utiliser (demandé, puis par défaut, puis premier activé), ou null. */
  async resolve(kind: ProviderKind, preferred?: string): Promise<ResolvedProvider | null> {
    const usable = await this.ready(kind);
    if (!usable.length) return null;
    return (preferred ? usable.find((r) => r.provider === preferred) : undefined) ?? usable[0]!;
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
    if (!existing) throw badRequest('UNKNOWN_PROVIDER', 'Fournisseur inconnu.');
    const entry = kind === 'tryon' ? tryOnEntry(provider) : null;
    if (kind === 'tryon' && !entry) throw badRequest('UNKNOWN_PROVIDER', 'Fournisseur d’essayage inconnu.');

    if (entry) {
      if (update.isEnabled === true && entry.status === 'retired') {
        throw badRequest('PROVIDER_RETIRED', entry.retiredReason ?? 'Ce fournisseur est retiré.');
      }
      if (update.isEnabled === true && entry.available && !entry.available(this.config)) {
        throw badRequest('PROVIDER_UNAVAILABLE', 'Ce fournisseur n’est pas disponible sur ce serveur.');
      }
      if (update.trainsOnData === true) {
        throw badRequest('TRAINING_NOT_ALLOWED', 'Un fournisseur d’essayage ne peut pas être activé avec entraînement sur les photos des utilisateurs.');
      }
      if (update.config) {
        const suspicious = Object.keys(update.config).filter(looksLikeSecretKey);
        if (suspicious.length) {
          throw badRequest('SECRET_IN_CONFIG', `Un secret ne doit jamais être placé dans la configuration (${suspicious.join(', ')}). Utilisez le champ « secret ».`);
        }
        const check = this.modelCheck(entry, { ...entry.defaultConfig, ...update.config, ...this.envConfig(kind, provider) });
        if (!check.allowed) throw badRequest('MODEL_NOT_ALLOWED', check.warning ?? 'Modèle non autorisé.');
      }
    }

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
