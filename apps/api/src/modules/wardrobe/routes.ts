import { and, asc, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { signedFileUrl, type AppContext } from '../../context';
import {
  customCategories,
  files,
  garments,
  outfitItems,
  outfits,
  type DetectionInfo,
  type OutfitSource,
} from '../../db/schema';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { generateOutfits, type GarmentLite } from '../outfits/rules';
import { categoryBySlug, colorBySlug, GARMENT_TYPE_LABELS, OCCASIONS, SEASONS, slugify, slotForCategory, SYSTEM_CATEGORIES } from './catalog';
import { analyzeGarment } from './detection';

const garmentCreateSchema = z.object({
  fileId: z.uuid(),
  name: z.string().trim().min(1).max(120).optional(),
  category: z.string().trim().max(40).optional(),
  type: z.string().trim().max(60).nullable().optional(),
  color: z.string().trim().max(40).nullable().optional(),
  brand: z.string().trim().max(80).nullable().optional(),
  priceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
  currency: z.string().length(3).optional(),
  size: z.string().trim().max(20).nullable().optional(),
  season: z.string().trim().max(20).nullable().optional(),
  occasions: z.array(z.string().trim().max(30)).max(8).optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  isFavorite: z.boolean().optional(),
});

const garmentUpdateSchema = garmentCreateSchema.omit({ fileId: true }).partial();

const categorySchema = z.object({ name: z.string().trim().min(2).max(40) });

const outfitCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  garmentIds: z.array(z.uuid()).min(1).max(12),
  occasion: z.string().trim().max(30).nullable().optional(),
  season: z.string().trim().max(20).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  isFavorite: z.boolean().optional(),
  source: z.enum(['manual', 'stylist', 'suggestion']).optional(),
  explanation: z.string().trim().max(2000).nullable().optional(),
});

const suggestSchema = z.object({
  occasion: z.string().trim().max(30).nullable().optional(),
  season: z.string().trim().max(20).nullable().optional(),
  count: z.number().int().min(1).max(6).optional(),
  mustInclude: z.array(z.uuid()).max(3).optional(),
});

function defaultName(category: string, type: string | null, color: string | null): string {
  const colorLabel = colorBySlug(color ?? '')?.label.toLowerCase();
  const typeLabel = type ? (GARMENT_TYPE_LABELS[type] ?? type) : (categoryBySlug(category)?.label ?? category);
  return colorLabel ? `${typeLabel} ${colorLabel}` : typeLabel;
}

export function garmentDto(ctx: AppContext, g: typeof garments.$inferSelect, userId: string) {
  return {
    ...g,
    slot: slotForCategory(g.category),
    imageUrl: g.fileId ? `/api/v1/files/${g.fileId}` : null,
    signedUrl: g.fileId ? signedFileUrl(ctx.config.jwtSecret, g.fileId, userId) : null,
  };
}

async function loadOwnedFile(ctx: AppContext, userId: string, fileId: string) {
  const [file] = await ctx.db.select().from(files).where(and(eq(files.id, fileId), eq(files.ownerId, userId)));
  if (!file) throw notFound('FILE_NOT_FOUND', 'Photo introuvable.');
  return file;
}

