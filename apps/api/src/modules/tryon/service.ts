import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm';
import { signedFileUrl, type AppContext } from '../../context';
import type { Db } from '../../db/client';
import { creditReservations, files, garments, tryonJobs, users, type TryOnGarmentRef, type TryOnStep } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';
import { allowsFallback, AppError, badRequest, conflict, notFound, ProviderError, serviceUnavailable } from '../../lib/errors';
import { redactText } from '../../lib/redact';
import { processUpload } from '../files/image';
import type { ResolvedProvider } from '../providers/registry';
import { slotForCategory, type Slot } from '../wardrobe/catalog';
import { tryOnEntry } from './providers/catalog';
import { fashnCredits, roundCostCents } from './providers/pricing';
import type { TryOnCapabilities, TryOnResult } from './providers/types';
import { DEFAULT_ROUTING, DEFAULT_SPEND_CAP_CENTS, parseRouting, parseSpendCap, ROUTING_SETTING_KEY, SPEND_CAP_KEY, SPEND_LOCK_KEY } from './routing';
import { isUserFreeTrialEligible } from '../billing/trial-guard';

const SLOT_ORDER: Slot[] = ['dress', 'bottom', 'top', 'outerwear', 'shoes', 'accessory'];
const MAX_GARMENTS = 4;
/** Exécuteur SQL : la base, ou la transaction en cours lors d'un contrôle atomique. */
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type Executor = Db | Tx;
/**
 * Verrou consultatif sérialisant le contrôle du plafond de dépense et l'insertion d'un travail.
 * Il est libéré à la fin de la transaction et partagé par toutes les instances de l'API.
 */
const SPEND_CAP_LOCK = sql`SELECT pg_advisory_xact_lock(7391827364::bigint)`;
/** Dimensions minimales et rapport maximal d'une photo acceptés par FASHN (documentation Try-On Max). */
const MIN_IMAGE_SIDE = 15;
const MAX_IMAGE_RATIO = 16;

export type TryOnQuality = 'standard' | 'hd';

export interface CreateTryOnInput {
  personFileId: string;
  garmentIds: string[];
  /** Qualité demandée : 'standard' (1 crédit) ou 'hd' (tarif proportionnel au coût fournisseur). */
  quality?: TryOnQuality;
  /** Réservé aux administrateurs (essais) : force un fournisseur. Ignoré pour les autres comptes. */
  provider?: string;
}

interface Selection {
  primary: ResolvedProvider;
  /** Repli de même nature (un seul appel ou chaîne d'appels), dans l'ordre de la politique. */
  fallbacks: ResolvedProvider[];
  multiGarment: boolean;
}

type StepInput = { image: Buffer; mimeType: string; slot: Slot; name: string };

function assertImageBounds(file: { width?: number | null; height?: number | null }, label: string): void {
  if (file.width === null || file.width === undefined || file.height === null || file.height === undefined) return;
  if (file.width < MIN_IMAGE_SIDE || file.height < MIN_IMAGE_SIDE) {
    throw badRequest('IMAGE_TOO_SMALL', `${label} est trop petite : ${MIN_IMAGE_SIDE} × ${MIN_IMAGE_SIDE} pixels minimum.`);
  }
  const ratio = file.width / file.height;
  if (ratio > MAX_IMAGE_RATIO || ratio < 1 / MAX_IMAGE_RATIO) {
    throw badRequest('IMAGE_ASPECT_RATIO', `${label} a un format trop allongé (de 1:${MAX_IMAGE_RATIO} à ${MAX_IMAGE_RATIO}:1).`);
  }
}

function userMessage(err: unknown, secret?: string): { code: string; message: string } {
  if (err instanceof ProviderError) {
    const none = 'Aucun crédit n’a été débité.';
    switch (err.code) {
      case 'PoseError':
        return {
          code: err.code,
          message: `Aucune personne n’a été détectée sur la photo. Utilisez une photo en pied, de face et bien éclairée. ${none}`,
        };
      case 'ContentModerationError':
        return { code: err.code, message: `La photo ou le vêtement a été refusé par le filtre de contenu du fournisseur. ${none}` };
      case 'ImageLoadError':
      case 'InputValidationError':
        return { code: err.code, message: `Le fournisseur n’a pas pu lire une image ou un paramètre. Vérifiez les photos. ${none}` };
      case 'PROVIDER_AUTH':
      case 'PROVIDER_BILLING':
      case 'PROVIDER_CONFIG':
        return { code: err.code, message: `Le service d’essayage est momentanément indisponible (configuration du fournisseur). ${none}` };
      case 'PROVIDER_RATE_LIMIT':
        return { code: err.code, message: `Le service d’essayage est très sollicité. Réessayez dans quelques instants. ${none}` };
      case 'PROVIDER_REQUEST':
        return { code: err.code, message: `La requête a été refusée par le fournisseur (paramètre ou image invalide). ${none}` };
      case 'OUTPUT_EXPIRED':
        return { code: err.code, message: `L’image générée n’est plus disponible chez le fournisseur. Relancez l’essayage. ${none}` };
      case 'TIMEOUT':
        return { code: err.code, message: `La génération a pris trop de temps. ${none}` };
      default:
        return { code: err.code, message: `${redactText(err.message, [secret])} ${none}` };
    }
  }
  if (err instanceof AppError) return { code: err.code, message: err.message };
  return { code: 'INTERNAL_ERROR', message: 'Une erreur inattendue est survenue. Aucun crédit n’a été débité.' };
}

