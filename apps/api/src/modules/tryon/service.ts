import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { signedFileUrl, type AppContext } from '../../context';
import { files, garments, tryonJobs, users, type TryOnGarmentRef, type TryOnStep } from '../../db/schema';
import { AppError, badRequest, notFound, ProviderError, serviceUnavailable } from '../../lib/errors';
import { processUpload } from '../files/image';
import type { ResolvedProvider } from '../providers/registry';
import { slotForCategory, type Slot } from '../wardrobe/catalog';
import type { TryOnProvider, TryOnResult } from './providers/types';

const SLOT_ORDER: Slot[] = ['dress', 'bottom', 'top', 'outerwear', 'shoes', 'accessory'];
const MAX_GARMENTS = 4;

export interface CreateTryOnInput {
  personFileId: string;
  garmentIds: string[];
  provider?: string;
}

function userMessage(err: unknown): { code: string; message: string } {
  if (err instanceof ProviderError) {
    switch (err.code) {
      case 'PoseError':
        return {
          code: err.code,
          message: 'Aucune personne n’a été détectée sur la photo. Utilisez une photo en pied, de face et bien éclairée. Aucun crédit n’a été débité.',
        };
      case 'PROVIDER_AUTH':
      case 'PROVIDER_BILLING':
      case 'PROVIDER_CONFIG':
        return { code: err.code, message: 'Le service d’essayage est momentanément indisponible (configuration du fournisseur). Aucun crédit n’a été débité.' };
      case 'PROVIDER_RATE_LIMIT':
        return { code: err.code, message: 'Le service d’essayage est très sollicité. Réessayez dans quelques instants. Aucun crédit n’a été débité.' };
      case 'TIMEOUT':
        return { code: err.code, message: 'La génération a pris trop de temps. Aucun crédit n’a été débité.' };
      default:
        return { code: err.code, message: `${err.message} Aucun crédit n’a été débité.` };
    }
  }
  if (err instanceof AppError) return { code: err.code, message: err.message };
  return { code: 'INTERNAL_ERROR', message: 'Une erreur inattendue est survenue. Aucun crédit n’a été débité.' };
}

export class TryOnService {
  constructor(private readonly ctx: AppContext) {}

  /** Quota mensuel de générations incluses dans l'offre (gratuit ou Premium). */
  async quota(userId: string): Promise<{ plan: 'free' | 'premium'; limit: number; used: number; remaining: number }> {
    const [user] = await this.ctx.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    const premium = user.plan === 'premium' && (!user.planExpiresAt || user.planExpiresAt.getTime() > Date.now());
    const limit = await this.ctx.settings.getNumber(premium ? 'premium_monthly_generations' : 'free_monthly_generations', premium ? 40 : 3);
    const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [row] = await this.ctx.db
      .select({ v: sql<number>`coalesce(sum(${tryonJobs.generations}), 0)::int` })
      .from(tryonJobs)
      .where(and(eq(tryonJobs.userId, userId), eq(tryonJobs.status, 'succeeded'), eq(tryonJobs.usedFreeQuota, true), gte(tryonJobs.createdAt, start)));
    const used = row?.v ?? 0;
    return { plan: premium ? 'premium' : 'free', limit, used, remaining: Math.max(0, limit - used) };
  }

  /**
   * Budget mensuel global des générations incluses dans l'offre gratuite : plafond de dépense qui
   * protège contre un emballement du nombre d'inscriptions. Les abonnés Premium ne sont pas concernés.
   * Les travaux en cours sont comptés à leur coût estimé, les autres à leur coût réel.
   */
  private async freeBudgetRemainingCents(): Promise<number> {
    const budget = await this.ctx.settings.getNumber('free_monthly_budget_cents', 5000);
    const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
    const [row] = await this.ctx.db
      .select({
        v: sql<number>`coalesce(sum(case when ${tryonJobs.status} in ('queued', 'processing') then ${tryonJobs.estimatedCostCents} else coalesce(${tryonJobs.actualCostCents}, 0) end), 0)::int`,
      })
      .from(tryonJobs)
      .innerJoin(users, eq(users.id, tryonJobs.userId))
      .where(and(eq(tryonJobs.usedFreeQuota, true), eq(users.plan, 'free'), gte(tryonJobs.createdAt, start)));
    return budget - (row?.v ?? 0);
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
    return { person, garments: withPhoto };
  }