export function registerWardrobeRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;

  app.get('/wardrobe/categories', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const custom = await ctx.db.select().from(customCategories).where(eq(customCategories.userId, userId)).orderBy(asc(customCategories.name));
    return {
      system: SYSTEM_CATEGORIES,
      custom: custom.map((c) => ({ id: c.id, slug: c.slug, label: c.name, slot: 'accessory' })),
      seasons: SEASONS,
      occasions: OCCASIONS,
    };
  });

  app.post('/wardrobe/categories', { preHandler: requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(categorySchema, req.body);
    const slug = slugify(body.name);
    if (!slug) throw badRequest('INVALID_CATEGORY', 'Nom de catégorie invalide.');
    const [existingCustom] = await ctx.db
      .select({ id: customCategories.id })
      .from(customCategories)
      .where(and(eq(customCategories.userId, userId), eq(customCategories.slug, slug)))
      .limit(1);
    if (categoryBySlug(slug) || existingCustom) throw conflict('CATEGORY_EXISTS', 'Cette catégorie existe déjà.');
    const [row] = await ctx.db.insert(customCategories).values({ userId, name: body.name, slug }).returning();
    return reply.code(201).send({ category: { id: row!.id, slug: row!.slug, label: row!.name, slot: 'accessory' } });
  });

  app.delete('/wardrobe/categories/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [row] = await ctx.db.select().from(customCategories).where(and(eq(customCategories.id, id), eq(customCategories.userId, userId)));
    if (!row) throw notFound('CATEGORY_NOT_FOUND', 'Catégorie introuvable.');
    const used = await ctx.db
      .select({ id: garments.id })
      .from(garments)
      .where(and(eq(garments.userId, userId), eq(garments.category, row.slug)))
      .limit(1);
    if (used.length) {
      throw conflict('CATEGORY_IN_USE', 'Cette catégorie contient encore des vêtements. Déplacez-les avant de la supprimer.');
    }
    await ctx.db.delete(customCategories).where(eq(customCategories.id, id));
    return { ok: true };
  });

  /** Analyse automatique d'une photo : type, catégorie et couleur. Aucun résultat n'est inventé. */
  app.post('/wardrobe/garments/analyze', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { fileId } = parse(z.object({ fileId: z.uuid() }), req.body);
    const file = await loadOwnedFile(ctx, userId, fileId);
    const image = await ctx.storage.get(file.storageKey);
    const analysis = await analyzeGarment(image, ctx.classifier);
    return {
      analysis,
      classifierAvailable: !!ctx.classifier,
      message: analysis.type
        ? null
        : ctx.classifier
          ? 'Le type de vêtement n’a pas pu être reconnu avec certitude : choisissez la catégorie.'
          : 'Le modèle de détection n’est pas disponible : choisissez la catégorie manuellement.',
    };
  });

  app.get('/wardrobe/garments', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const conditions = [eq(garments.userId, userId)];
    if (q.category) conditions.push(eq(garments.category, q.category));
    if (q.color) conditions.push(eq(garments.color, q.color));
    if (q.season) conditions.push(eq(garments.season, q.season));
    if (q.favorite === 'true') conditions.push(eq(garments.isFavorite, true));
    if (q.q) conditions.push(or(ilike(garments.name, `%${q.q}%`), ilike(garments.brand, `%${q.q}%`))!);

    const order =
      q.sort === 'name'
        ? asc(garments.name)
        : q.sort === 'wear'
          ? desc(garments.wearCount)
          : q.sort === 'price'
            ? sql`${garments.priceCents} asc nulls last`
            : desc(garments.createdAt);
    const rows = await ctx.db
      .select()
      .from(garments)
      .where(and(...conditions))
      .orderBy(order)
      .limit(500);
    return { garments: rows.map((g) => garmentDto(ctx, g, userId)) };
  });

  app.post('/wardrobe/garments', { preHandler: requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(garmentCreateSchema, req.body);
    const file = await loadOwnedFile(ctx, userId, body.fileId);

    let category = body.category;
    let type = body.type ?? null;
    let color = body.color ?? null;
    let colorHex: string | null = null;
    let detection: DetectionInfo | null = null;

    if (!category || !color || !type) {
      const image = await ctx.storage.get(file.storageKey);
      const analysis = await analyzeGarment(image, ctx.classifier);
      detection = {
        source: analysis.source === 'local-model' ? 'local-model' : 'manual',
        type: analysis.type ?? undefined,
        category: analysis.category ?? undefined,
        color: analysis.color,
        colorHex: analysis.colorHex,
        confidence: analysis.typeConfidence,
        colorConfidence: analysis.colorConfidence,
        model: analysis.model ?? undefined,
        raw: { alternatives: analysis.alternatives, palette: analysis.palette, uniformBackground: analysis.uniformBackground },
      };
      category = category ?? analysis.category ?? undefined;
      type = type ?? analysis.type;
      color = color ?? analysis.color;
      colorHex = analysis.colorHex;
    }

    if (!category) {
      throw badRequest(
        'CATEGORY_REQUIRED',
        ctx.classifier
          ? 'Le type de vêtement n’a pas été reconnu avec certitude : choisissez une catégorie.'
          : 'La détection automatique n’est pas disponible : choisissez une catégorie.',
        { detection }
      );
    }
    const custom = await ctx.db
      .select({ id: customCategories.id })
      .from(customCategories)
      .where(and(eq(customCategories.userId, userId), eq(customCategories.slug, category)))
      .limit(1);
    if (!categoryBySlug(category) && !custom.length) {
      throw badRequest('UNKNOWN_CATEGORY', 'Catégorie inconnue. Créez-la d’abord comme catégorie personnalisée.');
    }
    if (color && !colorBySlug(color)) throw badRequest('UNKNOWN_COLOR', 'Couleur inconnue.');

    const [row] = await ctx.db
      .insert(garments)
      .values({
        userId,
        fileId: file.id,
        name: body.name ?? defaultName(category, type, color),
        category,
        type,
        color,
        colorHex: color ? (colorBySlug(color)?.hex ?? colorHex) : null,
        brand: body.brand ?? null,
        priceCents: body.priceCents ?? null,
        currency: body.currency?.toUpperCase() ?? 'EUR',
        size: body.size ?? null,
        season: body.season ?? null,
        occasions: body.occasions ?? [],
        notes: body.notes ?? null,
        isFavorite: body.isFavorite ?? false,
        detection,
      })
      .returning();
    return reply.code(201).send({ garment: garmentDto(ctx, row!, userId) });
  });

  app.patch('/wardrobe/garments/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(garmentUpdateSchema, req.body);
    const [existing] = await ctx.db.select().from(garments).where(and(eq(garments.id, id), eq(garments.userId, userId)));
    if (!existing) throw notFound('GARMENT_NOT_FOUND', 'Vêtement introuvable.');

    if (body.category !== undefined) {
      const custom = await ctx.db
        .select({ id: customCategories.id })
        .from(customCategories)
        .where(and(eq(customCategories.userId, userId), eq(customCategories.slug, body.category)))
        .limit(1);
      if (!categoryBySlug(body.category) && !custom.length) throw badRequest('UNKNOWN_CATEGORY', 'Catégorie inconnue.');
    }
    if (body.color !== undefined && body.color !== null && !colorBySlug(body.color)) {
      throw badRequest('UNKNOWN_COLOR', 'Couleur inconnue.');
    }
    const patch: Partial<typeof garments.$inferInsert> = { updatedAt: new Date() };
    for (const key of ['name', 'category', 'type', 'color', 'brand', 'priceCents', 'size', 'season', 'occasions', 'notes', 'isFavorite'] as const) {
      if (body[key] !== undefined) (patch as Record<string, unknown>)[key] = body[key];
    }
    if (body.currency !== undefined) patch.currency = body.currency.toUpperCase();
    if (body.color !== undefined) patch.colorHex = body.color ? (colorBySlug(body.color)?.hex ?? null) : null;

    const [row] = await ctx.db.update(garments).set(patch).where(eq(garments.id, id)).returning();
    return { garment: garmentDto(ctx, row!, userId) };
  });

  app.post('/wardrobe/garments/:id/worn', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [row] = await ctx.db
      .update(garments)
      .set({ wearCount: sql`${garments.wearCount} + 1`, updatedAt: new Date() })
      .where(and(eq(garments.id, id), eq(garments.userId, userId)))
      .returning();
    if (!row) throw notFound('GARMENT_NOT_FOUND', 'Vêtement introuvable.');
    return { garment: garmentDto(ctx, row, userId) };
  });

  app.delete('/wardrobe/garments/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [existing] = await ctx.db.select().from(garments).where(and(eq(garments.id, id), eq(garments.userId, userId)));
    if (!existing) throw notFound('GARMENT_NOT_FOUND', 'Vêtement introuvable.');
    await ctx.db.delete(garments).where(eq(garments.id, id));
    if (existing.fileId) {
      const [file] = await ctx.db.select().from(files).where(eq(files.id, existing.fileId));
      const stillUsed = await ctx.db.select({ id: garments.id }).from(garments).where(eq(garments.fileId, existing.fileId)).limit(1);
      if (file && !stillUsed.length) {
        await ctx.storage.delete(file.storageKey).catch(() => undefined);
        await ctx.db.delete(files).where(eq(files.id, file.id));
      }
    }
    return { ok: true };
  });

  // ------------------------------------------------------------------ tenues
  const loadOutfits = async (userId: string) => {
    const rows = await ctx.db.select().from(outfits).where(eq(outfits.userId, userId)).orderBy(desc(outfits.createdAt));
    const ids = rows.map((o) => o.id);
    const items = ids.length
      ? await ctx.db
          .select({
            outfitId: outfitItems.outfitId,
            slot: outfitItems.slot,
            position: outfitItems.position,
            garment: garments,
          })
          .from(outfitItems)
          .innerJoin(garments, eq(outfitItems.garmentId, garments.id))
          .where(inArray(outfitItems.outfitId, ids))
          .orderBy(asc(outfitItems.position))
      : [];
    return rows.map((o) => ({
      ...o,
      items: items
        .filter((i) => i.outfitId === o.id)
        .map((i) => ({ slot: i.slot, position: i.position, garment: garmentDto(ctx, i.garment, userId) })),
    }));
  };

  app.get('/wardrobe/outfits', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return { outfits: await loadOutfits(userId) };
  });

  app.post('/wardrobe/outfits', { preHandler: requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(outfitCreateSchema, req.body);
    const uniqueIds = [...new Set(body.garmentIds)];
    const owned = await ctx.db.select().from(garments).where(and(eq(garments.userId, userId), inArray(garments.id, uniqueIds)));
    if (owned.length !== uniqueIds.length) throw badRequest('UNKNOWN_GARMENT', 'Un ou plusieurs vêtements sont introuvables.');

    const [outfit] = await ctx.db
      .insert(outfits)
      .values({
        userId,
        name: body.name,
        occasion: body.occasion ?? null,
        season: body.season ?? null,
        notes: body.notes ?? null,
        isFavorite: body.isFavorite ?? false,
        source: (body.source ?? 'manual') as OutfitSource,
        explanation: body.explanation ?? null,
      })
      .returning();
    await ctx.db.insert(outfitItems).values(
      owned.map((g, i) => ({ outfitId: outfit!.id, garmentId: g.id, slot: slotForCategory(g.category), position: i }))
    );
    const [created] = (await loadOutfits(userId)).filter((o) => o.id === outfit!.id);
    return reply.code(201).send({ outfit: created });
  });

  app.patch('/wardrobe/outfits/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(outfitCreateSchema.partial(), req.body);
    const [existing] = await ctx.db.select().from(outfits).where(and(eq(outfits.id, id), eq(outfits.userId, userId)));
    if (!existing) throw notFound('OUTFIT_NOT_FOUND', 'Tenue introuvable.');
    const patch: Partial<typeof outfits.$inferInsert> = { updatedAt: new Date() };
    for (const key of ['name', 'occasion', 'season', 'notes', 'isFavorite'] as const) {
      if (body[key] !== undefined) (patch as Record<string, unknown>)[key] = body[key];
    }
    await ctx.db.update(outfits).set(patch).where(eq(outfits.id, id));
    if (body.garmentIds) {
      const uniqueIds = [...new Set(body.garmentIds)];
      const owned = await ctx.db.select().from(garments).where(and(eq(garments.userId, userId), inArray(garments.id, uniqueIds)));
      if (owned.length !== uniqueIds.length) throw badRequest('UNKNOWN_GARMENT', 'Un ou plusieurs vêtements sont introuvables.');
      await ctx.db.delete(outfitItems).where(eq(outfitItems.outfitId, id));
      await ctx.db.insert(outfitItems).values(
        owned.map((g, i) => ({ outfitId: id, garmentId: g.id, slot: slotForCategory(g.category), position: i }))
      );
    }
    const [updated] = (await loadOutfits(userId)).filter((o) => o.id === id);
    return { outfit: updated };
  });

  app.delete('/wardrobe/outfits/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [existing] = await ctx.db.select().from(outfits).where(and(eq(outfits.id, id), eq(outfits.userId, userId)));
    if (!existing) throw notFound('OUTFIT_NOT_FOUND', 'Tenue introuvable.');
    await ctx.db.delete(outfits).where(eq(outfits.id, id));
    return { ok: true };
  });

  /** Suggestions de tenues calculées à partir du dressing (règles explicables, sans IA générative). */
  app.post('/wardrobe/outfits/suggest', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    if (!(await ctx.settings.isEnabled('outfit_suggestions'))) {
      throw badRequest('SUGGESTIONS_DISABLED', 'Les suggestions de tenues sont désactivées.');
    }
    const body = parse(suggestSchema, req.body);
    const rows = await ctx.db.select().from(garments).where(eq(garments.userId, userId));
    const lite: GarmentLite[] = rows.map((g) => ({
      id: g.id,
      name: g.name,
      category: g.category,
      color: g.color,
      brand: g.brand,
      season: g.season,
      occasions: g.occasions,
      isFavorite: g.isFavorite,
      wearCount: g.wearCount,
      createdAt: g.createdAt,
    }));
    const [prefs] = await ctx.db.select().from((await import('../../db/schema')).userPreferences).where(eq((await import('../../db/schema')).userPreferences.userId, userId));
    const personalize = prefs?.personalizationEnabled ?? true;
    const proposals = generateOutfits(
      lite,
      {
        occasion: body.occasion ?? null,
        season: body.season ?? null,
        preferredColors: personalize ? (prefs?.favoriteColors ?? []) : [],
        favoriteBrands: personalize ? (prefs?.favoriteBrands ?? []) : [],
        mustInclude: body.mustInclude,
        seed: Date.now() % 100000,
      },
      body.count ?? 3
    );
    return {
      proposals,
      engine: 'rules',
      reason: proposals.length ? null : 'Ajoutez au moins un haut et un bas (ou une robe) pour obtenir des suggestions.',
    };
  });
}
