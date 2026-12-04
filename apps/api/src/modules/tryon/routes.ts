import { and, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { files, personPhotos } from '../../db/schema';
import { notFound } from '../../lib/errors';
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
  /** Ignoré pour les comptes ordinaires : seul un administrateur peut imposer un fournisseur (essais). */
  provider: z.string().trim().max(40).optional(),
});

export function registerTryOnRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;
  const service = new TryOnService(ctx);

  app.get('/tryon/status', { preHandler: requireAuth }, async () => {
    const providers = await ctx.providers.list('tryon');
    const ready = providers.filter((p) => p.ready);
    const spendLocked = await service.spendLocked();
    const enabled = await ctx.settings.isEnabled('tryon');
    const message = !enabled
      ? 'L’essayage virtuel est désactivé pour le moment.'
      : !ready.length
        ? 'Aucun fournisseur d’essayage IA n’est activé. L’essayage n’est pas disponible tant qu’un fournisseur n’est pas configuré.'
        : spendLocked
          ? 'Les appels aux fournisseurs d’essayage sont verrouillés (verrou de dépense actif). Aucun crédit n’est débité.'
          : null;
    return {
      enabled,
      spendLocked,
      available: enabled && !spendLocked && ready.length > 0,
      // Fournisseur à utiliser pour les tenues de plusieurs pièces, s'il est opérationnel.
      routing: parseRouting(await ctx.settings.getValue(ROUTING_SETTING_KEY, DEFAULT_ROUTING)),
      providers: providers
        .filter((p) => p.status === 'active')
        .map((p) => {
          const impl = ctx.providers.tryOn(p.provider);
          const capabilities = impl ? (impl.capabilitiesFor?.(p.config) ?? impl.capabilities) : null;
          return {
            provider: p.provider,
            label: p.label,
            ready: p.ready,
            multiGarment: capabilities?.multiGarment ?? false,
            supportedSlots: capabilities?.supportedSlots ?? [],
            costPerGenerationCents: p.costPerGenerationCents,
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
    const job = await service.createJob(userId, body, { isAdmin: role === 'admin' });
    // La génération se poursuit en arrière-plan ; le client interroge GET /tryon/:id.
    void service.runJob(job.id).catch((err) => {
      console.error('[tryon] exécution impossible', err);
    });
    return reply.code(202).send({ job: service.jobDto(job, userId) });
  });

  /** Relance un essayage avec les mêmes vêtements et la même photo (nouvelle génération, nouveaux crédits éventuels). */
  app.post('/tryon/:id/retry', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const previous = await service.getJob(userId, id);
    const job = await service.createJob(userId, {
      personFileId: previous.personFileId,
      garmentIds: previous.garments.map((g) => g.garmentId),
    });
    void service.runJob(job.id).catch((err) => {
      console.error('[tryon] exécution impossible', err);
    });
    return reply.code(202).send({ job: service.jobDto(job, userId) });
  });
}
