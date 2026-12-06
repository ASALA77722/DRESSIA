import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { garments, outfitItems, outfits, stylistMessages } from '../../db/schema';
import { badRequest, notFound } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { garmentDto } from '../wardrobe/routes';
import { slotForCategory } from '../wardrobe/catalog';
import { StylistService } from './service';

const messageSchema = z.object({ content: z.string().trim().min(2).max(1500) });

const saveSchema = z.object({
  messageId: z.uuid(),
  index: z.number().int().min(0).max(5),
  name: z.string().trim().min(1).max(120).optional(),
});

export function registerStylistRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;
  const service = new StylistService(ctx);

  const withGarments = async (userId: string, rows: Array<typeof stylistMessages.$inferSelect>) => {
    const ids = [...new Set(rows.flatMap((m) => m.proposals.flatMap((p) => p.garmentIds)))];
    const owned = ids.length
      ? await ctx.db.select().from(garments).where(and(eq(garments.userId, userId), inArray(garments.id, ids)))
      : [];
    const byId = new Map(owned.map((g) => [g.id, garmentDto(ctx, g, userId)]));
    return rows.map((m) => ({
      ...m,
      proposals: m.proposals.map((p) => ({
        ...p,
        garments: p.garmentIds.map((id) => byId.get(id)).filter((g) => !!g),
      })),
    }));
  };

  app.get('/stylist/messages', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await service.history(userId, 100);
    const providers = await ctx.providers.list('llm');
    return {
      messages: await withGarments(userId, rows),
      llmAvailable: providers.some((p) => p.ready) && (await ctx.settings.isEnabled('stylist_llm')),
    };
  });

  app.post('/stylist/messages', { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(messageSchema, req.body);
    const { message, engine } = await service.reply(userId, body.content);
    const [dto] = await withGarments(userId, [message]);
    return reply.code(201).send({ message: dto, engine });
  });

  app.delete('/stylist/messages', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    await service.clear(userId);
    return { ok: true };
  });

  /** Enregistre une proposition du styliste comme tenue dans le dressing. */
  app.post('/stylist/proposals/save', { preHandler: requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(saveSchema, req.body);
    const [message] = await ctx.db
      .select()
      .from(stylistMessages)
      .where(and(eq(stylistMessages.id, body.messageId), eq(stylistMessages.userId, userId)));
    if (!message) throw notFound('MESSAGE_NOT_FOUND', 'Message introuvable.');
    const proposal = message.proposals[body.index];
    if (!proposal) throw badRequest('PROPOSAL_NOT_FOUND', 'Proposition introuvable.');
    const owned = await ctx.db.select().from(garments).where(and(eq(garments.userId, userId), inArray(garments.id, proposal.garmentIds)));
    if (!owned.length) throw badRequest('UNKNOWN_GARMENT', 'Les vêtements de cette proposition n’existent plus.');

    const [outfit] = await ctx.db
      .insert(outfits)
      .values({
        userId,
        name: body.name ?? proposal.title,
        occasion: proposal.occasion ?? null,
        source: 'stylist',
        explanation: proposal.explanation,
      })
      .returning();
    await ctx.db.insert(outfitItems).values(
      owned.map((g, i) => ({ outfitId: outfit!.id, garmentId: g.id, slot: slotForCategory(g.category), position: i }))
    );
    return reply.code(201).send({ outfit: { ...outfit!, items: owned.map((g) => ({ slot: slotForCategory(g.category), garment: garmentDto(ctx, g, userId) })) } });
  });
}