  async createJob(userId: string, input: CreateTryOnInput): Promise<typeof tryonJobs.$inferSelect> {
    if (!(await this.ctx.settings.isEnabled('tryon'))) {
      throw serviceUnavailable('TRYON_DISABLED', 'L’essayage virtuel est désactivé pour le moment.');
    }
    if (!input.garmentIds.length) throw badRequest('NO_GARMENT', 'Choisissez au moins un vêtement.');
    if (input.garmentIds.length > MAX_GARMENTS) throw badRequest('TOO_MANY_GARMENTS', `Quatre vêtements maximum par essayage.`);

    const resolved = await this.ctx.providers.resolve('tryon', input.provider);
    if (!resolved) {
      throw serviceUnavailable(
        'TRYON_UNAVAILABLE',
        'L’essayage IA n’est pas configuré : aucun fournisseur de génération n’est activé. Aucun crédit n’a été débité.'
      );
    }
    const impl = this.ctx.providers.tryOn(resolved.provider);
    if (!impl) throw serviceUnavailable('TRYON_UNAVAILABLE', 'Fournisseur d’essayage inconnu.');

    const { person, garments: list } = await this.loadInputs(userId, input);
    for (const g of list) {
      const slot = slotForCategory(g.category);
      if (!impl.capabilities.supportedSlots.includes(slot)) {
        throw badRequest(
          'UNSUPPORTED_GARMENT',
          `Le fournisseur ${resolved.provider} ne prend pas en charge ce type de pièce (${slot === 'shoes' ? 'chaussures' : slot === 'accessory' ? 'accessoires' : 'vêtements d’extérieur'}).`
        );
      }
    }

    const generations = impl.capabilities.multiGarment ? 1 : list.length;
    const estimatedCostCents = generations * resolved.costPerGenerationCents;
    const quota = await this.quota(userId);
    let usedFreeQuota = false;
    let credits = 0;
    let reservationId: string | null = null;
    if (quota.remaining >= generations) {
      if (quota.plan === 'free' && (await this.freeBudgetRemainingCents()) < estimatedCostCents) {
        throw serviceUnavailable(
          'FREE_BUDGET_EXHAUSTED',
          'Le budget mensuel des essayages gratuits est atteint pour ce mois-ci. Aucun crédit n’a été débité.'
        );
      }
      usedFreeQuota = true;
    } else {
      credits = generations * (await this.ctx.settings.getNumber('credits_per_generation', 1));
      reservationId = (await this.ctx.ledger.reserve(userId, credits)).reservationId;
    }

    const refs: TryOnGarmentRef[] = list.map((g) => ({
      garmentId: g.id,
      fileId: g.fileId,
      category: g.category,
      name: g.name,
    }));
    try {
      const [job] = await this.ctx.db
        .insert(tryonJobs)
        .values({
          userId,
          personFileId: person.id,
          status: 'queued',
          provider: resolved.provider,
          model: String(resolved.config.model ?? ''),
          garments: refs,
          generations: 0,
          estimatedCostCents,
          creditsCharged: credits,
          usedFreeQuota,
          reservationId,
        })
        .returning();
      if (reservationId) {
        await this.ctx.db
          .update((await import('../../db/schema')).creditReservations)
          .set({ jobId: job!.id })
          .where(eq((await import('../../db/schema')).creditReservations.id, reservationId));
      }
      return job!;
    } catch (err) {
      if (reservationId) await this.ctx.ledger.release(reservationId);
      throw err;
    }
  }

  private async callProvider(
    job: typeof tryonJobs.$inferSelect,
    impl: TryOnProvider,
    resolved: ResolvedProvider,
    person: { image: Buffer; mimeType: string },
    inputs: Array<{ image: Buffer; mimeType: string; slot: Slot; name: string }>,
    index: number,
    steps: TryOnStep[]
  ): Promise<TryOnResult> {
    const started = Date.now();
    try {
      const result = await impl.generate({ personImage: person.image, personMimeType: person.mimeType, garments: inputs }, {
        secret: resolved.secret,
        config: resolved.config,
        fetchImpl: this.ctx.fetchImpl,
        timeoutMs: Number(resolved.config.timeoutMs ?? 150_000),
        pollIntervalMs: Number(resolved.config.pollIntervalMs ?? 2_500),
      });
      const durationMs = Date.now() - started;
      steps.push({
        index,
        provider: resolved.provider,
        model: result.model,
        status: 'succeeded',
        durationMs,
        costCents: resolved.costPerGenerationCents,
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
        costCents: resolved.costPerGenerationCents,
        currency: resolved.currency,
      });
      return result;
    } catch (err) {
      const durationMs = Date.now() - started;
      const code = err instanceof ProviderError ? err.code : 'INTERNAL_ERROR';
      steps.push({
        index,
        provider: resolved.provider,
        model: String(resolved.config.model ?? ''),
        status: 'failed',
        durationMs,
        costCents: 0,
        error: err instanceof Error ? err.message : String(err),
      });
      await this.ctx.logAiUsage({
        userId: job.userId,
        kind: 'tryon',
        provider: resolved.provider,
        model: String(resolved.config.model ?? ''),
        jobId: job.id,
        status: 'failed',
        durationMs,
        currency: resolved.currency,
        errorCode: code,
      });
      throw err;
    }
  }

