import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

describe('dressing et tenues', () => {
  let server: TestServer;
  let token: string;

  beforeAll(async () => {
    server = await createTestServer();
    ({ token } = await registerUser(server, 'dressing@exemple.fr'));
  });
  afterAll(async () => server.close());

  const auth = () => ({ authorization: `Bearer ${token}` });

  async function addGarment(category: string, color: string, name: string, hex: string, extra: Record<string, unknown> = {}) {
    const file = await uploadFile(server, token, 'garment', await solidImage(hex));
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth(),
      payload: { fileId: file.id, category, color, name, ...extra },
    });
    return { res, file };
  }

  it('analyse la couleur sans modèle et ne devine pas la catégorie', async () => {
    const file = await uploadFile(server, token, 'garment', await solidImage('#C0392B'));
    const res = await server.app.inject({ method: 'POST', url: '/api/v1/wardrobe/garments/analyze', headers: auth(), payload: { fileId: file.id } });
    expect(res.statusCode).toBe(200);
    const { analysis, classifierAvailable, message } = res.json();
    expect(classifierAvailable).toBe(false);
    expect(analysis.type).toBeNull();
    expect(analysis.category).toBeNull();
    expect(analysis.color).toBe('rouge');
    expect(message).toContain('catégorie');
  });

  it('exige une catégorie quand la détection est indisponible', async () => {
    const file = await uploadFile(server, token, 'garment', await solidImage('#2F6FB5'));
    const res = await server.app.inject({ method: 'POST', url: '/api/v1/wardrobe/garments', headers: auth(), payload: { fileId: file.id } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('CATEGORY_REQUIRED');
    expect(res.json().error.details.detection.color).toBe('bleu');
  });

  it('ajoute, liste, modifie, favorite et supprime un vêtement', async () => {
    const { res } = await addGarment('t-shirts', 'blanc', 'T-shirt blanc', '#F5F4F0', { brand: 'Marque', priceCents: 1990, occasions: ['quotidien'] });
    expect(res.statusCode).toBe(201);
    const garment = res.json().garment;
    expect(garment.name).toBe('T-shirt blanc');
    expect(garment.slot).toBe('top');
    expect(garment.signedUrl).toContain('/api/v1/files/');

    const list = await server.app.inject({ method: 'GET', url: '/api/v1/wardrobe/garments?category=t-shirts', headers: auth() });
    expect(list.json().garments).toHaveLength(1);

    const patched = await server.app.inject({
      method: 'PATCH',
      url: `/api/v1/wardrobe/garments/${garment.id}`,
      headers: auth(),
      payload: { isFavorite: true, notes: 'Mon préféré' },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().garment.isFavorite).toBe(true);

    const favs = await server.app.inject({ method: 'GET', url: '/api/v1/wardrobe/garments?favorite=true', headers: auth() });
    expect(favs.json().garments).toHaveLength(1);

    const worn = await server.app.inject({ method: 'POST', url: `/api/v1/wardrobe/garments/${garment.id}/worn`, headers: auth() });
    expect(worn.json().garment.wearCount).toBe(1);

    const unknownCategory = await server.app.inject({
      method: 'PATCH',
      url: `/api/v1/wardrobe/garments/${garment.id}`,
      headers: auth(),
      payload: { category: 'licorne' },
    });
    expect(unknownCategory.statusCode).toBe(400);

    const removed = await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/garments/${garment.id}`, headers: auth() });
    expect(removed.statusCode).toBe(200);
    const after = await server.app.inject({ method: 'GET', url: '/api/v1/wardrobe/garments', headers: auth() });
    expect(after.json().garments).toHaveLength(0);
  });

  it('gère les catégories personnalisées', async () => {
    const created = await server.app.inject({ method: 'POST', url: '/api/v1/wardrobe/categories', headers: auth(), payload: { name: 'Tenues de ski' } });
    expect(created.statusCode).toBe(201);
    expect(created.json().category.slug).toBe('tenues-de-ski');

    // Un doublon (même nom) ou une catégorie de base existante est refusé proprement (409, pas 500).
    const duplicate = await server.app.inject({ method: 'POST', url: '/api/v1/wardrobe/categories', headers: auth(), payload: { name: 'tenues de ski' } });
    expect(duplicate.statusCode).toBe(409);
    const system = await server.app.inject({ method: 'POST', url: '/api/v1/wardrobe/categories', headers: auth(), payload: { name: 'Robes' } });
    expect(system.statusCode).toBe(409);

    const { res } = await addGarment('tenues-de-ski', 'rouge', 'Veste de ski', '#C0392B');
    expect(res.statusCode).toBe(201);

    const inUse = await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/categories/${created.json().category.id}`, headers: auth() });
    expect(inUse.statusCode).toBe(409);

    await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/garments/${res.json().garment.id}`, headers: auth() });
    const deleted = await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/categories/${created.json().category.id}`, headers: auth() });
    expect(deleted.statusCode).toBe(200);
  });

  it('compose des tenues, suggère et enregistre', async () => {
    const top = (await addGarment('chemises', 'bleu', 'Chemise bleue', '#2F6FB5', { occasions: ['travail'] })).res.json().garment;
    const bottom = (await addGarment('pantalons', 'noir', 'Pantalon noir', '#161616', { occasions: ['travail'] })).res.json().garment;
    const shoes = (await addGarment('chaussures', 'blanc', 'Baskets blanches', '#F5F4F0')).res.json().garment;

    const outfit = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/outfits',
      headers: auth(),
      payload: { name: 'Tenue de travail', garmentIds: [top.id, bottom.id, shoes.id], occasion: 'travail' },
    });
    expect(outfit.statusCode).toBe(201);
    expect(outfit.json().outfit.items).toHaveLength(3);
    expect(outfit.json().outfit.items.map((i: { slot: string }) => i.slot).sort()).toEqual(['bottom', 'shoes', 'top']);

    const foreign = await registerUser(server, 'autre@exemple.fr');
    const stolen = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/outfits',
      headers: { authorization: `Bearer ${foreign.token}` },
      payload: { name: 'Vol', garmentIds: [top.id] },
    });
    expect(stolen.statusCode).toBe(400);

    const suggest = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/outfits/suggest',
      headers: auth(),
      payload: { occasion: 'travail', count: 2 },
    });
    expect(suggest.statusCode).toBe(200);
    expect(suggest.json().engine).toBe('rules');
    expect(suggest.json().proposals.length).toBeGreaterThan(0);
    const proposal = suggest.json().proposals[0];
    expect(proposal.garmentIds).toContain(top.id);
    expect(proposal.explanation).toContain('Chemise bleue');

    const saved = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/outfits',
      headers: auth(),
      payload: { name: proposal.title, garmentIds: proposal.garmentIds, source: 'suggestion', explanation: proposal.explanation },
    });
    expect(saved.statusCode).toBe(201);

    const list = await server.app.inject({ method: 'GET', url: '/api/v1/wardrobe/outfits', headers: auth() });
    expect(list.json().outfits.length).toBe(2);

    const removed = await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/outfits/${outfit.json().outfit.id}`, headers: auth() });
    expect(removed.statusCode).toBe(200);

    // La suppression d'un vêtement retire aussi ses tenues (cascade).
    await server.app.inject({ method: 'DELETE', url: `/api/v1/wardrobe/garments/${shoes.id}`, headers: auth() });
    const after = await server.app.inject({ method: 'GET', url: '/api/v1/wardrobe/outfits', headers: auth() });
    expect(after.json().outfits.every((o: { items: unknown[] }) => o.items.length >= 2)).toBe(true);
  });

  it('agrège l’accueil : suggestions, recommandations, derniers essayages', async () => {
    const home = await server.app.inject({ method: 'GET', url: '/api/v1/home', headers: auth() });
    expect(home.statusCode).toBe(200);
    const body = home.json();
    expect(body.counts.garments).toBeGreaterThanOrEqual(2);
    expect(body.quickActions.tryon.available).toBe(false);
    expect(body.quickActions.wardrobe.available).toBe(true);
    expect(body.suggestions.proposals.length).toBeGreaterThan(0);
    expect(body.recommendations.enabled).toBe(true);
    expect(Array.isArray(body.recommendations.items)).toBe(true);
    expect(body.recentTryons).toEqual([]);
    expect(body.quota.limit).toBe(3);

    // Désactivation des recommandations par l'utilisateur.
    await server.app.inject({ method: 'PUT', url: '/api/v1/profile/preferences', headers: auth(), payload: { personalizationEnabled: false } });
    const off = await server.app.inject({ method: 'GET', url: '/api/v1/home', headers: auth() });
    expect(off.json().recommendations.enabled).toBe(false);
    expect(off.json().recommendations.items).toEqual([]);
  });
});
