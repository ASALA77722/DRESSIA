import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { files, personPhotos } from '../../db/schema';
import { badRequest, notFound } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { fileDto } from '../files/routes';
import { DEFAULT_ROUTING, parseRouting, ROUTING_SETTING_KEY } from './routing';
import { TryOnService } from './service';

const photoSchema = z.object({
  fileId: z.uuid(),
  label: z.string().trim().max(60).optional(),
  isDefault: z.boolean().optional(),
});

const tryOnSchema = z.object({
  personFileId: z.uuid(),
  garmentIds: z.array(z.uuid()).min(1).max(4),
  quality: z.enum(['standard', 'hd']).optional(),
  /** Ignoré pour les comptes ordinaires : seul un administrateur peut imposer un fournisseur (essais). */
  provider: z.string().trim().max(40).optional(),
  /** Confirmation explicite de l'envoi de la photo et des vêtements au fournisseur d'essayage. */
  confirm: z.boolean().optional(),
});

/**
 * Aucun envoi de photo à un fournisseur sans action explicite de l'utilisateur : la requête doit porter
 * `confirm: true`. Un client qui n'afficherait pas de confirmation est refusé.
 */
function assertConfirmed(confirm: boolean | undefined): void {
  if (confirm !== true) {
    throw badRequest('CONFIRMATION_REQUIRED', 'Confirmez explicitement l’envoi de votre photo et des vêtements au fournisseur d’essayage.');
  }
}

