import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TryOnService } from '../src/modules/tryon/service';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('essayage virtuel et crédits', () => {
  let server: TestServer;
  let token: string;
  let userId: string;
  let personFileId: string;
  let topId: string;
  let bottomId: string;
  const resultImage = solidImage('#7A4B2A');

  beforeAll(async () => {
    server = await createTestServer();
    ({ token, userId } = await registerUser(server, 'essayage@exemple.fr'));
    const person = await uploadFile(server, token, 'person', await solidImage('#D9B99B', 300, 600));
    personFileId = person.id;
    const auth = { authorization: `Bearer ${token}` };
    const topFile = await uploadFile(server, token, 'garment', await solidImage('#2F6FB5'));
    const top = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth,
      payload: { fileId: topFile.id, category: 't-shirts', color: 'bleu', name: 'T-shirt bleu' },
    });
    topId = top.json().garment.id;
    const bottomFile = await uploadFile(server, token, 'garment', await solidImage('#161616'));
    const bottom = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth,
      payload: { fileId: bottomFile.id, category: 'pantalons', color: 'noir', name: 'Pantalon noir' },
    });
    bottomId = bottom.json().garment.id;
  });
  afterAll(async () => server.close());

  const auth = () => ({ authorization: `Bearer ${token}` });

  async function waitForJob(id: string): Promise<Record<string, unknown>> {
    for (let i = 0; i < 200; i++) {
      const res = await server.app.inject({ method: 'GET', url: `/api/v1/tryon/${id}`, headers: auth() });
      const job = res.json().job as Record<string, unknown>;
      if (job.status === 'succeeded' || job.status === 'failed') return job;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Le travail ne se termine pas.');
  }

  it('annonce honnêtement l’indisponibilité sans fournisseur', async () => {
    const status = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: auth() });
    expect(status.json().available).toBe(false);
    expect(status.json().message).toContain('Aucun fournisseur');

    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId] },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('TRYON_UNAVAILABLE');
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(0);
    expect(credits.json().held).toBe(0);
  });

  it('valide les entrées (emplacements en double, vêtements inconnus)', async () => {
    await server.ctx.providers.save('tryon', 'fashn', { isEnabled: true, secret: 'test-key', config: { pollIntervalMs: 1 } }, null);
    server.ctx.fetchImpl = async () => json({ error: 'ne doit pas être appelé' }, 500);
    const otherTopFile = await uploadFile(server, token, 'garment', await solidImage('#F5F4F0'));
    const otherTop = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth(),
      payload: { fileId: otherTopFile.id, category: 't-shirts', color: 'blanc', name: 'T-shirt blanc' },
    });
    const duplicate = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, otherTop.json().garment.id] },
    });
    expect(duplicate.statusCode).toBe(400);
    expect(duplicate.json().error.code).toBe('DUPLICATE_SLOT');

    const unknown = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: ['00000000-0000-4000-8000-000000000000'] },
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
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${(await resultImage).toString('base64')}`] });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, bottomId] },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('succeeded');
    expect(job.generations).toBe(2);
    expect(job.usedFreeQuota).toBe(true);
    expect(job.creditsCharged).toBe(0);
    expect((job.steps as unknown[]).length).toBe(2);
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
      payload: { personFileId, garmentIds: [topId] },
    });
    expect(created.statusCode).toBe(202);
    const job = await waitForJob(created.json().job.id);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PoseError');
    expect(String(job.errorMessage)).toContain('Aucun crédit');
    expect(job.creditsCharged).toBe(0);

    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(5);
    expect(credits.json().held).toBe(0);
    expect(credits.json().available).toBe(5);
  });

  it('débite les crédits après une réussite et refuse un solde insuffisant', async () => {
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'ok-1' });
      if (url.includes('/v1/status/')) {
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${(await resultImage).toString('base64')}`] });
      }
      throw new Error(`URL inattendue : ${url}`);
    };
    const created = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId, bottomId] },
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
      payload: { personFileId, garmentIds: [topId] },
    });
    expect(broke.statusCode).toBe(402);
    expect(broke.json().error.code).toBe('INSUFFICIENT_CREDITS');

    const retry = await server.app.inject({ method: 'POST', url: `/api/v1/tryon/${job.id}/retry`, headers: auth() });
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
      payload: { personFileId, garmentIds: [bottomId] },
    });
    const failed = await waitForJob(first.json().job.id);
    expect(failed.status).toBe('failed');

    const again = await server.app.inject({ method: 'POST', url: `/api/v1/tryon/${failed.id}/retry`, headers: auth() });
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
    const garmentFile = await uploadFile(server, other.token, 'garment', await solidImage('#2F6FB5'));
    const garment = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: otherAuth,
      payload: { fileId: garmentFile.id, category: 't-shirts', color: 'bleu', name: 'T-shirt' },
    });
    const garmentId = garment.json().garment.id as string;
    const payload = { personFileId: person.id, garmentIds: [garmentId] };

    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'budget-1' });
      if (url.includes('/v1/status/')) return json({ status: 'completed', output: [`data:image/jpeg;base64,${(await resultImage).toString('base64')}`] });
      throw new Error(`URL inattendue : ${url}`);
    };

    // Budget mensuel de 1 centime : un essayage estimé à 8 centimes est refusé, sans débit.
    await server.ctx.settings.set('free_monthly_budget_cents', 1);
    const blocked = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('FREE_BUDGET_EXHAUSTED');
    expect((await server.ctx.ledger.balance(other.userId)).balance).toBe(0);

    // Budget rétabli : l'essayage passe sur le quota gratuit.
    await server.ctx.settings.set('free_monthly_budget_cents', 5000);
    const allowed = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(allowed.statusCode).toBe(202);
    let job: Record<string, unknown> = {};
    for (let i = 0; i < 200; i++) {
      const res = await server.app.inject({ method: 'GET', url: `/api/v1/tryon/${allowed.json().job.id}`, headers: otherAuth });
      job = res.json().job as Record<string, unknown>;
      if (job.status === 'succeeded' || job.status === 'failed') break;
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(job.status).toBe('succeeded');
    expect(job.usedFreeQuota).toBe(true);

    // Budget de 8 centimes, déjà consommé par l'essayage précédent : le suivant est refusé.
    await server.ctx.settings.set('free_monthly_budget_cents', 8);
    const again = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: otherAuth, payload });
    expect(again.statusCode).toBe(503);
    expect(again.json().error.code).toBe('FREE_BUDGET_EXHAUSTED');

    await server.ctx.settings.set('free_monthly_budget_cents', 5000);
  });
});
