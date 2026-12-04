import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { offers, products, searchEvents, shoppingFavorites, shoppingSources } from '../../db/schema';
import { decryptSecret } from '../../lib/crypto';
import { badRequest, notFound, ProviderError, serviceUnavailable } from '../../lib/errors';
import { analyzeGarment } from '../wardrobe/detection';
import { categoryBySlug, colorBySlug, GARMENT_TYPE_LABELS } from '../wardrobe/catalog';
import { EbayClient, type EbayItemSummary, type EbaySort } from './ebay';

export interface SearchParams {
  q: string;
  category?: string;
  color?: string;
  brand?: string;
  minPrice?: number;
  maxPrice?: number;
  sort?: EbaySort;
  limit?: number;
  offset?: number;
}

const CATEGORY_KEYWORDS: Array<[string, string[]]> = [
  ['t-shirts', ['t-shirt', 'tee-shirt', 'tee shirt', 'tshirt']],
  ['chemises', ['chemise', 'chemisier', 'blouse']],
  ['pulls', ['pull', 'sweat', 'hoodie', 'cardigan', 'gilet']],
  ['vestes', ['veste', 'blazer', 'blouson', 'perfecto']],
  ['manteaux', ['manteau', 'parka', 'trench', 'doudoune']],
  ['jeans', ['jean', 'denim']],
  ['pantalons', ['pantalon', 'chino', 'slack']],
  ['shorts', ['short', 'bermuda']],
  ['robes', ['robe', 'combinaison']],
  ['jupes', ['jupe']],
  ['chaussures', ['chaussure', 'basket', 'sneaker', 'botte', 'sandale', 'escarpin', 'mocassin', 'derby', 'talon']],
  ['accessoires', ['sac', 'écharpe', 'foulard', 'chapeau', 'casquette', 'ceinture', 'bijou', 'montre', 'lunettes']],
];

function guessCategory(text: string): string | null {
  const n = text.toLowerCase();
  for (const [slug, words] of CATEGORY_KEYWORDS) {
    if (words.some((w) => n.includes(w))) return slug;
  }
  return null;
}

function guessColor(text: string): string | null {
  const n = text.toLowerCase();
  const candidates = ['noir', 'blanc', 'gris', 'beige', 'camel', 'brun', 'rouge', 'bordeaux', 'rose', 'orange', 'jaune', 'vert', 'kaki', 'bleu', 'marine', 'turquoise', 'violet', 'prune', 'doré', 'argenté'];
  const map: Record<string, string> = {
    noir: 'noir',
    blanc: 'blanc',
    gris: 'gris',
    beige: 'beige',
    camel: 'camel',
    brun: 'brun',
    rouge: 'rouge',
    bordeaux: 'bordeaux',
    rose: 'rose',
    orange: 'orange',
    jaune: 'jaune',
    vert: 'vert',
    kaki: 'kaki',
    bleu: 'bleu',
    marine: 'bleu-marine',
    turquoise: 'turquoise',
    violet: 'violet',
    prune: 'prune',
    doré: 'dore',
    argenté: 'argente',
  };
  for (const word of candidates) {
    if (new RegExp(`(^|[^a-zà-ÿ])${word}([^a-zà-ÿ]|$)`, 'i').test(n)) return map[word] ?? null;
  }
  return null;
}