  /** Exécute la génération. Les crédits ne sont débités qu'après une réussite complète. */
  async runJob(jobId: string): Promise<void> {
    const { ctx } = this;
    const [job] = await ctx.db.select().from(tryonJobs).where(eq(tryonJobs.id, jobId));
    if (!job || job.status === 'succeeded' || job.status === 'failed') return;
    const resolved = await ctx.providers.resolve('tryon', job.provider ?? undefined);
    const impl = resolved ? ctx.providers.tryOn(resolved.provider) : null;
    if (!resolved || !impl) {
      await this.fail(job, 'TRYON_UNAVAILABLE', 'Le fournisseur d’essayage n’est plus disponible. Aucun crédit n’a été débité.');
      return;
    }
    await ctx.db.update(tryonJobs).set({ status: 'processing', startedAt: new Date() }).where(eq(tryonJobs.id, job.id));

    const steps: TryOnStep[] = [];
    try {
      const [personFile] = await ctx.db.select().from(files).where(eq(files.id, job.personFileId));
      if (!personFile) throw new AppError(404, 'PERSON_PHOTO_NOT_FOUND', 'Photo personnelle introuvable.');
      let current = { image: await ctx.storage.get(personFile.storageKey), mimeType: personFile.mimeType };

      const inputs: Array<{ image: Buffer; mimeType: string; slot: Slot; name: string }> = [];
      for (const ref of job.garments) {
        if (!ref.fileId) throw new AppError(400, 'GARMENT_PHOTO_MISSING', `Le vêtement « ${ref.name} » n’a plus de photo.`);
        const [gf] = await ctx.db.select().from(files).where(eq(files.id, ref.fileId));
        if (!gf) throw new AppError(404, 'GARMENT_PHOTO_NOT_FOUND', `La photo du vêtement « ${ref.name} » est introuvable.`);
        inputs.push({ image: await ctx.storage.get(gf.storageKey), mimeType: gf.mimeType, slot: slotForCategory(ref.category), name: ref.name });
      }

      let final: TryOnResult | null = null;
      if (impl.capabilities.multiGarment) {
        final = await this.callProvider(job, impl, resolved, current, inputs, 0, steps);
      } else {
        for (let i = 0; i < inputs.length; i++) {
          const result = await this.callProvider(job, impl, resolved, current, [inputs[i]!], i, steps);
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
          sha256: (await import('../../lib/crypto')).sha256Hex(processed.buffer),
        })
        .returning();

      const succeededSteps = steps.filter((s) => s.status === 'succeeded');
      const actualCostCents = succeededSteps.reduce((acc, s) => acc + s.costCents, 0);
      await ctx.db
        .update(tryonJobs)
        .set({
          status: 'succeeded',
          resultFileId: resultFile!.id,
          generations: succeededSteps.length,
          actualCostCents,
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
      const { code, message } = userMessage(err);
      await ctx.logError({
        level: 'error',
        code,
        message: err instanceof Error ? err.message : String(err),
        route: 'tryon.run',
        userId: job.userId,
        context: { jobId: job.id, provider: resolved.provider },
      });
      await this.fail(job, code, message, steps);
    }
  }

  private async fail(job: typeof tryonJobs.$inferSelect, code: string, message: string, steps: TryOnStep[] = []): Promise<void> {
    if (job.reservationId) await this.ctx.ledger.release(job.reservationId);
    const succeeded = steps.filter((s) => s.status === 'succeeded');
    await this.ctx.db
      .update(tryonJobs)
      .set({
        status: 'failed',
        errorCode: code,
        errorMessage: message,
        generations: succeeded.length,
        actualCostCents: succeeded.reduce((acc, s) => acc + s.costCents, 0),
        steps,
        finishedAt: new Date(),
      })
      .where(eq(tryonJobs.id, job.id));
  }

  /** Au redémarrage : les générations interrompues sont marquées en échec et les crédits réservés sont libérés. */
  async recoverStaleJobs(): Promise<number> {
    const stale = await this.ctx.db.select().from(tryonJobs).where(inArray(tryonJobs.status, ['queued', 'processing']));
    for (const job of stale) {
      await this.fail(job, 'INTERRUPTED', 'La génération a été interrompue par un redémarrage du serveur. Aucun crédit n’a été débité.');
    }
    return stale.length;
  }

  jobDto(job: typeof tryonJobs.$inferSelect, userId: string) {
    const { ctx } = this;
    return {
      id: job.id,
      status: job.status,
      provider: job.provider,
      model: job.model,
      garments: job.garments,
      personUrl: signedFileUrl(ctx.config.jwtSecret, job.personFileId, userId),
      resultUrl: job.resultFileId ? signedFileUrl(ctx.config.jwtSecret, job.resultFileId, userId) : null,
      errorCode: job.errorCode,
      errorMessage: job.errorMessage,
      generations: job.generations,
      creditsCharged: job.status === 'succeeded' ? job.creditsCharged : 0,
      usedFreeQuota: job.status === 'succeeded' && job.usedFreeQuota,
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
      .where(eq(tryonJobs.userId, userId))
      .orderBy(desc(tryonJobs.createdAt))
      .limit(Math.min(Math.max(limit, 1), 100));
    return rows.map((j) => this.jobDto(j, userId));
  }

  async getJob(userId: string, jobId: string) {
    const [job] = await this.ctx.db.select().from(tryonJobs).where(and(eq(tryonJobs.id, jobId), eq(tryonJobs.userId, userId)));
    if (!job) throw notFound('JOB_NOT_FOUND', 'Essayage introuvable.');
    return job;
  }
}