export class TryOnService {
  constructor(private readonly ctx: AppContext) {}

  /** Quota d'essayages inclus (3 essayages standard offerts une seule fois par compte éligible). */
  async quota(
    userId: string,
    opts: {
      includeInFlight?: boolean;
      db?: Executor;
      preloaded?: { rawLimit: number; premiumLimit: number; quotaMode: string; eligible: boolean };
    } = {}
  ): Promise<{ plan: 'free' | 'premium'; limit: number; used: number; remaining: number; oneTime: boolean; eligible: boolean }> {
    const db = opts.db ?? this.ctx.db;
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    const premium = user.plan === 'premium' && (!user.planExpiresAt || user.planExpiresAt.getTime() > Date.now());
    const eligible = premium
      ? true
      : opts.preloaded
        ? opts.preloaded.eligible
        : await isUserFreeTrialEligible(db, userId);
    const rawLimit = opts.preloaded
      ? premium
        ? opts.preloaded.premiumLimit
        : opts.preloaded.rawLimit
      : await this.ctx.settings.getNumber(premium ? 'premium_monthly_generations' : 'free_monthly_generations', premium ? 40 : 3);
    const limit = eligible ? rawLimit : 0;
    const quotaMode = opts.preloaded ? opts.preloaded.quotaMode : await this.ctx.settings.getValue<string>('free_quota_mode', 'lifetime');
    const useMonthly = premium || quotaMode === 'monthly';
    const start = this.monthStart();

    const statusCond = opts.includeInFlight
      ? inArray(tryonJobs.status, ['queued', 'processing', 'succeeded'])
      : eq(tryonJobs.status, 'succeeded');

    const whereCond = useMonthly
      ? and(eq(tryonJobs.userId, userId), statusCond, eq(tryonJobs.usedFreeQuota, true), gte(tryonJobs.createdAt, start))
      : and(eq(tryonJobs.userId, userId), statusCond, eq(tryonJobs.usedFreeQuota, true));

    const [row] = await db
      .select({
        v: sql<number>`coalesce(sum(case when ${tryonJobs.status} = 'succeeded' then ${tryonJobs.generations} else greatest(1, jsonb_array_length(${tryonJobs.garments})) end), 0)::int`,
      })
      .from(tryonJobs)
      .where(whereCond);
    const used = row?.v ?? 0;
    return {
      plan: premium ? 'premium' : 'free',
      limit,
      used,
      remaining: Math.max(0, limit - used),
      oneTime: !useMonthly,
      eligible,
    };
  }

  /**
   * Calcule le nombre de crédits DRESSIA requis par génération selon le fournisseur et le modèle.
   * Règle absolue : un essayage HD dont le coût fournisseur dépasse 0,075 USD (1 crédit standard FASHN)
   * n'est jamais facturé au tarif standard de 1 crédit.
   */
  creditsPerGeneration(
    provider: Pick<ResolvedProvider, 'provider' | 'localOnly' | 'config' | 'costPerGenerationCents'>,
    baseCredits = 1
  ): number {
    if (provider.localOnly) return baseCredits;
    if (provider.provider === 'fashn-max') {
      const model = String(provider.config.model ?? 'tryon-max');
      return Math.max(baseCredits, fashnCredits(model, provider.config));
    }
    if (provider.costPerGenerationCents > 7.5) {
      return Math.max(baseCredits, Math.ceil(provider.costPerGenerationCents / 7.5));
    }
    return baseCredits;
  }

  /**
   * Budget mensuel global des générations incluses dans l'offre gratuite : plafond de dépense qui
   * protège contre un emballement du nombre d'inscriptions. Les abonnés Premium ne sont pas concernés.
   * Les travaux en cours sont comptés à leur coût estimé, les autres à leur coût réel (coût certain
   * + coût incertain, c'est-à-dire celui que le fournisseur a pu facturer sans que l'on puisse le vérifier).
   */
  private async freeBudgetRemainingCents(): Promise<number> {
    const budget = await this.ctx.settings.getNumber('free_monthly_budget_cents', 5000);
    const start = this.monthStart();
    const [row] = await this.ctx.db
      .select({
        v: sql<number>`coalesce(sum(case when ${tryonJobs.status} in ('queued', 'processing') then ${tryonJobs.estimatedCostCents} else coalesce(${tryonJobs.actualCostCents}, 0) + coalesce(${tryonJobs.uncertainCostCents}, 0) end), 0)::float8`,
      })
      .from(tryonJobs)
      .innerJoin(users, eq(users.id, tryonJobs.userId))
      .where(and(eq(tryonJobs.usedFreeQuota, true), eq(users.plan, 'free'), gte(tryonJobs.createdAt, start)));
    return budget - (row?.v ?? 0);
  }