function cents(value: string | undefined): number | null {
  if (!value) return null;
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

export class ShoppingService {
  constructor(private readonly ctx: AppContext) {}

  private credentials(row: typeof shoppingSources.$inferSelect): { clientId: string; clientSecret: string; marketplace: string } | null {
    const s = this.ctx.config.secrets;
    let clientId = s.ebayClientId;
    let clientSecret = s.ebayClientSecret;
    if (row.secretEnc) {
      try {
        const parsed = JSON.parse(decryptSecret(row.secretEnc, this.ctx.config.encryptionKey)) as { clientId?: string; clientSecret?: string };
        clientId = parsed.clientId ?? clientId;
        clientSecret = parsed.clientSecret ?? clientSecret;
      } catch {
        return null;
      }
    }
    if (!clientId || !clientSecret) return null;
    const marketplace = String(row.config.marketplace ?? s.ebayMarketplace ?? 'EBAY_FR');
    return { clientId, clientSecret, marketplace };
  }

  async sources() {
    const rows = await this.ctx.db.select().from(shoppingSources);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      kind: r.kind,
      isEnabled: r.isEnabled,
      configured: !!this.credentials(r),
      status: r.status,
      lastSyncedAt: r.lastSyncedAt,
      lastError: r.lastError,
      productCount: r.productCount,
      marketplace: String(r.config.marketplace ?? this.ctx.config.secrets.ebayMarketplace ?? 'EBAY_FR'),
    }));
  }

  private async activeSource() {
    const rows = await this.ctx.db.select().from(shoppingSources).where(eq(shoppingSources.isEnabled, true));
    for (const row of rows) {
      if (row.kind === 'ebay') {
        const creds = this.credentials(row);
        if (creds) return { row, creds };
      }
    }
    return null;
  }

  private async upsertItems(sourceId: string, items: EbayItemSummary[]) {
    const verifiedAt = new Date();
    const saved: Array<{ productId: string }> = [];
    for (const item of items) {
      const priceCents = cents(item.price?.value);
      const url = item.itemWebUrl;
      if (!item.itemId || !item.title || !url || priceCents === null) continue;
      const externalId = item.epid || item.itemId;
      const category = guessCategory(`${item.title} ${item.categories?.[0]?.categoryName ?? ''}`);
      const color = guessColor(item.title);
      const currency = item.price?.currency ?? 'EUR';
      const [product] = await this.ctx.db
        .insert(products)
        .values({
          sourceId,
          externalId,
          title: item.title.slice(0, 300),
          category,
          color,
          colorHex: color ? (colorBySlug(color)?.hex ?? null) : null,
          imageUrl: item.image?.imageUrl ?? null,
          productUrl: url,
          currency,
          minPriceCents: priceCents,
          offerCount: 1,
          raw: {
            itemId: item.itemId,
            seller: item.seller?.username ?? null,
            feedbackPercentage: item.seller?.feedbackPercentage ?? null,
            condition: item.condition ?? null,
            buyingOptions: item.buyingOptions ?? [],
            itemEndDate: item.itemEndDate ?? null,
            categoryName: item.categories?.[0]?.categoryName ?? null,
          },
        })
        .onConflictDoUpdate({
          target: [products.sourceId, products.externalId],
          set: {
            title: sql`excluded.title`,
            category: sql`excluded.category`,
            color: sql`excluded.color`,
            imageUrl: sql`excluded.image_url`,
            productUrl: sql`excluded.product_url`,
            currency: sql`excluded.currency`,
            minPriceCents: sql`excluded.min_price_cents`,
            raw: sql`excluded.raw`,
            updatedAt: new Date(),
          },
        })
        .returning();

      const shipping = item.shippingOptions?.find((o) => o.shippingCostType === 'FIXED' && o.shippingCost?.value !== undefined);
      const shopId = item.seller?.username ?? item.itemId;
      await this.ctx.db
        .insert(offers)
        .values({
          productId: product!.id,
          shopName: item.seller?.username ? `eBay — ${item.seller.username}` : 'eBay',
          shopId,
          priceCents,
          previousPriceCents: cents(item.marketingPrice?.originalPrice?.value),
          shippingCents: shipping ? cents(shipping.shippingCost?.value) : null,
          currency,
          // Une annonce active ne garantit pas le stock : la disponibilité reste « à vérifier » tant qu'elle n'est pas confirmée.
          availability: 'unknown',
          availabilityVerified: false,
          offerUrl: url,
          affiliateUrl: item.itemAffiliateWebUrl ?? null,
          sourceVerifiedAt: verifiedAt,
        })
        .onConflictDoUpdate({
          target: [offers.productId, offers.shopId],
          set: {
            priceCents: sql`excluded.price_cents`,
            previousPriceCents: sql`excluded.previous_price_cents`,
            shippingCents: sql`excluded.shipping_cents`,
            currency: sql`excluded.currency`,
            offerUrl: sql`excluded.offer_url`,
            affiliateUrl: sql`excluded.affiliate_url`,
            sourceVerifiedAt: verifiedAt,
            updatedAt: new Date(),
          },
        });
      saved.push({ productId: product!.id });
    }
    return saved;
  }

  private async productDtos(ids: string[], userId: string) {
    if (!ids.length) return [];
    const [rows, offerRows, favs] = await Promise.all([
      this.ctx.db.select().from(products).where(inArray(products.id, ids)),
      this.ctx.db.select().from(offers).where(inArray(offers.productId, ids)),
      this.ctx.db.select().from(shoppingFavorites).where(and(eq(shoppingFavorites.userId, userId), inArray(shoppingFavorites.productId, ids))),
    ]);
    const favSet = new Set(favs.map((f) => f.productId));
    const order = new Map(ids.map((id, i) => [id, i]));
    return rows
      .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
      .map((p) => ({
        id: p.id,
        title: p.title,
        brand: p.brand,
        category: p.category,
        color: p.color,
        imageUrl: p.imageUrl,
        productUrl: p.productUrl,
        currency: p.currency,
        minPriceCents: p.minPriceCents,
        offerCount: offerRows.filter((o) => o.productId === p.id).length,
        isFavorite: favSet.has(p.id),
        source: 'eBay',
        offers: offerRows
          .filter((o) => o.productId === p.id)
          .sort((a, b) => a.priceCents - b.priceCents)
          .map((o) => ({
            id: o.id,
            shopName: o.shopName,
            priceCents: o.priceCents,
            previousPriceCents: o.previousPriceCents,
            shippingCents: o.shippingCents,
            currency: o.currency,
            availability: o.availability,
            availabilityVerified: o.availabilityVerified,
            offerUrl: o.offerUrl,
            affiliateUrl: o.affiliateUrl,
            sourceVerifiedAt: o.sourceVerifiedAt,
          })),
      }));
  }

  async search(userId: string, params: SearchParams) {
    if (!(await this.ctx.settings.isEnabled('shopping'))) {
      throw serviceUnavailable('SHOPPING_DISABLED', 'Le shopping est désactivé pour le moment.');
    }
    const active = await this.activeSource();
    if (!active) {
      throw serviceUnavailable(
        'SHOPPING_UNAVAILABLE',
        'Aucune boutique n’est connectée : aucun produit ne peut être affiché. Configurez une source (eBay) dans l’administration.'
      );
    }
    const parts = [params.q.trim()];
    if (params.category) parts.push(categoryBySlug(params.category)?.label ?? params.category);
    if (params.color) parts.push(colorBySlug(params.color)?.label ?? params.color);
    if (params.brand) parts.push(params.brand);
    const query = parts.filter(Boolean).join(' ').slice(0, 100);
    if (query.length < 2) throw badRequest('QUERY_REQUIRED', 'Saisissez au moins deux caractères.');

    const client = new EbayClient(active.creds, this.ctx.fetchImpl as typeof fetch | undefined);
    let response;
    try {
      response = await client.search({
        q: query,
        limit: params.limit,
        offset: params.offset,
        minPrice: params.minPrice,
        maxPrice: params.maxPrice,
        currency: 'EUR',
        sort: params.sort,
      });
    } catch (err) {
      const message = err instanceof ProviderError ? err.message : 'La recherche a échoué.';
      await this.ctx.db
        .update(shoppingSources)
        .set({ status: 'error', lastError: message.slice(0, 500), updatedAt: new Date() })
        .where(eq(shoppingSources.id, active.row.id));
      throw serviceUnavailable('SHOPPING_SOURCE_ERROR', message);
    }

    const saved = await this.upsertItems(active.row.id, response.itemSummaries ?? []);
    await this.ctx.db
      .update(shoppingSources)
      .set({ status: 'connected', lastSyncedAt: new Date(), lastError: null, updatedAt: new Date() })
      .where(eq(shoppingSources.id, active.row.id));
    await this.ctx.db.insert(searchEvents).values({
      userId,
      kind: 'search',
      query,
      category: params.category ?? null,
      color: params.color ?? null,
      brand: params.brand ?? null,
    });
    return {
      query,
      total: response.total ?? saved.length,
      source: { name: active.row.name, kind: active.row.kind, marketplace: active.creds.marketplace, verifiedAt: new Date().toISOString() },
      products: await this.productDtos(saved.map((s) => s.productId), userId),
      notice: 'Prix et liens proviennent d’eBay et peuvent changer. La disponibilité doit être vérifiée sur le site du vendeur.',
    };
  }

  /** Recherche par photographie : la photo sert uniquement à déduire la requête ; elle n'est jamais envoyée à la boutique. */
  async searchByPhoto(userId: string, fileId: string, extra: Omit<SearchParams, 'q'>) {
    const { files } = await import('../../db/schema');
    const [file] = await this.ctx.db.select().from(files).where(and(eq(files.id, fileId), eq(files.ownerId, userId)));
    if (!file) throw notFound('FILE_NOT_FOUND', 'Photo introuvable.');
    const analysis = await analyzeGarment(await this.ctx.storage.get(file.storageKey), this.ctx.classifier);
    if (!analysis.type && !analysis.color) {
      throw badRequest('PHOTO_NOT_RECOGNIZED', 'Le vêtement n’a pas pu être reconnu sur la photo. Essayez une photo sur fond uni ou saisissez un texte.');
    }
    const q = [analysis.type ? (GARMENT_TYPE_LABELS[analysis.type] ?? analysis.type) : null, analysis.colorLabel].filter(Boolean).join(' ');
    const result = await this.search(userId, { ...extra, q });
    return { ...result, detected: { type: analysis.type, category: analysis.category, color: analysis.color, colorLabel: analysis.colorLabel, confidence: analysis.typeConfidence } };
  }

  async favorites(userId: string) {
    const rows = await this.ctx.db
      .select()
      .from(shoppingFavorites)
      .where(eq(shoppingFavorites.userId, userId))
      .orderBy(desc(shoppingFavorites.createdAt));
    return this.productDtos(rows.map((r) => r.productId), userId);
  }

  async addFavorite(userId: string, productId: string) {
    const [product] = await this.ctx.db.select().from(products).where(eq(products.id, productId));
    if (!product) throw notFound('PRODUCT_NOT_FOUND', 'Produit introuvable.');
    await this.ctx.db.insert(shoppingFavorites).values({ userId, productId }).onConflictDoNothing();
    return { ok: true };
  }

  async removeFavorite(userId: string, productId: string) {
    await this.ctx.db
      .delete(shoppingFavorites)
      .where(and(eq(shoppingFavorites.productId, productId), eq(shoppingFavorites.userId, userId)));
    return { ok: true };
  }

  async compare(userId: string, ids: string[]) {
    return this.productDtos(ids, userId);
  }
}