export function registerTryOnRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;
  const service = new TryOnService(ctx);

  app.get('/tryon/status', { preHandler: requireAuth }, async () => {
    const providers = await ctx.providers.list('tryon');
    const ready = providers.filter((p) => p.ready);
    // Même règle que le service : un fournisseur local (outil de test) ne sert que si aucun fournisseur
    // externe n'est opérationnel.
    const external = ready.filter((p) => !p.localOnly);
    const usable = external.length ? external : ready;
    const externalUsable = usable.some((p) => !p.localOnly);
    const spendLocked = await service.spendLocked();
    const locked = spendLocked && externalUsable;
    const enabled = await ctx.settings.isEnabled('tryon');
    const [capCents, spend] = await Promise.all([service.spendCapCents(), service.monthlySpend()]);
    // Plafond atteint dès qu'aucun essai à un seul vêtement ne peut plus être lancé avec le moins cher des fournisseurs.
    const cheapestCents = externalUsable ? Math.min(...usable.filter((p) => !p.localOnly).map((p) => p.costPerGenerationCents)) : 0;
    const spendCapReached = externalUsable && spend.totalCents + cheapestCents > capCents;
    const message = !enabled
      ? 'L’essayage virtuel est désactivé pour le moment.'
      : !usable.length
        ? 'Aucun fournisseur d’essayage IA n’est activé. L’essayage n’est pas disponible tant qu’un fournisseur n’est pas configuré.'
        : locked
          ? 'Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif). Aucun crédit n’est débité.'
          : spendCapReached
            ? 'Le plafond de dépense mensuel des essayages est atteint. Aucun crédit n’est débité.'
            : null;
    return {
      enabled,
      spendLocked,
      available: enabled && usable.length > 0 && !locked && !spendCapReached,
      /** Vrai si le résultat sera simulé par le faux fournisseur local (outil de test, sans réseau ni coût). */
      simulated: usable.length > 0 && usable.every((p) => p.localOnly),
      spendCapReached,
      // Fournisseur à utiliser pour les tenues de plusieurs pièces, s'il est opérationnel.
      routing: parseRouting(await ctx.settings.getValue(ROUTING_SETTING_KEY, DEFAULT_ROUTING)),
      providers: usable
        .filter((p) => p.status === 'active')
        .map((p) => {
          const impl = ctx.providers.tryOn(p.provider);
          const capabilities = impl ? (impl.capabilitiesFor?.(p.config) ?? impl.capabilities) : null;
          return {
            provider: p.provider,
            label: p.label,
            ready: p.ready,
            simulated: p.localOnly,
            multiGarment: capabilities?.multiGarment ?? false,
            supportedSlots: capabilities?.supportedSlots ?? [],
            costPerGenerationCents: p.costPerGenerationCents,
            creditsPerGeneration: service.creditsPerGeneration(p),
            isHd: p.provider === 'fashn-max' || (!p.localOnly && p.costPerGenerationCents > 7.5),
            costBasis: p.costBasis,
            currency: p.currency,
            dataRetention: p.dataRetention,
            trainsOnData: p.trainsOnData,
          };
        }),
      message,
    };
  });

  // ------------------------------------------------------------------ photos personnelles
  app.get('/tryon/photos', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await ctx.db
      .select({ photo: personPhotos, file: files })
      .from(personPhotos)
      .innerJoin(files, eq(personPhotos.fileId, files.id))
      .where(eq(personPhotos.userId, userId));
    return {
      photos: rows
        .sort((a, b) => Number(b.photo.isDefault) - Number(a.photo.isDefault) || b.photo.createdAt.getTime() - a.photo.createdAt.getTime())
        .map((r) => ({ ...r.photo, file: fileDto(ctx, r.file, userId) })),
    };
  });

  app.post('/tryon/photos', { preHandler: requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(photoSchema, req.body);
    const [file] = await ctx.db.select().from(files).where(and(eq(files.id, body.fileId), eq(files.ownerId, userId)));
    if (!file) throw notFound('FILE_NOT_FOUND', 'Photo introuvable.');
    const existing = await ctx.db.select({ id: personPhotos.id }).from(personPhotos).where(eq(personPhotos.userId, userId));
    const isDefault = body.isDefault ?? existing.length === 0;
    if (isDefault) {
      await ctx.db.update(personPhotos).set({ isDefault: false }).where(eq(personPhotos.userId, userId));
    }
    const [photo] = await ctx.db
      .insert(personPhotos)
      .values({ userId, fileId: file.id, label: body.label ?? '', isDefault })
      .returning();
    return reply.code(201).send({ photo: { ...photo!, file: fileDto(ctx, file, userId) } });
  });

  app.patch('/tryon/photos/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ label: z.string().trim().max(60).optional(), isDefault: z.boolean().optional() }), req.body);
    const [photo] = await ctx.db.select().from(personPhotos).where(and(eq(personPhotos.id, id), eq(personPhotos.userId, userId)));
    if (!photo) throw notFound('PHOTO_NOT_FOUND', 'Photo introuvable.');
    if (body.isDefault) {
      await ctx.db.update(personPhotos).set({ isDefault: false }).where(eq(personPhotos.userId, userId));
    }
    const [updated] = await ctx.db
      .update(personPhotos)
      .set({ label: body.label ?? photo.label, isDefault: body.isDefault ?? photo.isDefault })
      .where(eq(personPhotos.id, id))
      .returning();
    return { photo: updated };
  });

  app.delete('/tryon/photos/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [photo] = await ctx.db.select().from(personPhotos).where(and(eq(personPhotos.id, id), eq(personPhotos.userId, userId)));
    if (!photo) throw notFound('PHOTO_NOT_FOUND', 'Photo introuvable.');
    await ctx.db.delete(personPhotos).where(eq(personPhotos.id, id));
    const [file] = await ctx.db.select().from(files).where(eq(files.id, photo.fileId));
    if (file) {
      await ctx.storage.delete(file.storageKey).catch(() => undefined);
      await ctx.db.delete(files).where(eq(files.id, file.id));
    }
    return { ok: true };
  });

  // ------------------------------------------------------------------ essayages
  app.get('/tryon/quota', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const quota = await service.quota(userId);
    const credits = await ctx.ledger.balance(userId);
    return { ...quota, credits };
  });

  app.get('/tryon', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const limit = Number((req.query as { limit?: string }).limit ?? 30);
    return { jobs: await service.listJobs(userId, Number.isFinite(limit) ? limit : 30) };
  });

  app.get('/tryon/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return { job: service.jobDto(await service.getJob(userId, id), userId) };
  });

  app.post('/tryon', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const { userId, role } = authOf(req);
    const body = parse(tryOnSchema, req.body);
    assertConfirmed(body.confirm);
    const job = await service.createJob(userId, body, { isAdmin: role === 'admin' });
    // La génération s'exécute avant la réponse (serverless-safe) ; le client reçoit directement le résultat final.
    await service.runJob(job.id).catch(() => {
      // L'erreur est déjà consignée par le service (runJob) avec les secrets expurgés.
    });
    const completed = await service.getJob(userId, job.id).catch(() => job);
    return reply.code(202).send({ job: service.jobDto(completed, userId) });
  });

  /** Relance un essayage avec les mêmes vêtements et la même photo (nouvelle génération, nouveaux crédits éventuels). */
  app.post('/tryon/:id/retry', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(z.object({ confirm: z.boolean().optional(), quality: z.enum(['standard', 'hd']).optional() }), req.body ?? {});
    assertConfirmed(body.confirm);
    const previous = await service.getJob(userId, id);
    if (!previous.personFileId) {
      throw badRequest('PERSON_PHOTO_NOT_FOUND', 'La photo personnelle utilisée pour cet essayage a été supprimée : choisissez-en une autre.');
    }
    const inferredQuality = previous.provider === 'fashn-max' ? 'hd' : 'standard';
    const job = await service.createJob(userId, {
      personFileId: previous.personFileId,
      garmentIds: previous.garments.map((g) => g.garmentId),
      quality: body.quality ?? inferredQuality,
    });
    await service.runJob(job.id).catch(() => {
      // L'erreur est déjà consignée par le service (runJob) avec les secrets expurgés.
    });
    const completed = await service.getJob(userId, job.id).catch(() => job);
    return reply.code(202).send({ job: service.jobDto(completed, userId) });
  });

  /** Supprime un essayage terminé : l'image générée est effacée du serveur. */
  app.delete('/tryon/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    await service.deleteJob(userId, id);
    return { ok: true };
  });
}