  /** Verrou de dépense : tant qu'il est actif, aucun appel n'est envoyé à un fournisseur externe. */
  async spendLocked(): Promise<boolean> {
    return (await this.ctx.settings.getValue<unknown>(SPEND_LOCK_KEY, true)) !== false;
  }

  private async assertSpendUnlocked(): Promise<void> {
    if (await this.spendLocked()) {
      throw serviceUnavailable(
        'TRYON_SPEND_LOCKED',
        'Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif). Aucun crédit n’a été débité.'
      );
    }
  }

  /** Début du mois civil en cours (UTC). */
  private monthStart(): Date {
    return new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  }

  /** Plafond de dépense mensuel de tous les essayages, toutes offres confondues (centimes USD). */
  async spendCapCents(): Promise<number> {
    return parseSpendCap(await this.ctx.settings.getValue(SPEND_CAP_KEY, DEFAULT_SPEND_CAP_CENTS));
  }

  /**
   * Dépense du mois en cours, tous utilisateurs et toutes offres confondus :
   * - `verifiedCents` : coûts certains (consommation renvoyée par le fournisseur ou tarif déterministe) ;
   * - `uncertainCents` : coûts que le fournisseur a pu facturer sans que l'on puisse le vérifier ;
   * - `inProgressCents` : coût estimé des travaux en cours.
   * Un essayage supprimé par son auteur reste compté : l'image est effacée, pas la dépense.
   */
  async monthlySpend(
    excludeJobId?: string,
    db: Executor = this.ctx.db
  ): Promise<{ verifiedCents: number; uncertainCents: number; inProgressCents: number; totalCents: number }> {
    const rows = await db
      .select({
        id: tryonJobs.id,
        status: tryonJobs.status,
        estimated: tryonJobs.estimatedCostCents,
        actual: tryonJobs.actualCostCents,
        uncertain: tryonJobs.uncertainCostCents,
      })
      .from(tryonJobs)
      .where(gte(tryonJobs.createdAt, this.monthStart()));
    let verified = 0;
    let uncertain = 0;
    let inProgress = 0;
    for (const row of rows) {
      if (excludeJobId && row.id === excludeJobId) continue;
      if (row.status === 'queued' || row.status === 'processing') inProgress += row.estimated;
      else {
        verified += row.actual ?? 0;
        uncertain += row.uncertain ?? 0;
      }
    }
    return {
      verifiedCents: roundCostCents(verified),
      uncertainCents: roundCostCents(uncertain),
      inProgressCents: roundCostCents(inProgress),
      totalCents: roundCostCents(verified + uncertain + inProgress),
    };
  }

  /** Refuse un appel qui ferait dépasser le plafond de dépense mensuel. */
  private async assertSpendCap(extraCents: number, opts: { excludeJobId?: string; incurredCents?: number; db?: Executor } = {}): Promise<void> {
    if (!(extraCents > 0)) return;
    const cap = await this.spendCapCents();
    const spent = await this.monthlySpend(opts.excludeJobId, opts.db);
    if (spent.totalCents + (opts.incurredCents ?? 0) + extraCents > cap) {
      throw serviceUnavailable('SPEND_CAP_REACHED', 'Le plafond de dépense mensuel des essayages est atteint. Aucun crédit n’a été débité.');
    }
  }

  /** Coût déjà engagé par les étapes d'un travail (certain et incertain). */
  private incurredCents(steps: TryOnStep[]): number {
    return roundCostCents(steps.reduce((sum, step) => sum + step.costCents, 0));
  }

  private async loadInputs(userId: string, input: CreateTryOnInput) {
    const [person] = await this.ctx.db.select().from(files).where(and(eq(files.id, input.personFileId), eq(files.ownerId, userId)));
    if (!person) throw notFound('PERSON_PHOTO_NOT_FOUND', 'Photo personnelle introuvable.');
    const ids = [...new Set(input.garmentIds)];
    const rows = await this.ctx.db.select().from(garments).where(and(eq(garments.userId, userId), inArray(garments.id, ids)));
    if (rows.length !== ids.length) throw badRequest('UNKNOWN_GARMENT', 'Un ou plusieurs vêtements sont introuvables.');
    const withPhoto = rows.filter((g) => g.fileId);
    if (withPhoto.length !== rows.length) throw badRequest('GARMENT_PHOTO_MISSING', 'Chaque vêtement doit avoir une photo.');

    const slots = withPhoto.map((g) => slotForCategory(g.category));
    if (new Set(slots).size !== slots.length) {
      throw badRequest('DUPLICATE_SLOT', 'Choisissez un seul vêtement par emplacement (un haut, un bas, une paire de chaussures…).');
    }
    withPhoto.sort((a, b) => SLOT_ORDER.indexOf(slotForCategory(a.category)) - SLOT_ORDER.indexOf(slotForCategory(b.category)));

    // Contrôle des dimensions avant tout appel : une photo trop petite ou trop allongée serait refusée
    // par le fournisseur (InputValidationError), sans consommation de crédits mais avec un aller-retour inutile.
    const garmentFiles = await this.ctx.db
      .select({ id: files.id, width: files.width, height: files.height })
      .from(files)
      .where(inArray(files.id, withPhoto.map((g) => g.fileId!)));
    const byId = new Map(garmentFiles.map((f) => [f.id, f]));
    assertImageBounds(person, 'La photo personnelle');
    for (const g of withPhoto) assertImageBounds(byId.get(g.fileId!) ?? {}, `La photo du vêtement « ${g.name} »`);
    return { person, garments: withPhoto };
  }

