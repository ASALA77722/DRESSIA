import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { shoppingSources } from '../src/db/schema';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const EBAY_ITEMS = [
  {
    itemId: 'v1|123|0',
    epid: 'EPID-ROBE-1',
    title: 'Robe rouge en coton',
    image: { imageUrl: 'https://i.ebayimg.com/images/g/robe.jpg' },
    itemWebUrl: 'https://www.ebay.fr/itm/123',
    price: { value: '39.90', currency: 'EUR' },
    marketingPrice: { originalPrice: { value: '49.90', currency: 'EUR' } },
    seller: { username: 'boutique_a', feedbackPercentage: '99.2', feedbackScore: 1200 },
    categories: [{ categoryId: '15724', categoryName: 'Robes' }],
    condition: 'New',
    buyingOptions: ['FIXED_PRICE'],
    shippingOptions: [{ shippingCost: { value: '4.50', currency: 'EUR' }, shippingCostType: 'FIXED' }],
  },
  {
    itemId: 'v1|456|0',
    title: 'Robe d’occasion',
    image: { imageUrl: 'https://i.ebayimg.com/images/g/robe2.jpg' },
    itemWebUrl: 'https://www.ebay.fr/itm/456',
    price: { value: '15.00', currency: 'EUR' },
    seller: { username: 'boutique_b' },
    categories: [{ categoryId: '15724', categoryName: 'Robes' }],
    condition: 'Used',
    buyingOptions: ['FIXED_PRICE'],
  },
];

describe('shopping', () => {
  let server: TestServer;
  let token: string;

  beforeAll(async () => {
    server = await createTestServer({ secrets: { ebayClientId: 'client-id', ebayClientSecret: 'client-secret', ebayMarketplace: 'EBAY_FR' } });
    ({ token } = await registerUser(server, 'shopping@exemple.fr'));
  });
  afterAll(async () => server.close());

  const auth = () => ({ authorization: `Bearer ${token}` });

  it('n’invente aucun produit quand aucune boutique n’est connectée', async () => {
    const sources = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/sources', headers: auth() });
    expect(sources.json().sources[0].configured).toBe(true);
    expect(sources.json().sources[0].isEnabled).toBe(false);

    const res = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/search?q=robe', headers: auth() });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('SHOPPING_UNAVAILABLE');
    expect(res.body).not.toContain('ebay.fr/itm');
  });

  it('renvoie uniquement les annonces réelles de la source connectée', async () => {
    await server.handle.db.update(shoppingSources).set({ isEnabled: true }).where(eq(shoppingSources.kind, 'ebay'));
    const calls: string[] = [];
    server.ctx.fetchImpl = async (url) => {
      calls.push(url);
      if (url.includes('/identity/v1/oauth2/token')) return json({ access_token: 'tok', expires_in: 7200 });
      if (url.includes('/buy/browse/v1/item_summary/search')) {
        const u = new URL(url);
        return json({ total: 2, limit: 24, offset: 0, itemSummaries: EBAY_ITEMS });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const res = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/search?q=robe&color=rouge&sort=price_asc', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.query).toBe('robe Rouge');
    expect(body.total).toBe(2);
    expect(body.source.kind).toBe('ebay');
    expect(body.notice).toContain('eBay');
    expect(body.products).toHaveLength(2);

    const [first, second] = body.products;
    expect(first.title).toBe('Robe rouge en coton');
    expect(first.category).toBe('robes');
    expect(first.color).toBe('rouge');
    expect(first.minPriceCents).toBe(3990);
    expect(first.offers[0].shopName).toBe('eBay — boutique_a');
    expect(first.offers[0].priceCents).toBe(3990);
    expect(first.offers[0].previousPriceCents).toBe(4990);
    expect(first.offers[0].shippingCents).toBe(450);
    expect(first.offers[0].offerUrl).toBe('https://www.ebay.fr/itm/123');
    // La disponibilité n'est pas inventée : elle reste « à vérifier ».
    expect(first.offers[0].availability).toBe('unknown');
    expect(first.offers[0].availabilityVerified).toBe(false);
    expect(second.offers[0].shippingCents).toBeNull();

    const searchCall = new URL(calls.find((c) => c.includes('item_summary/search'))!);
    expect(searchCall.searchParams.get('q')).toBe('robe Rouge');
    expect(searchCall.searchParams.get('sort')).toBe('price');
    expect(calls.filter((c) => c.includes('/oauth2/token'))).toHaveLength(1);

    const favorite = await server.app.inject({ method: 'POST', url: `/api/v1/shopping/favorites/${first.id}`, headers: auth() });
    expect(favorite.statusCode).toBe(200);
    const favorites = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/favorites', headers: auth() });
    expect(favorites.json().products).toHaveLength(1);
    expect(favorites.json().products[0].isFavorite).toBe(true);

    const compare = await server.app.inject({ method: 'GET', url: `/api/v1/shopping/compare?ids=${first.id},${second.id}`, headers: auth() });
    expect(compare.json().products.map((p: { id: string }) => p.id).sort()).toEqual([first.id, second.id].sort());

    const removed = await server.app.inject({ method: 'DELETE', url: `/api/v1/shopping/favorites/${first.id}`, headers: auth() });
    expect(removed.statusCode).toBe(200);
    const after = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/favorites', headers: auth() });
    expect(after.json().products).toHaveLength(0);
  });

  it('applique les filtres de prix et signale les erreurs de la source', async () => {
    let lastUrl = '';
    server.ctx.fetchImpl = async (url) => {
      if (url.includes('/identity/v1/oauth2/token')) return json({ access_token: 'tok', expires_in: 7200 });
      lastUrl = url;
      return json({ total: 0, itemSummaries: [] });
    };
    const res = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/search?q=veste&minPrice=20&maxPrice=80', headers: auth() });
    expect(res.statusCode).toBe(200);
    expect(res.json().products).toEqual([]);
    const params = new URL(lastUrl).searchParams;
    expect(params.get('filter')).toBe('price:[20..80],priceCurrency:EUR');

    server.ctx.fetchImpl = async (url) => {
      if (url.includes('/identity/v1/oauth2/token')) return json({ access_token: 'tok', expires_in: 7200 });
      return json({ errors: [{ message: 'boom' }] }, 500);
    };
    const failed = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/search?q=veste', headers: auth() });
    expect(failed.statusCode).toBe(503);
    expect(failed.json().error.code).toBe('SHOPPING_SOURCE_ERROR');
    const sources = await server.app.inject({ method: 'GET', url: '/api/v1/shopping/sources', headers: auth() });
    expect(sources.json().sources[0].status).toBe('error');
    expect(sources.json().sources[0].lastError).toContain('500');
  });

  it('recherche par photo à partir de la couleur détectée', async () => {
    const file = await uploadFile(server, token, 'garment', await solidImage('#C0392B'));
    server.ctx.fetchImpl = async (url) => {
      if (url.includes('/identity/v1/oauth2/token')) return json({ access_token: 'tok', expires_in: 7200 });
      return json({ total: 1, itemSummaries: [EBAY_ITEMS[0]] });
    };
    const res = await server.app.inject({ method: 'POST', url: '/api/v1/shopping/search/photo', headers: auth(), payload: { fileId: file.id } });
    expect(res.statusCode).toBe(200);
    expect(res.json().detected.color).toBe('rouge');
    expect(res.json().query).toContain('Rouge');
    expect(res.json().products).toHaveLength(1);
  });
});
