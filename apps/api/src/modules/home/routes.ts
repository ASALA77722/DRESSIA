import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../../context';
import { garments, outfits, tryonJobs, userPreferences } from '../../db/schema';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { generateOutfits, type GarmentLite } from '../outfits/rules';
import { ShoppingService } from '../shopping/service';
import { TryOnService } from '../tryon/service';
import { slotForCategory, SLOTS } from '../wardrobe/catalog';
import { garmentDto } from '../wardrobe/routes';

interface Recommendation {
  type: 'unworn' | 'complete' | 'favorite' | 'season';
  title: string;
  message: string;
  garmentIds: string[];
  action: 'open_garment' | 'add_garment' | 'open_outfit';
  slot?: string;
}

export function registerHomeRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;
  const tryOn = new TryOnService(ctx);
  const shopping = new ShoppingService(ctx);

  app.get('/home', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const [prefs] = await ctx.db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
    const [garmentRows, outfitCount, recentJobs, quota, credits, tryonProviders, llmProviders, sources, flags] = await Promise.all([
      ctx.db.select().from(garments).where(eq(garments.userId, userId)).orderBy(desc(garments.createdAt)),
      ctx.db.select({ v: sql<number>`count(*)::int` }).from(outfits).where(eq(outfits.userId, userId)),
      tryOn.listJobs(userId, 8),
      tryOn.quota(userId),
      ctx.ledger.balance(userId),
      ctx.providers.list('tryon'),
      ctx.providers.list('llm'),
      shopping.sources(),
      ctx.settings.allFlags(),
    ]);
    const flag = (key: string) => flags.find((f) => f.key === key)?.enabled ?? false;
    const lite: GarmentLite[] = garmentRows.map((g) => ({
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

    const personalize = prefs?.personalizationEnabled ?? true;
    const suggestionsEnabled = flag('outfit_suggestions');
    const suggestions = suggestionsEnabled
      ? generateOutfits(lite, { preferredColors: personalize ? (prefs?.favoriteColors ?? []) : [], favoriteBrands: personalize ? (prefs?.favoriteBrands ?? []) : [], seed: new Date().getUTCDate() }, 3)
      : [];

    // Recommandations : uniquement fondées sur le dressing (aucune déduction sensible), activables/désactivables par type.
    const recommendations: Recommendation[] = [];
    if (personalize && flag('recommendations')) {
      const prefsMap = prefs?.recommendationPrefs ?? {};
      const enabled = (type: Recommendation['type']) => prefsMap[type] !== false;
      if (enabled('unworn')) {
        const unworn = garmentRows.filter((g) => g.wearCount === 0).slice(0, 4);
        if (unworn.length) {
          recommendations.push({
            type: 'unworn',
            title: 'Pièces jamais portées',
            message: `${unworn.length} pièce${unworn.length > 1 ? 's' : ''} de votre dressing n’${unworn.length > 1 ? 'ont' : 'a'} pas encore été portée${unworn.length > 1 ? 's' : ''}.`,
            garmentIds: unworn.map((g) => g.id),
            action: 'open_garment',
          });
        }
      }
      if (enabled('complete')) {
        const present = new Set(garmentRows.map((g) => slotForCategory(g.category)));
        const missing = SLOTS.filter((s) => !present.has(s.slug) && s.slug !== 'accessory');
        if (missing.length && garmentRows.length > 0) {
          recommendations.push({
            type: 'complete',
            title: 'Complétez votre dressing',
            message: `Il vous manque : ${missing.map((m) => m.label.toLowerCase()).join(', ')}.`,
            garmentIds: [],
            action: 'add_garment',
            slot: missing[0]!.slug,
          });
        }
      }
      if (enabled('favorite')) {
        const favorite = garmentRows.find((g) => g.isFavorite);
        if (favorite) {
          const around = generateOutfits(lite, { mustInclude: [favorite.id], seed: 7 }, 1);
          if (around.length) {
            recommendations.push({
              type: 'favorite',
              title: 'Autour de votre favori',
              message: `Une tenue construite autour de « ${favorite.name} ».`,
              garmentIds: around[0]!.garmentIds,
              action: 'open_outfit',
            });
          }
        }
      }
      if (enabled('season')) {
        const month = new Date().getUTCMonth();
        const season = month >= 2 && month <= 4 ? 'printemps' : month >= 5 && month <= 7 ? 'ete' : month >= 8 && month <= 10 ? 'automne' : 'hiver';
        const inSeason = garmentRows.filter((g) => g.season === season).length;
        if (garmentRows.length >= 3 && inSeason === 0) {
          recommendations.push({
            type: 'season',
            title: 'Préparez la saison',
            message: `Aucune pièce n’est marquée pour la saison en cours.`,
            garmentIds: [],
            action: 'add_garment',
          });
        }
      }
    }

    const byId = new Map(garmentRows.map((g) => [g.id, garmentDto(ctx, g, userId)]));
    return {
      brand: ctx.config.brandName,
      counts: {
        garments: garmentRows.length,
        outfits: outfitCount[0]?.v ?? 0,
        favorites: garmentRows.filter((g) => g.isFavorite).length,
      },
      quickActions: {
        tryon: { available: flag('tryon') && tryonProviders.some((p) => p.ready), label: 'Essayer un vêtement' },
        wardrobe: { available: true, label: 'Ouvrir mon dressing' },
        stylist: { available: flag('stylist_llm') || flag('stylist_rules'), llm: flag('stylist_llm') && llmProviders.some((p) => p.ready), label: 'Demander au styliste' },
        shopping: { available: flag('shopping') && sources.some((s) => s.isEnabled && s.configured), label: 'Explorer le shopping' },
      },
      quota,
      credits,
      suggestions: {
        enabled: suggestionsEnabled,
        engine: 'rules',
        proposals: suggestions.map((p) => ({ ...p, garments: p.garmentIds.map((id) => byId.get(id)).filter(Boolean) })),
        reason: suggestions.length ? null : 'Ajoutez au moins un haut et un bas (ou une robe) pour recevoir des suggestions.',
      },
      recentTryons: recentJobs,
      recommendations: {
        enabled: personalize && flag('recommendations'),
        items: recommendations.map((r) => ({ ...r, garments: r.garmentIds.map((id) => byId.get(id)).filter(Boolean) })),
      },
      recentGarments: garmentRows.slice(0, 6).map((g) => garmentDto(ctx, g, userId)),
    };
  });

  app.get('/home/tryons', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return { jobs: await tryOn.listJobs(userId, 30) };
  });

  app.get('/home/garments', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await ctx.db.select().from(garments).where(and(eq(garments.userId, userId))).orderBy(desc(garments.createdAt)).limit(12);
    return { garments: rows.map((g) => garmentDto(ctx, g, userId)) };
  });
}