  private capabilitiesOf(p: ResolvedProvider): TryOnCapabilities | null {
    const impl = this.ctx.providers.tryOn(p.provider);
    if (!impl) return null;
    return impl.capabilitiesFor?.(p.config) ?? impl.capabilities;
  }

  /**
   * Choisit le fournisseur d'un essayage :
   * 1. fournisseur imposé (administrateur uniquement) ;
   * 2. fournisseur « multi-vêtements » de la politique pour une tenue de plusieurs pièces ;
   * 3. fournisseur par défaut, puis premier fournisseur opérationnel qui accepte toutes les pièces.
   * Les fournisseurs de repli doivent accepter les mêmes pièces et fonctionner de la même façon
   * (un appel par tenue ou un appel par vêtement).
   */
  private async selectProvider(slots: Slot[], forced?: string, quality: TryOnQuality = 'standard'): Promise<Selection | null> {
    const all = await this.ctx.providers.ready('tryon');
    const caps = (p: ResolvedProvider) => this.capabilitiesOf(p);
    const supports = (p: ResolvedProvider) => {
      const c = caps(p);
      return !!c && slots.every((s) => c.supportedSlots.includes(s));
    };
    if (forced) {
      const p = all.find((x) => x.provider === forced);
      if (!p) return null;
      if (!supports(p)) {
        throw badRequest('UNSUPPORTED_GARMENT', `Le fournisseur ${forced} ne prend pas en charge ce type de pièce.`);
      }
      return { primary: p, fallbacks: [], multiGarment: !!caps(p)!.multiGarment };
    }
    const usable = all.filter(supports);
    if (!usable.length) return null;
    // Un fournisseur local (outil de test) ne traite jamais une demande tant qu'un fournisseur externe
    // est opérationnel, quelles que soient les pièces demandées : il ne doit jamais recevoir le trafic réel
    // par erreur de configuration. Sans fournisseur externe, il reste le seul moyen de parcourir l'essayage.
    const candidates = all.some((p) => !p.localOnly) ? usable.filter((p) => !p.localOnly) : usable;
    if (!candidates.length) return null;

    if (quality === 'hd') {
      const hdProvider = candidates.find((p) => p.provider === 'fashn-max' || (!p.localOnly && p.costPerGenerationCents > 7.5));
      if (!hdProvider) {
        if (candidates.every((p) => p.localOnly)) {
          return { primary: candidates[0]!, fallbacks: [], multiGarment: !!caps(candidates[0]!)!.multiGarment };
        }
        throw serviceUnavailable(
          'HD_UNAVAILABLE',
          'Le mode Haute Qualité (HD) n’est pas activé pour le moment. Utilisez le mode Standard.'
        );
      }
      return { primary: hdProvider, fallbacks: [], multiGarment: !!caps(hdProvider)!.multiGarment };
    }

    const policy = parseRouting(await this.ctx.settings.getValue(ROUTING_SETTING_KEY, DEFAULT_ROUTING));
    // En mode Standard, si le fournisseur par défaut est un mode HD (> 1 crédit, ex. fashn-max en 2K),
    // on préfère un fournisseur standard compatible (≤ 7,5 ¢) pour préserver les essais gratuits et le tarif 1 crédit.
    const standardCandidate = candidates.find((p) => !p.localOnly && p.costPerGenerationCents <= 7.5);
    let primary = candidates[0]!.costPerGenerationCents > 7.5 && standardCandidate ? standardCandidate : candidates[0]!;
    if (slots.length > 1 && policy.multiGarment) {
      const mg = candidates.find((p) => p.provider === policy.multiGarment);
      if (mg && caps(mg)!.multiGarment) primary = mg;
    }
    const multiGarment = !!caps(primary)!.multiGarment;
    // Un fournisseur local ne peut jamais servir de repli à un fournisseur externe (ni l'inverse) :
    // un résultat simulé ne doit jamais remplacer silencieusement un vrai résultat.
    const fallbacks = primary.localOnly
      ? []
      : policy.fallbacks
          .map((id) => candidates.find((p) => p.provider === id))
          .filter((p): p is ResolvedProvider => !!p && p.provider !== primary.provider && !!caps(p)!.multiGarment === multiGarment);
    return { primary, fallbacks, multiGarment };
  }

  /** Coût estimé d'un travail : un appel par tenue (multi-vêtements) ou un appel par vêtement. */
  private estimateJobCents(selection: Selection, garmentCount: number): number {
    const imagesPerCall = selection.multiGarment ? 1 + garmentCount : 2;
    return roundCostCents(garmentCount === 0 ? 0 : (selection.multiGarment ? 1 : garmentCount) * selection.primary.estimateCost(imagesPerCall).usd * 100);
  }

