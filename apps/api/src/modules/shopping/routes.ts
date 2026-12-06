import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { ShoppingService } from './service';

const searchSchema = z.object({
  q: z.string().trim().max(100).default(''),
  category: z.string().trim().max(40).optional(),
  color: z.string().trim().max(40).optional(),
  brand: z.string().trim().max(80).optional(),
  minPrice: z.coerce.number().min(0).max(1_000_000).optional(),
  maxPrice: z.coerce.number().min(0).max(1_000_000).optional(),
  sort: z.enum(['best', 'price_asc', 'price_desc', 'newest']).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
  offset: z.coerce.number().int().min(0).max(9900).optional(),
});

const photoSearchSchema = searchSchema.extend({ fileId: z.uuid() });

export function registerShoppingRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;
  const service = new ShoppingService(ctx);

  app.get('/shopping/sources', { preHandler: requireAuth }, async () => ({ sources: await service.sources() }));

  app.get('/shopping/search', { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } }, async (req) => {
    const { userId } = authOf(req);
    const params = parse(searchSchema, req.query);
    return service.search(userId, params);
  });

  app.post('/shopping/search/photo', { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, async (req) => {
    const { userId } = authOf(req);
    const { fileId, ...params } = parse(photoSearchSchema, req.body);
    return service.searchByPhoto(userId, fileId, params);
  });

  app.get('/shopping/favorites', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return { products: await service.favorites(userId) };
  });

  app.post('/shopping/favorites/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return service.addFavorite(userId, id);
  });

  app.delete('/shopping/favorites/:id', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    return service.removeFavorite(userId, id);
  });

  app.get('/shopping/compare', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { ids } = parse(z.object({ ids: z.string().min(36) }), req.query);
    const list = [...new Set(ids.split(',').map((s) => s.trim()).filter(Boolean))].slice(0, 6);
    const parsed = z.array(z.uuid()).safeParse(list);
    if (!parsed.success) return { products: [] };
    return { products: await service.compare(userId, parsed.data) };
  });
}
