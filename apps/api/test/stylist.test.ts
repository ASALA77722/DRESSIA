import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { desc, eq } from 'drizzle-orm';
import { aiUsageLogs } from '../src/db/schema';
import { textCallCost } from '../src/modules/stylist/pricing';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('styliste', () => {
  let server: TestServer;
  let token: string;
  let topId: string;
  let bottomId: string;
  let shoesId: string;

  beforeAll(async () => {
    server = await createTestServer();
    ({ token } = await registerUser(server, 'styliste@exemple.fr'));
    const auth = { authorization: `Bearer ${token}` };
    const add = async (category: string, color: string, name: string, hex: string) => {
      const file = await uploadFile(server, token, 'garment', await solidImage(hex));
      const res = await server.app.inject({
        method: 'POST',
        url: '/api/v1/wardrobe/garments',
        headers: auth,
        payload: { fileId: file.id, category, color, name, occasions: ['travail', 'quotidien'] },
      });
      return res.json().garment.id as string;
    };
    topId = await add('chemises', 'bleu', 'Chemise bleue', '#2F6FB5');
    bottomId = await add('pantalons', 'noir', 'Pantalon noir', '#161616');
    shoesId = await add('chaussures', 'blanc', 'Baskets blanches', '#F5F4F0');
  });
  afterAll(async () => server.close());

  const auth = () => ({ authorization: `Bearer ${token}` });

  it('répond avec le moteur à règles quand aucun modèle n’est configuré', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Que mettre pour aller au travail ?' },
    });
    expect(res.statusCode).toBe(201);
    const { message, engine } = res.json();
    expect(engine).toBe('rules');
    expect(message.role).toBe('assistant');
    expect(message.content).toContain('sans IA générative');
    expect(message.proposals.length).toBeGreaterThan(0);
    const ids = message.proposals[0].garmentIds as string[];
    expect(ids.every((id) => [topId, bottomId, shoesId].includes(id))).toBe(true);
    expect(message.proposals[0].garments.length).toBe(ids.length);
  });

  it('suggère des chaussures pour un vêtement cité', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Quelles chaussures avec mon pantalon noir ?' },
    });
    expect(res.statusCode).toBe(201);
    const proposal = res.json().message.proposals[0];
    expect(proposal.garmentIds).toContain(bottomId);
    expect(proposal.garmentIds).toContain(shoesId);
  });

  it('enregistre une proposition comme tenue', async () => {
    const reply = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Une tenue pour le quotidien' },
    });
    const { message } = reply.json();
    const saved = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/proposals/save',
      headers: auth(),
      payload: { messageId: message.id, index: 0, name: 'Ma tenue du jour' },
    });
    expect(saved.statusCode).toBe(201);
    expect(saved.json().outfit.source).toBe('stylist');
    expect(saved.json().outfit.items.length).toBeGreaterThanOrEqual(2);
  });

  it('utilise un modèle de langage configuré et écarte les vêtements inventés', async () => {
    await server.ctx.providers.save(
      'llm',
      'openai-compatible',
      { isEnabled: true, secret: 'test-key', config: { baseUrl: 'https://llm.test/v1', model: 'test-model' } },
      null
    );
    let prompt = '';
    server.ctx.fetchImpl = async (url, init) => {
      expect(url).toBe('https://llm.test/v1/chat/completions');
      prompt = String(init?.body ?? '');
      return json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                reply: 'Voici une tenue sobre.',
                proposals: [
                  { title: 'Sobre', garmentIds: [topId, bottomId, '00000000-0000-4000-8000-000000000000'], explanation: 'Bleu et noir.' },
                  { title: 'Inventée', garmentIds: ['11111111-1111-4111-8111-111111111111'], explanation: 'N’existe pas.' },
                ],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 120, completion_tokens: 45 },
      });
    };
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Propose-moi une tenue' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().engine).toBe('llm');
    const proposals = res.json().message.proposals;
    expect(proposals).toHaveLength(1);
    expect(proposals[0].garmentIds).toEqual([topId, bottomId]);
    expect(res.json().message.engine).toBe('llm:test-model');
    // Seules des métadonnées sont envoyées : aucune photo ni donnée sensible.
    expect(prompt).toContain('Chemise bleue');
    expect(prompt).not.toContain('base64');
    expect(prompt).toContain('Ne déduis aucune caractéristique sensible');
  });

  it('appelle Gemini 4 Hydrogen avec un niveau de réflexion bas et calcule le coût à partir des jetons', async () => {
    await server.ctx.providers.save('llm', 'openai-compatible', { isEnabled: false }, null);
    await server.ctx.providers.save('llm', 'gemini', { isEnabled: true, secret: 'test-key', config: { model: 'gemini-4-hydrogen' } }, null);
    let body: Record<string, unknown> = {};
    let apiKey = '';
    server.ctx.fetchImpl = async (url, init) => {
      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent');
      body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      apiKey = (init?.headers as Record<string, string>)['x-goog-api-key'] ?? '';
      return json({
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    reply: 'Voici une tenue sobre.',
                    proposals: [{ title: 'Sobre', garmentIds: [topId, bottomId], explanation: 'Bleu et noir.' }],
                  }),
                },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 1000, candidatesTokenCount: 200, thoughtsTokenCount: 150, cachedContentTokenCount: 400 },
      });
    };
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Une tenue pour le travail' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().engine).toBe('llm');
    expect(res.json().message.engine).toBe('llm:gemini-4-hydrogen');
    expect(apiKey).toBe('test-key');
    // La température n'est pas envoyée (Gemini 4 l'ignore) ; la réflexion est réglée sur « low » ;
    // la limite de jetons laisse de la place à la réflexion et à la réponse.
    expect(body.generationConfig).toEqual({
      maxOutputTokens: 8192,
      responseMimeType: 'application/json',
      thinkingConfig: { thinkingLevel: 'low' },
    });
    expect(body).not.toHaveProperty('temperature');
    expect(JSON.stringify(body)).not.toContain('base64');

    const [log] = await server.handle.db
      .select()
      .from(aiUsageLogs)
      .where(eq(aiUsageLogs.kind, 'stylist'))
      .orderBy(desc(aiUsageLogs.createdAt))
      .limit(1);
    expect(log!.model).toBe('gemini-4-hydrogen');
    expect(log!.tokensIn).toBe(1000);
    expect(log!.tokensOut).toBe(200);
    // (600 jetons × 1,50 + 400 en cache × 0,075 + 350 jetons de sortie et de réflexion × 7,50) / million = 0,003555 USD.
    expect(log!.costCents).toBeCloseTo(0.3555, 6);
    // Majorant : un projet en palier gratuit ne paie rien, l'API ne dit pas quel palier utilise la clé.
    expect(log!.costCertain).toBe(false);
    expect(log!.costBasis).toContain('Gemini 4 Hydrogen');
    expect(log!.costBasis).toContain('palier gratuit');
  });

  it('retombe sur les règles si le modèle échoue', async () => {
    server.ctx.fetchImpl = async () => json({ error: { message: 'indisponible' } }, 500);
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/stylist/messages',
      headers: auth(),
      payload: { content: 'Une tenue pour sortir' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().engine).toBe('rules');
    expect(res.json().message.proposals.length).toBeGreaterThan(0);
    const [log] = await server.handle.db
      .select()
      .from(aiUsageLogs)
      .where(eq(aiUsageLogs.kind, 'stylist'))
      .orderBy(desc(aiUsageLogs.createdAt))
      .limit(1);
    expect(log!.status).toBe('failed');
    expect(log!.costCents).toBe(0);
    // Une erreur serveur a pu être facturée sans que l'on puisse le vérifier.
    expect(log!.costCertain).toBe(false);
  });

  it('calcule le coût d’un appel de texte, ou renvoie le coût de référence', () => {
    const hydrogen = textCallCost('gemini', 'gemini-4-hydrogen', { tokensIn: 1000, tokensOut: 200, reasoningTokens: 150, cachedTokensIn: 400 }, { cents: 0, basis: 'aucun coût de référence' });
    expect(hydrogen.usd).toBeCloseTo(0.003555, 9);
    expect(hydrogen.certain).toBe(false);
    // Sans jetons renvoyés, ou pour un modèle au tarif non vérifié : coût de référence, non vérifié.
    const noUsage = textCallCost('gemini', 'gemini-4-hydrogen', {}, { cents: 5, basis: 'coût forcé par l’administrateur' });
    expect(noUsage.usd).toBe(0.05);
    expect(noUsage.basis).toContain('coût forcé');
    const unknown = textCallCost('openai-compatible', 'test-model', { tokensIn: 10, tokensOut: 5 }, { cents: 0, basis: 'aucun coût de référence' });
    expect(unknown.usd).toBe(0);
    expect(unknown.basis).toContain('non vérifié');
    // Le cache ne peut pas dépasser l'entrée, et les jetons de réflexion sont facturés en sortie.
    const capped = textCallCost('gemini', 'gemini-4-hydrogen', { tokensIn: 100, tokensOut: 0, cachedTokensIn: 500 }, { cents: 0, basis: '' });
    expect(capped.usd).toBeCloseTo((100 * 0.075) / 1e6, 12);
  });

  it('conserve puis efface l’historique', async () => {
    const history = await server.app.inject({ method: 'GET', url: '/api/v1/stylist/messages', headers: auth() });
    expect(history.statusCode).toBe(200);
    expect(history.json().messages.length).toBeGreaterThanOrEqual(8);
    expect(history.json().llmAvailable).toBe(true);

    const cleared = await server.app.inject({ method: 'DELETE', url: '/api/v1/stylist/messages', headers: auth() });
    expect(cleared.statusCode).toBe(200);
    const after = await server.app.inject({ method: 'GET', url: '/api/v1/stylist/messages', headers: auth() });
    expect(after.json().messages).toHaveLength(0);
  });
});