  /** Coût estimé d'un appel à ce fournisseur pour `garmentCount` vêtements (une tenue = un appel, sinon un appel par vêtement). */
  private callEstimateCents(resolved: ResolvedProvider, garmentCount: number): number {
    const imagesPerCall = this.capabilitiesOf(resolved)?.multiGarment ? 1 + garmentCount : 2;
    return roundCostCents(resolved.estimateCost(imagesPerCall).usd * 100);
  }

  async createJob(userId: string, input: CreateTryOnInput, opts: { isAdmin?: boolean } = {}): Promise<typeof tryonJobs.$inferSelect> {
    if (!(await this.ctx.settings.isEnabled('tryon'))) {
      throw serviceUnavailable('TRYON_DISABLED', 'L’essayage virtuel est désactivé pour le moment.');
    }
    if (!input.garmentIds.length) throw badRequest('NO_GARMENT', 'Choisissez au moins un vêtement.');
    if (input.garmentIds.length > MAX_GARMENTS) throw badRequest('TOO_MANY_GARMENTS', `Quatre vêtements maximum par essayage.`);

    const { person, garments: list } = await this.loadInputs(userId, input);
    const forced = opts.isAdmin ? input.provider : undefined;
    const quality: TryOnQuality = input.quality === 'hd' ? 'hd' : 'standard';
    const selection = await this.selectProvider(
      list.map((g) => slotForCategory(g.category)),
      forced,
      quality
    );
    if (!selection) {
      throw serviceUnavailable(
        'TRYON_UNAVAILABLE',
        forced
          ? `Le fournisseur « ${forced} » n’est pas opérationnel. Aucun crédit n’a été débité.`
          : 'L’essayage IA n’est pas configuré : aucun fournisseur de génération n’est activé pour ces pièces. Aucun crédit n’a été débité.'
      );
    }
    // Un fournisseur purement local ne peut rien dépenser : le verrou de dépense ne le concerne pas.
    const local = selection.primary.localOnly && selection.fallbacks.every((f) => f.localOnly);
    // Dernier garde-fou avant toute réservation de crédits : le verrou de dépense.
    if (!local) await this.assertSpendUnlocked();

    const generations = selection.multiGarment ? 1 : list.length;
    const estimatedCostCents = this.estimateJobCents(selection, list.length);
    const [baseCreditsPerGen, rawFreeLimit, premiumLimit, quotaMode, eligible, freeBudgetRem] = await Promise.all([
      this.ctx.settings.getNumber('credits_per_generation', 1),
      this.ctx.settings.getNumber('free_monthly_generations', 3),
      this.ctx.settings.getNumber('premium_monthly_generations', 40),
      this.ctx.settings.getValue<string>('free_quota_mode', 'lifetime'),
      isUserFreeTrialEligible(this.ctx.db, userId),
      this.freeBudgetRemainingCents(),
    ]);
    const creditsPerGen = this.creditsPerGeneration(selection.primary, baseCreditsPerGen);
    const isHdCost = creditsPerGen > baseCreditsPerGen || quality === 'hd';

    const refs: TryOnGarmentRef[] = list.map((g) => ({
      garmentId: g.id,
      fileId: g.fileId,
      category: g.category,
      name: g.name,
    }));

    let reservationId: string | null = null;
    try {
      return await this.ctx.db.transaction(async (tx) => {
        // Verrouiller la ligne utilisateur + le plafond global pour empêcher toute course concurrente sur les 3 essais gratuits.
        await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
        await tx.execute(SPEND_CAP_LOCK);
        await this.assertSpendCap(estimatedCostCents, { db: tx });

        const quota = await this.quota(userId, {
          includeInFlight: true,
          db: tx,
          preloaded: { rawLimit: rawFreeLimit, premiumLimit, quotaMode, eligible },
        });
        let usedFreeQuota = false;
        let credits = 0;

        if (local) {
          // Essai simulé : il ne consomme ni quota inclus ni crédits.
        } else if (!isHdCost && quota.remaining >= generations) {
          if (quota.plan === 'free' && freeBudgetRem < estimatedCostCents) {
            throw serviceUnavailable(
              'FREE_BUDGET_EXHAUSTED',
              'Le budget mensuel des essayages gratuits est atteint pour ce mois-ci. Aucun crédit n’a été débité.'
            );
          }
          usedFreeQuota = true;
        } else {
          credits = generations * creditsPerGen;
          reservationId = (await this.ctx.ledger.reserve(userId, credits, undefined, tx)).reservationId;
        }

        const [job] = await tx
          .insert(tryonJobs)
          .values({
            userId,
            personFileId: person.id,
            status: 'queued',
            provider: selection.primary.provider,
            model: String(selection.primary.config.model ?? ''),
            garments: refs,
            generations: 0,
            estimatedCostCents,
            creditsCharged: credits,
            usedFreeQuota,
            reservationId,
          })
          .returning();
        if (reservationId) {
          await tx.update(creditReservations).set({ jobId: job!.id }).where(eq(creditReservations.id, reservationId));
        }
        return job!;
      });
    } catch (err) {
      if (reservationId) await this.ctx.ledger.release(reservationId);
      throw err;
    }
  }

