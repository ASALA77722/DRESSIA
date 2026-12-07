import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { users } from '../src/db/schema';
import { TryOnService } from '../src/modules/tryon/service';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const FASHN_KEY = 'fashn-test-key-0123456789abcdef';
const GEMINI_KEY = 'gemini-test-key-0123456789abcdef';

describe('essayage virtuel et crédits', () => {
  let server: TestServer;
  let token: string;
  let userId: string;
  let personFileId: string;
  let topId: string;
  let bottomId: string;
  let shoesId: string;
  let resultImage: Buffer;

  beforeAll(async () => {
    server = await createTestServer();
    ({ token, userId } = await registerUser(server, 'essayage@exemple.fr'));
    const person = await uploadFile(server, token, 'person', await solidImage('#D9B99B', 300, 600));
    personFileId = person.id;
    topId = await addGarment('t-shirts', 'bleu', 'T-shirt bleu', '#2F6FB5');
    bottomId = await addGarment('pantalons', 'noir', 'Pantalon noir', '#161616');
    shoesId = await addGarment('chaussures', 'blanc', 'Baskets blanches', '#F5F4F0');
    resultImage = await solidImage('#7A4B2A');
  });
  afterAll(async () => server.close());

  // Un test qui échoue ne doit pas laisser une politique de routage qui fausse les suivants.
  beforeEach(async () => {
    await server.ctx.settings.set('tryon_routing', { multiGarment: null, fallbacks: [] });
  });

  const auth = () => ({ authorization: `Bearer ${token}` });

  async function addGarment(category: string, color: string, name: string, hex: string, owner = token): Promise<string> {
    const file = await uploadFile(server, owner, 'garment', await solidImage(hex));
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: { authorization: `Bearer ${owner}` },
      payload: { fileId: file.id, category, color, name },
    });
    return res.json().garment.id as string;
  }

  async function waitForJob(id: string, owner = token): Promise<Record<string, unknown>> {
    for (let i = 0; i < 400; i++) {
      const res = await server.app.inject({ method: 'GET', url: `/api/v1/tryon/${id}`, headers: { authorization: `Bearer ${owner}` } });
      const job = res.json().job as Record<string, unknown>;
      if (job.status === 'succeeded' || job.status === 'failed') return job;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Le travail ne se termine pas.');
  }

  const enable = (provider: string, secret: string, config: Record<string, unknown> = {}) =>
    server.ctx.providers.save('tryon', provider, { isEnabled: true, secret, config: { pollIntervalMs: 1, statusMinIntervalMs: 0, ...config } }, null);

  const disable = (provider: string) => server.ctx.providers.save('tryon', provider, { isEnabled: false }, null);

  const routing = (multiGarment: string | null, fallbacks: string[] = []) =>
    server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/routing', headers: auth(), payload: { multiGarment, fallbacks } });

  /** Faux FASHN : `onRun` permet de répondre autrement qu'en acceptant la requête. */
  function fashnMock(opts: { credits?: number; onRun?: (body: { model_name?: string }) => Response | null } = {}) {
    let runs = 0;
    const fn = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url.endsWith('/v1/run')) {
        runs += 1;
        const custom = opts.onRun?.(JSON.parse(String(init?.body)) as { model_name?: string });
        if (custom) return custom;
        return json({ id: `job-${runs}` });
      }
      if (url.includes('/v1/status/')) {
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${resultImage.toString('base64')}`] }, 200, {
          'x-fashn-credits-used': String(opts.credits ?? 1),
        });
      }
      throw new Error(`URL inattendue : ${url}`);
    };
    return fn;
  }

  it('annonce honnêtement l’indisponibilité sans fournisseur', async () => {
    const status = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: auth() });
    expect(status.json().available).toBe(false);
    expect(status.json().spendLocked).toBe(true);
    expect(status.json().message).toContain('Aucun fournisseur');

    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('TRYON_UNAVAILABLE');
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(0);
    expect(credits.json().held).toBe(0);
  });

  it('verrou de dépense : aucun appel fournisseur tant qu’il est actif', async () => {
    await enable('fashn', FASHN_KEY);
    let calls = 0;
    server.ctx.fetchImpl = async () => {
      calls += 1;
      throw new Error('Aucun appel ne doit partir.');
    };

    const status = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: auth() });
    expect(status.json().spendLocked).toBe(true);
    expect(status.json().available).toBe(false);
    expect(status.json().message).toContain('verrou');

    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('TRYON_SPEND_LOCKED');
    expect(calls).toBe(0);
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(0);
    expect(credits.json().held).toBe(0);
  });

  it('déverrouillage réservé à l’administration et journalisé', async () => {
    const denied = await server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/spend-lock', headers: auth(), payload: { locked: false } });
    expect(denied.statusCode).toBe(403);

    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, userId));
    const unlocked = await server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/spend-lock', headers: auth(), payload: { locked: false } });
    expect(unlocked.statusCode).toBe(200);
    expect(unlocked.json().spendLocked).toBe(false);

    const audit = await server.app.inject({ method: 'GET', url: '/api/v1/admin/audit', headers: auth() });
    expect((audit.json().audit as Array<{ action: string }>).map((a) => a.action)).toContain('admin.tryon.spend_lock.off');

    const status = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: auth() });
    expect(status.json().available).toBe(true);
    expect(status.json().spendLocked).toBe(false);
  });

  it('valide les entrées (emplacements en double, vêtements inconnus)', async () => {
    server.ctx.fetchImpl = async () => json({ error: 'ne doit pas être appelé' }, 500);
    const otherTopId = await addGarment('chemises', 'blanc', 'Chemise blanche', '#F5F4F0');
    const duplicate = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, otherTopId], confirm: true },
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json().error.code).toBe('DUPLICATE_SLOT');

    const unknown = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: ['00000000-0000-4000-8000-000000000000'], confirm: true },
    });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe('UNKNOWN_GARMENT');
  });

  it('enchaîne deux vêtements, débite le quota et enregistre le résultat', async () => {
    let statusCalls = 0;
    const requests: string[] = [];
    server.ctx.fetchImpl = async (url) => {
      requests.push(url);
      if (url.endsWith('/v1/run')) return json({ id: `job-${requests.length}` });
      if (url.includes('/v1/status/')) {
        statusCalls += 1;
        if (statusCalls % 2 === 1) return json({ status: 'processing' });
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${resultImage.toString('base64')}`] }, 200, { 'x-fashn-credits-used': '1' });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, bottomId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('succeeded');
    expect(job.generations).toBe(2);
    expect(job.usedFreeQuota).toBe(true);
    expect(job.creditsCharged).toBe(0);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(2);
    // Une tenue de deux pièces = deux appels = 2 × 0,075 USD = 15 centimes.
    expect(steps.map((s) => s.costCents)).toEqual([7.5, 7.5]);
    expect(steps.every((s) => s.costCertain === true && s.credits === 1)).toBe(true);
    expect(requests.filter((u) => u.endsWith('/v1/run'))).toHaveLength(2);

    const image = await server.app.inject({ method: 'GET', url: job.resultUrl as string });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toContain('image/jpeg');

    const quota = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: auth() });
    expect(quota.json().used).toBe(2);
    expect(quota.json().remaining).toBe(1);

    // Une reprise du même travail ne doit jamais débiter une seconde fois.
    await new TryOnService(server.ctx).runJob(job.id as string);
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(0);
  });

  it('ne débite aucun crédit si la génération échoue', async () => {
    await server.ctx.settings.set('free_monthly_generations', 0);
    await server.ctx.ledger.grant(userId, 5, 'admin', 'test:grant:5', { description: 'Test' });

    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'fail-1' });
      if (url.includes('/v1/status/')) return json({ status: 'failed', error: { name: 'PoseError', message: 'No pose detected' } });
      throw new Error(`URL inattendue : ${url}`);
    };
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PoseError');
    expect(String(job.errorMessage)).toContain('Aucun crédit');
    expect(job.creditsCharged).toBe(0);
    // FASHN ne facture pas une prédiction échouée : coût nul et certain.
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCents).toBe(0);
    expect(steps[0]!.costCertain).toBe(true);

    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(5);
    expect(credits.json().held).toBe(0);
    expect(credits.json().available).toBe(5);
  });

  it('débite les crédits après une réussite et refuse un solde insuffisant', async () => {
    server.ctx.fetchImpl = fashnMock();
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, bottomId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('succeeded');
    expect(job.creditsCharged).toBe(2);

    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(3);
    expect(credits.json().history[0].reason).toBe('tryon');
    expect(credits.json().history[0].delta).toBe(-2);

    await server.ctx.ledger.debit(userId, 3, 'admin', 'test:debit:3');
    const broke = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(broke.statusCode).toBe(402);
    expect(broke.json().error.code).toBe('INSUFFICIENT_CREDITS');

    const retry = await server.app.inject({ method: 'POST', url: `/api/v1/tryon/${job.id}/retry`, headers: auth(), payload: { confirm: true } });
    expect(retry.statusCode).toBe(402);
  });

  it('applique la clé d’idempotence du registre des crédits', async () => {
    const first = await server.ctx.ledger.grant(userId, 4, 'admin', 'test:idem', { description: 'Une seule fois' });
    const second = await server.ctx.ledger.grant(userId, 4, 'admin', 'test:idem', { description: 'Une seule fois' });
    expect(second.id).toBe(first.id);
    expect((await server.ctx.ledger.balance(userId)).balance).toBe(4);
  });

  it('remet le quota à zéro et relance un essai échoué', async () => {
    await server.ctx.settings.set('free_monthly_generations', 3);
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'retry-1' });
      if (url.includes('/v1/status/')) return json({ status: 'failed', error: { name: 'GenerationError', message: 'Image refusée' } });
      throw new Error(`URL inattendue : ${url}`);
    };
    const first = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [bottomId], confirm: true },
    });
    const failed = await waitForJob(first.json().job.id);
    expect(failed.status).toBe('failed');

    const again = await server.app.inject({ method: 'POST', url: `/api/v1/tryon/${failed.id}/retry`, headers: auth(), payload: { confirm: true } });
    expect(again.statusCode).toBe(202);
    expect(again.json().job.id).not.toBe(failed.id);
    const retried = await waitForJob(again.json().job.id);
    expect(retried.status).toBe('failed');
    expect((await server.ctx.ledger.balance(userId)).balance).toBe(4);
  });

  it('plafonne la dépense mensuelle des essayages gratuits', async () => {
    const other = await registerUser(server, 'budget@exemple.fr');
    const otherAuth = { authorization: `Bearer ${other.token}` };
    const person = await uploadFile(server, other.token, 'person', await solidImage('#D9B99B', 300, 600));
    const garmentId = await addGarment('t-shirts', 'bleu', 'T-shirt', '#2F6FB5', other.token);
    const payload = { personFileId: person.id, garmentIds: [garmentId], confirm: true };

    server.ctx.fetchImpl = fashnMock();

    // Budget mensuel de 1 centime : un essayage estimé à 7,5 centimes est refusé, sans débit.
    await server.ctx.settings.set('free_monthly_budget_cents', 1);
    const blocked = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('FREE_BUDGET_EXHAUSTED');
    expect((await server.ctx.ledger.balance(other.userId)).balance).toBe(0);

    // Budget rétabli : l'essayage passe sur le quota gratuit.
    await server.ctx.settings.set('free_monthly_budget_cents', 5000);
    const allowed = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(allowed.statusCode).toBe(202);
    const job = await waitForJob(allowed.json().job.id, other.token);
    expect(job.status).toBe('succeeded');
    expect(job.usedFreeQuota).toBe(true);

    // Budget de 8 centimes, déjà consommé par l'essayage précédent (7,5) : le suivant est refusé.
    await server.ctx.settings.set('free_monthly_budget_cents', 8);
    const again = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(again.statusCode).toBe(503);
    expect(again.json().error.code).toBe('FREE_BUDGET_EXHAUSTED');

    await server.ctx.settings.set('free_monthly_budget_cents', 5000);
  });

  it('coût réel : les crédits renvoyés par FASHN font foi', async () => {
    const other = await registerUser(server, 'cout@exemple.fr');
    const otherAuth = { authorization: `Bearer ${other.token}` };
    const person = await uploadFile(server, other.token, 'person', await solidImage('#D9B99B', 300, 600));
    const top = await addGarment('t-shirts', 'bleu', 'T-shirt', '#2F6FB5', other.token);
    const bottom = await addGarment('pantalons', 'noir', 'Pantalon', '#161616', other.token);

    // FASHN annonce 2 crédits consommés par appel (en-tête x-fashn-credits-used) : 2 × 0,075 = 0,150 USD par appel.
    server.ctx.fetchImpl = fashnMock({ credits: 2 });
    const before = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: otherAuth,
      payload: { personFileId: person.id, garmentIds: [top, bottom], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id, other.token);
    expect(job.status).toBe('succeeded');
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps.map((s) => s.costCents)).toEqual([15, 15]);
    expect(steps.map((s) => s.credits)).toEqual([2, 2]);
    expect(String(steps[0]!.costBasis)).toContain('x-fashn-credits-used');

    const metrics = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    // Deux appels à 0,150 USD : 30 centimes de plus que l'état précédent, aucun coût incertain.
    expect(metrics.json().tryon.cost.actualCents).toBeCloseTo(before.json().tryon.cost.actualCents + 30, 4);
    expect(metrics.json().tryon.cost.uncertainCents).toBe(before.json().tryon.cost.uncertainCents);
  });

  it('un seul appel pour plusieurs vêtements avec un fournisseur multi-vêtements', async () => {
    await enable('gemini', GEMINI_KEY);
    expect((await routing('gemini')).statusCode).toBe(200);

    const thought = await solidImage('#FF0000');
    const final = await solidImage('#00FF00');
    let calls = 0;
    let imageCount = 0;
    server.ctx.fetchImpl = async (url, init) => {
      calls += 1;
      expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-nano-banana-2.1:generateContent');
      expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe(GEMINI_KEY);
      const body = JSON.parse(String(init?.body)) as { contents: Array<{ parts: Array<{ inlineData?: unknown }> }> };
      imageCount = body.contents[0]!.parts.filter((p) => p.inlineData).length;
      return json({
        candidates: [
          {
            content: {
              parts: [
                { thought: true, inlineData: { mimeType: 'image/png', data: thought.toString('base64') } },
                { inlineData: { mimeType: 'image/png', data: final.toString('base64') } },
              ],
            },
            finishReason: 'STOP',
          },
        ],
        usageMetadata: { promptTokenCount: 4000, candidatesTokenCount: 1300, thoughtsTokenCount: 0, candidatesTokensDetails: [{ modality: 'IMAGE', tokenCount: 1120 }] },
      });
    };

    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, bottomId, shoesId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('succeeded');
    expect(job.provider).toBe('gemini');
    expect(job.generations).toBe(1);
    expect(calls).toBe(1);
    // Une photo de la personne + trois vêtements dans la même requête.
    expect(imageCount).toBe(4);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(1);
    // Nano Banana 2.1 : 4 000 jetons d'entrée × 1,50 USD/M + 1 120 jetons d'image × 30 USD/M + 180 jetons de texte × 7,50 USD/M.
    expect(steps[0]!.costCents).toBeCloseTo(4.095, 4);

    // L'image intermédiaire du raisonnement est ignorée : seul le vert final est enregistré.
    const image = await server.app.inject({ method: 'GET', url: job.resultUrl as string });
    const { dominant } = await sharp(image.rawPayload).stats();
    expect(dominant.g).toBeGreaterThan(200);
    expect(dominant.r).toBeLessThan(80);

    await routing(null);
    await disable('gemini');
  });

  it('bascule sur un fournisseur de repli en cas de panne, sans facturer l’appel en échec', async () => {
    await enable('fashn-max', FASHN_KEY);
    expect((await routing(null, ['fashn-max'])).statusCode).toBe(200);
    const models: string[] = [];
    server.ctx.fetchImpl = fashnMock({
      credits: 2,
      onRun: (body) => {
        models.push(String(body.model_name));
        // Le fournisseur principal est en panne (503) : seul le repli répond.
        return body.model_name === 'tryon-v1.6' ? json({ error: { message: 'Service indisponible' } }, 503) : null;
      },
    });

    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('succeeded');
    expect(models).toEqual(['tryon-v1.6', 'tryon-max']);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps.map((s) => [s.provider, s.status, s.attempt])).toEqual([
      ['fashn', 'failed', 0],
      ['fashn-max', 'succeeded', 1],
    ]);
    // Une erreur 503 n'est pas facturée ; FASHN Max balanced 1K coûte 2 crédits = 0,150 USD.
    expect(steps[0]!.costCents).toBe(0);
    expect(steps[1]!.costCents).toBe(15);
    expect(job.generations).toBe(1);

    await routing(null);
  });

  it('coût incertain : une coupure pendant l’interrogation est comptée à part', async () => {
    const other = await registerUser(server, 'incertain@exemple.fr');
    const otherAuth = { authorization: `Bearer ${other.token}` };
    const person = await uploadFile(server, other.token, 'person', await solidImage('#D9B99B', 300, 600));
    const top = await addGarment('t-shirts', 'bleu', 'T-shirt', '#2F6FB5', other.token);
    await server.ctx.ledger.grant(other.userId, 2, 'admin', 'test:grant:incertain', { description: 'Test' });

    const before = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'lost-1' });
      throw new Error('Connexion interrompue');
    };
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: otherAuth,
      payload: { personFileId: person.id, garmentIds: [top], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id, other.token);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('NETWORK_ERROR');
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCertain).toBe(false);
    expect(steps[0]!.costCents).toBe(7.5);
    expect(steps).toHaveLength(1);

    // Aucun crédit débité, mais le coût possible est suivi : la prédiction a pu être facturée.
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: otherAuth });
    expect(credits.json().balance).toBe(2);
    expect(credits.json().held).toBe(0);
    const metrics = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    expect(metrics.json().tryon.cost.uncertainCents).toBeCloseTo(before.json().tryon.cost.uncertainCents + 7.5, 4);
    expect(metrics.json().tryon.cost.actualCents).toBeCloseTo(before.json().tryon.cost.actualCents, 4);
  });

  it('le fournisseur imposé par le client est ignoré hors administration', async () => {
    const other = await registerUser(server, 'client@exemple.fr');
    const otherAuth = { authorization: `Bearer ${other.token}` };
    const person = await uploadFile(server, other.token, 'person', await solidImage('#D9B99B', 300, 600));
    const top = await addGarment('t-shirts', 'bleu', 'T-shirt', '#2F6FB5', other.token);
    server.ctx.fetchImpl = fashnMock();

    await disable('fashn-max');
    const ignored = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: otherAuth,
      payload: { personFileId: person.id, garmentIds: [top], provider: 'fashn-max', confirm: true },
    });
    expect(ignored.statusCode).toBe(202);
    const job = await waitForJob(ignored.json().job.id, other.token);
    expect(job.provider).toBe('fashn');

    // Un administrateur peut en revanche imposer un fournisseur pour ses essais.
    const forced = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], provider: 'fashn-max', confirm: true },
    });
    expect(forced.statusCode).toBe(503);
    expect(forced.json().error.code).toBe('TRYON_UNAVAILABLE');

    await enable('fashn-max', FASHN_KEY);
    const forcedOk = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], provider: 'fashn-max', confirm: true },
    });
    expect(forcedOk.statusCode).toBe(202);
    const forcedJob = await waitForJob(forcedOk.json().job.id);
    expect(forcedJob.provider).toBe('fashn-max');
    await disable('fashn-max');
  });

  it('aucun secret ne fuit dans les messages ni les journaux', async () => {
    const leak = `Clé refusée : ${FASHN_KEY} pour data:image/jpeg;base64,${'A'.repeat(64)}`;
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ error: { message: leak } }, 500);
      throw new Error(`URL inattendue : ${url}`);
    };
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [bottomId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('failed');
    expect(String(job.errorMessage)).not.toContain(FASHN_KEY);
    expect(String(job.errorMessage)).not.toContain('AAAAAAAA');
    expect(JSON.stringify(job.steps)).not.toContain(FASHN_KEY);

    const errors = await server.app.inject({ method: 'GET', url: '/api/v1/admin/errors', headers: auth() });
    expect(errors.body).not.toContain(FASHN_KEY);
    expect(errors.body).not.toContain('AAAAAAAA');

    const providers = await server.app.inject({ method: 'GET', url: '/api/v1/admin/providers', headers: auth() });
    expect(providers.body).not.toContain(FASHN_KEY);
    const fashn = (providers.json().providers as Array<{ provider: string; secretFingerprint: string | null }>).find((p) => p.provider === 'fashn');
    expect(fashn!.secretFingerprint).toMatch(/^sha256:[0-9a-f]{8}$/);
  });

  it('vérifie la clé FASHN sans consommer de crédit et renvoie directement le résultat d’essayage', async () => {
    // 1. Vérification sans clé sur un fournisseur sans secret (fal).
    const missing = await server.app.inject({ method: 'POST', url: '/api/v1/admin/providers/tryon/fal/check', headers: auth() });
    expect(missing.statusCode).toBe(200);
    expect(missing.json()).toMatchObject({ ok: false, status: 'missing_secret' });

    // 2. Clé FASHN authentifiée (404 sur un ID fictif = clé acceptée, 0 crédit consommé).
    const probeUrls: string[] = [];
    server.ctx.fetchImpl = async (url, init) => {
      probeUrls.push(url);
      expect((init?.headers as Record<string, string>)?.Authorization).toBe(`Bearer ${FASHN_KEY}`);
      return json({ detail: 'Prediction not found' }, 404);
    };
    const okCheck = await server.app.inject({ method: 'POST', url: '/api/v1/admin/providers/tryon/fashn/check', headers: auth() });
    expect(okCheck.statusCode).toBe(200);
    expect(okCheck.json()).toMatchObject({ ok: true, status: 'verified', httpStatus: 404 });
    expect(probeUrls[0]).toContain('/v1/status/');
    expect(probeUrls.some((u) => u.includes('/v1/run'))).toBe(false);

    // 3. Clé FASHN invalide (401).
    server.ctx.fetchImpl = async () => json({ error: 'UnauthorizedAccess' }, 401);
    const badCheck = await server.app.inject({ method: 'POST', url: '/api/v1/admin/providers/tryon/fashn/check', headers: auth() });
    expect(badCheck.statusCode).toBe(200);
    expect(badCheck.json()).toMatchObject({ ok: false, status: 'invalid_secret', httpStatus: 401 });

    // 4. POST /tryon renvoie directement le job terminé avec son resultUrl (IP isolée du quota de débit des 16 tests précédents).
    server.ctx.fetchImpl = fashnMock({ credits: 1 });
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      remoteAddress: '10.0.0.99',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], confirm: true },
    });
    expect(created.statusCode).toBe(202);
    expect(created.json().job.status).toBe('succeeded');
    expect(created.json().job.resultUrl).toContain('/api/v1/files/');

    // 5. Même avec fashn-max par défaut (Quality 2K), le mode Standard préserve fashn (1 crédit)
    //    et le mode HD ou les chaussures utilisent fashn-max.
    await server.ctx.providers.save(
      'tryon',
      'fashn-max',
      { isEnabled: true, isDefault: true, secret: FASHN_KEY, config: { model: 'tryon-max', generationMode: 'quality', resolution: '2k', pollIntervalMs: 1, statusMinIntervalMs: 0 } },
      null
    );
    await server.ctx.ledger.grant(userId, 10, 'purchase', 'test:max:grant10');
    server.ctx.fetchImpl = fashnMock({ credits: 4 });
    const hdMax = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      remoteAddress: '10.0.0.100',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], quality: 'hd', confirm: true },
    });
    expect(hdMax.statusCode).toBe(202);
    expect(hdMax.json().job.provider).toBe('fashn-max');
    expect(hdMax.json().job.creditsCharged).toBe(4);

    const shoesMax = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      remoteAddress: '10.0.0.101',
      headers: auth(),
      payload: { personFileId, garmentIds: [shoesId], confirm: true },
    });
    expect(shoesMax.statusCode).toBe(202);
    expect(shoesMax.json().job.provider).toBe('fashn-max');

    server.ctx.fetchImpl = fashnMock({ credits: 1 });
    const standardFallback = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      remoteAddress: '10.0.0.102',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], quality: 'standard', confirm: true },
    });
    expect(standardFallback.statusCode).toBe(202);
    expect(standardFallback.json().job.provider).toBe('fashn');
    expect(standardFallback.json().job.creditsCharged).toBe(1);
    await disable('fashn-max');
  });
});