  private async callProvider(
    job: typeof tryonJobs.$inferSelect,
    resolved: ResolvedProvider,
    person: { image: Buffer; mimeType: string },
    inputs: StepInput[],
    index: number,
    attempt: number,
    steps: TryOnStep[]
  ): Promise<TryOnResult> {
    const impl = this.ctx.providers.tryOn(resolved.provider)!;
    // Derniers garde-fous, immédiatement avant l'appel réseau : le verrou de dépense et le plafond ont pu
    // changer depuis la création du travail (verrou refermé, plafond abaissé, autre travail en cours).
    // Un fournisseur purement local ne peut rien dépenser : il n'est pas concerné.
    if (!resolved.localOnly) {
      if (await this.spendLocked()) {
        throw serviceUnavailable('TRYON_SPEND_LOCKED', 'Les appels aux fournisseurs d’essayage sont verrouillés. Aucun crédit n’a été débité.');
      }
      await this.assertSpendCap(this.callEstimateCents(resolved, inputs.length), { excludeJobId: job.id, incurredCents: this.incurredCents(steps) });
    }
    const started = Date.now();
    try {
      const result = await impl.generate(
        { personImage: person.image, personMimeType: person.mimeType, garments: inputs },
        {
          secret: resolved.secret,
          config: resolved.config,
          fetchImpl: this.ctx.fetchImpl,
          timeoutMs: Number(resolved.config.timeoutMs ?? 150_000),
          pollIntervalMs: Number(resolved.config.pollIntervalMs ?? 1_500),
          statusMinIntervalMs: Number(resolved.config.statusMinIntervalMs ?? 250),
          allowLocal: this.ctx.config.allowFakeTryOn,
        }
      );
      const durationMs = Date.now() - started;
      const { cost, certain } = resolved.actualCost(result.usage);
      const costCents = roundCostCents(cost.usd * 100);
      steps.push({
        index,
        attempt,
        provider: resolved.provider,
        model: result.model,
        status: 'succeeded',
        durationMs,
        costCents,
        costCertain: certain,
        credits: cost.credits,
        costBasis: cost.basis,
        providerJobId: result.providerJobId,
      });
      await this.ctx.logAiUsage({
        userId: job.userId,
        kind: 'tryon',
        provider: resolved.provider,
        model: result.model,
        jobId: job.id,
        status: 'succeeded',
        durationMs,
        costCents,
        costCertain: certain,
        costBasis: cost.basis,
        currency: resolved.currency,
        tokensIn: result.usage?.tokensIn,
        tokensOut: result.usage?.tokensOut,
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - started;
      const code = err instanceof ProviderError ? err.code : 'INTERNAL_ERROR';
      // Coût engagé malgré l'échec : nul sauf si le fournisseur a pu facturer (délai dépassé, coupure, 200 sans image).
      const failure = err instanceof ProviderError && err.cost ? err.cost : { usd: 0, certain: true };
      const costCents = roundCostCents(failure.usd * 100);
      steps.push({
        index,
        attempt,
        provider: resolved.provider,
        model: String(resolved.config.model ?? ''),
        status: 'failed',
        durationMs,
        costCents,
        costCertain: failure.certain,
        error: redactText(err instanceof Error ? err.message : String(err), [resolved.secret]),
      });
      await this.ctx.logAiUsage({
        userId: job.userId,
        kind: 'tryon',
        provider: resolved.provider,
        model: String(resolved.config.model ?? ''),
        jobId: job.id,
        status: 'failed',
        durationMs,
        costCents,
        costCertain: failure.certain,
        costBasis: err instanceof ProviderError && err.cost ? 'coût possible, non vérifiable' : 'aucun coût',
        currency: resolved.currency,
        errorCode: code,
      });
      throw err;
    }
  }

  /** Appelle le fournisseur choisi, puis un fournisseur de repli si la panne le justifie (première étape uniquement). */
  private async callWithFallback(
    job: typeof tryonJobs.$inferSelect,
    chain: ResolvedProvider[],
    person: { image: Buffer; mimeType: string },
    inputs: StepInput[],
    index: number,
    steps: TryOnStep[]
  ): Promise<TryOnResult> {
    for (let attempt = 0; attempt < chain.length; attempt++) {
      try {
        return await this.callProvider(job, chain[attempt]!, person, inputs, index, attempt, steps);
      } catch (err) {
        if (attempt === chain.length - 1 || !allowsFallback(err)) throw err;
      }
    }
    throw new AppError(500, 'INTERNAL_ERROR', 'Aucun fournisseur à appeler.');
  }

  private totals(steps: TryOnStep[]): { actual: number; uncertain: number; succeeded: number } {
    let actual = 0;
    let uncertain = 0;
    let succeeded = 0;
    for (const s of steps) {
      if (s.status === 'succeeded') succeeded += 1;
      if (s.costCertain === false) uncertain += s.costCents;
      else actual += s.costCents;
    }
    return { actual: roundCostCents(actual), uncertain: roundCostCents(uncertain), succeeded };
  }

  /** Exécute la génération. Les crédits ne sont débités qu'après une réussite complète. */
  async runJob(jobId: string): Promise<void> {
    const { ctx } = this;
    const [job] = await ctx.db.select().from(tryonJobs).where(eq(tryonJobs.id, jobId));
    if (!job || job.status === 'succeeded' || job.status === 'failed') return;
    // Le fournisseur est celui choisi à la création : s'il n'est plus opérationnel, le travail échoue
    // plutôt que de basculer silencieusement vers un autre fournisseur (et un autre coût).
    const usable = await ctx.providers.ready('tryon');
    const resolved = job.provider ? (usable.find((p) => p.provider === job.provider) ?? null) : (usable[0] ?? null);
    if (!resolved || !ctx.providers.tryOn(resolved.provider)) {
      await this.fail(job, 'TRYON_UNAVAILABLE', 'Le fournisseur d’essayage n’est plus disponible. Aucun crédit n’a été débité.');
      return;
    }
    // Un fournisseur purement local ne peut rien dépenser : le verrou de dépense ne le concerne pas.
    if (!resolved.localOnly && (await this.spendLocked())) {
      await this.fail(job, 'TRYON_SPEND_LOCKED', 'Les appels aux fournisseurs d’essayage sont verrouillés. Aucun crédit n’a été débité.');
      return;
    }
    await ctx.db.update(tryonJobs).set({ status: 'processing', startedAt: new Date() }).where(eq(tryonJobs.id, job.id));

    const steps: TryOnStep[] = [];
    try {
      if (!job.personFileId) throw new AppError(404, 'PERSON_PHOTO_NOT_FOUND', 'La photo personnelle utilisée pour cet essayage a été supprimée.');
      const [personFile] = await ctx.db.select().from(files).where(eq(files.id, job.personFileId));
      if (!personFile) throw new AppError(404, 'PERSON_PHOTO_NOT_FOUND', 'Photo personnelle introuvable.');
      let current = { image: await ctx.storage.get(personFile.storageKey), mimeType: personFile.mimeType };

      const inputs: StepInput[] = [];
      for (const ref of job.garments) {
        if (!ref.fileId) throw new AppError(400, 'GARMENT_PHOTO_MISSING', `Le vêtement « ${ref.name} » n’a plus de photo.`);
        const [gf] = await ctx.db.select().from(files).where(eq(files.id, ref.fileId));
        if (!gf) throw new AppError(404, 'GARMENT_PHOTO_NOT_FOUND', `La photo du vêtement « ${ref.name} » est introuvable.`);
        inputs.push({ image: await ctx.storage.get(gf.storageKey), mimeType: gf.mimeType, slot: slotForCategory(ref.category), name: ref.name });
      }

      // Repli : recalculé à l'exécution, car la politique a pu changer depuis la création du travail.
      const selection = await this.selectProvider(inputs.map((i) => i.slot));
      const multiGarment = !!this.capabilitiesOf(resolved)!.multiGarment;
      const chain = [resolved];
      if (selection && selection.primary.provider === resolved.provider) chain.push(...selection.fallbacks);

      let final: TryOnResult | null = null;
      // Le verrou de dépense et le plafond sont revérifiés dans `callProvider`, juste avant chaque appel
      // (y compris un appel de repli, dont le coût peut différer de celui du fournisseur principal).
      if (multiGarment) {
        final = await this.callWithFallback(job, chain, current, inputs, 0, steps);
      } else {
        for (let i = 0; i < inputs.length; i++) {
          // Après une première réussite, changer de fournisseur en cours de chaîne fausserait le coût et l'image.
          const result = await this.callWithFallback(job, i === 0 ? chain : [resolved], current, [inputs[i]!], i, steps);
          current = { image: result.image, mimeType: result.mimeType };
          final = result;
        }
      }
      if (!final) throw new AppError(400, 'NO_GARMENT', 'Aucun vêtement à essayer.');

      const processed = await processUpload(final.image, { maxDimension: 2048, quality: 90 });
      const storageKey = `users/${job.userId}/tryon/${job.id}.jpg`;
      await ctx.storage.put(storageKey, processed.buffer, processed.mimeType);
      const [resultFile] = await ctx.db
        .insert(files)
        .values({
          ownerId: job.userId,
          kind: 'tryon',
          storageKey,
          mimeType: processed.mimeType,
          width: processed.width,
          height: processed.height,
          sizeBytes: processed.buffer.length,
          sha256: sha256Hex(processed.buffer),
        })
        .returning();

      const { actual, uncertain, succeeded } = this.totals(steps);
      await ctx.db
        .update(tryonJobs)
        .set({
          status: 'succeeded',
          resultFileId: resultFile!.id,
          generations: succeeded,
          actualCostCents: actual,
          uncertainCostCents: uncertain,
          steps,
          finishedAt: new Date(),
          errorCode: null,
          errorMessage: null,
        })
        .where(eq(tryonJobs.id, job.id));
      if (job.reservationId) {
        await ctx.ledger.capture(job.reservationId, `tryon:${job.id}`, 'Essayage virtuel');
      }
    } catch (err) {
      const { code, message } = userMessage(err, resolved.secret);
      await ctx.logError({
        level: 'error',
        code,
        message: redactText(err instanceof Error ? err.message : String(err), [resolved.secret]),
        route: 'tryon.run',
        userId: job.userId,
        context: { jobId: job.id, provider: resolved.provider },
      });
      await this.fail(job, code, message, steps);
    }
  }

  private async fail(job: typeof tryonJobs.$inferSelect, code: string, message: string, steps: TryOnStep[] = []): Promise<void> {
    if (job.reservationId) await this.ctx.ledger.release(job.reservationId);
    const { actual, uncertain, succeeded } = this.totals(steps);
    await this.ctx.db
      .update(tryonJobs)
      .set({
        status: 'failed',
        errorCode: code,
        errorMessage: message,
        generations: succeeded,
        // Les étapes déjà réussies restent facturées par le fournisseur, même si le travail échoue.
        actualCostCents: actual,
        uncertainCostCents: uncertain,
        steps,
        finishedAt: new Date(),
      })
      .where(eq(tryonJobs.id, job.id));
  }

  /**
   * Au redémarrage : les générations interrompues sont marquées en échec et les crédits réservés sont libérés.
   * Leur coût est incertain : le fournisseur a pu terminer et facturer la génération.
   */
  async recoverStaleJobs(): Promise<number> {
    const stale = await this.ctx.db.select().from(tryonJobs).where(inArray(tryonJobs.status, ['queued', 'processing']));
    for (const job of stale) {
      await this.fail(job, 'INTERRUPTED', 'La génération a été interrompue par un redémarrage du serveur. Aucun crédit n’a été débité.');
      await this.ctx.db
        .update(tryonJobs)
        .set({ uncertainCostCents: job.estimatedCostCents })
        .where(eq(tryonJobs.id, job.id));
    }
    return stale.length;
  }

  /**
   * Supprime un essayage terminé : l'image générée est effacée du serveur (stockage et base). La ligne du
   * travail est conservée, horodatée, afin que la dépense et le quota consommés ne disparaissent pas.
   */
  async deleteJob(userId: string, jobId: string): Promise<void> {
    const job = await this.getJob(userId, jobId);
    if (job.status === 'queued' || job.status === 'processing') {
      throw conflict('JOB_IN_PROGRESS', 'Un essayage en cours ne peut pas être supprimé. Attendez la fin de la génération.');
    }
    if (job.resultFileId) {
      const [file] = await this.ctx.db.select().from(files).where(eq(files.id, job.resultFileId));
      if (file) {
        // Le fichier est d'abord effacé du stockage : en cas d'interruption, l'image ne doit jamais rester
        // sur le serveur après une suppression demandée. Les deux écritures en base sont ensuite atomiques.
        await this.ctx.storage.delete(file.storageKey).catch(() => undefined);
        await this.ctx.db.transaction(async (tx) => {
          await tx.delete(files).where(eq(files.id, file.id));
          await tx.update(tryonJobs).set({ deletedAt: new Date(), resultFileId: null }).where(eq(tryonJobs.id, job.id));
        });
        return;
      }
    }
    await this.ctx.db.update(tryonJobs).set({ deletedAt: new Date(), resultFileId: null }).where(eq(tryonJobs.id, job.id));
  }

  jobDto(job: typeof tryonJobs.$inferSelect, userId: string) {
    const { ctx } = this;
    return {
      id: job.id,
      status: job.status,
      provider: job.provider,
      model: job.model,
      garments: job.garments,
      personUrl: job.personFileId ? signedFileUrl(ctx.config.jwtSecret, job.personFileId, userId) : null,
      resultUrl: job.resultFileId ? signedFileUrl(ctx.config.jwtSecret, job.resultFileId, userId) : null,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      generations: job.generations,
      creditsCharged: job.status === 'succeeded' ? job.creditsCharged : 0,
      usedFreeQuota: job.status === 'succeeded' && job.usedFreeQuota,
      /** Résultat simulé par le faux fournisseur local (outil de test). */
      simulated: job.provider ? tryOnEntry(job.provider)?.localOnly === true : false,
      steps: job.steps,
      createdAt: job.createdAt,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt,
    };
  }

  async listJobs(userId: string, limit = 30) {
    const rows = await this.ctx.db
      .select()
      .from(tryonJobs)
      .where(and(eq(tryonJobs.userId, userId), isNull(tryonJobs.deletedAt)))
      .orderBy(desc(tryonJobs.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return rows.map((j) => this.jobDto(j, userId));
  }

  async getJob(userId: string, jobId: string) {
    const [job] = await this.ctx.db
      .select()
      .from(tryonJobs)
      .where(and(eq(tryonJobs.id, jobId), eq(tryonJobs.userId, userId), isNull(tryonJobs.deletedAt)));
    if (!job) throw notFound('JOB_NOT_FOUND', 'Essayage introuvable.');
    return job;
  }
}
