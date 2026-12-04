import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { files, tryonJobs, users } from '../src/db/schema';
import { ProviderError } from '../src/lib/errors';
import { LocalFakeProvider } from '../src/modules/tryon/providers/fake';
import { tryOnEntry } from '../src/modules/tryon/providers/catalog';
import { waitForStatusSlot } from '../src/modules/tryon/providers/fashn';
import { SPEND_CAP_KEY } from '../src/modules/tryon/routing';
import { TryOnService } from '../src/modules/tryon/service';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

const FASHN_KEY = 'fashn-test-key-0123456789abcdef';

interface Ctx {
  server: TestServer;
  token: string;
  userId: string;
  personFileId: string;
  topId: string;
  bottomId: string;
  shoesId: string;
  resultImage: Buffer;
}

/** Prépare un serveur, un compte, une photo personnelle et trois vêtements. */
async function setup(email: string, overrides: Parameters<typeof createTestServer>[0] = {}): Promise<Ctx> {
  const server = await createTestServer(overrides);
  const { token, userId } = await registerUser(server, email);
  const personFileId = (await uploadFile(server, token, 'person', await solidImage('#D9B99B', 300, 600))).id;
  const addGarment = async (category: string, color: string, name: string, hex: string): Promise<string> => {
    const file = await uploadFile(server, token, 'garment', await solidImage(hex));
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: { authorization: `Bearer ${token}` },
      payload: { fileId: file.id, category, color, name },
    });
    return res.json().garment.id as string;
  };
  return {
    server,
    token,
    userId,
    personFileId,
    topId: await addGarment('t-shirts', 'bleu', 'T-shirt bleu', '#2F6FB5'),
    bottomId: await addGarment('pantalons', 'noir', 'Pantalon noir', '#161616'),
    shoesId: await addGarment('chaussures', 'blanc', 'Baskets blanches', '#F5F4F0'),
    resultImage: await solidImage('#7A4B2A'),
  };
}

function tools(ctx: Ctx) {
  const { server, token, userId, personFileId, resultImage } = ctx;
  const auth = () => ({ authorization: `Bearer ${token}` });

  async function waitForJob(id: string): Promise<Record<string, unknown>> {
    for (let i = 0; i < 400; i++) {
      const res = await server.app.inject({ method: 'GET', url: `/api/v1/tryon/${id}`, headers: auth() });
      const job = res.json().job as Record<string, unknown>;
      if (job.status === 'succeeded' || job.status === 'failed') return job;
      await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('Le travail ne se termine pas.');
  }

  const create = (garmentIds: string[], extra: Record<string, unknown> = {}) =>
    server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds, confirm: true, ...extra },
    });

  async function launch(garmentIds: string[], extra: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const created = await create(garmentIds, extra);
    expect(created.statusCode).toBe(202);
    return waitForJob(created.json().job.id);
  }

  const enable = (provider: string, config: Record<string, unknown> = {}) =>
    server.ctx.providers.save('tryon', provider, { isEnabled: true, secret: FASHN_KEY, config: { pollIntervalMs: 1, statusMinIntervalMs: 0, ...config } }, null);

  /** Faux FASHN : `onRun` et `onStatus` permettent de simuler des erreurs. */
  function fashnMock(opts: {
    credits?: number;
    onRun?: (attempt: number) => Response | null | Promise<Response | null>;
    onStatus?: (attempt: number, id: string) => Response | null | Promise<Response | null>;
  } = {}) {
    const state = { runs: 0, statuses: 0, urls: [] as string[] };
    const fn = async (url: string): Promise<Response> => {
      state.urls.push(url);
      if (url.endsWith('/v1/run')) {
        state.runs += 1;
        const custom = await opts.onRun?.(state.runs);
        if (custom) return custom;
        return json({ id: `job-${state.runs}` });
      }
      if (url.includes('/v1/status/')) {
        state.statuses += 1;
        const custom = await opts.onStatus?.(state.statuses, url.split('/v1/status/')[1]!);
        if (custom) return custom;
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${resultImage.toString('base64')}`] }, 200, {
          'x-fashn-credits-used': String(opts.credits ?? 1),
        });
      }
      throw new Error(`URL inattendue : ${url}`);
    };
    return { fn, state };
  }

  return { auth, waitForJob, create, launch, enable, fashnMock };
}

// ------------------------------------------------------------------------------------------------------
describe('FASHN : erreurs API, limites de débit et robustesse', () => {
  let ctx: Ctx;
  let t: ReturnType<typeof tools>;

  beforeAll(async () => {
    ctx = await setup('fashn-erreurs@exemple.fr');
    t = tools(ctx);
    await ctx.server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, ctx.userId));
    await t.enable('fashn');
    await ctx.server.ctx.settings.set('tryon_spend_lock', false);
  });
  afterAll(async () => ctx.server.close());

  beforeEach(async () => {
    await ctx.server.ctx.settings.set('tryon_routing', { multiGarment: null, fallbacks: [] });
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 5000);
    await ctx.server.handle.db.delete(tryonJobs);
  });

  it('401 UnauthorizedAccess : échec propre, sans fuite de la clé', async () => {
    let runs = 0;
    ctx.server.ctx.fetchImpl = async (url) => {
      runs += 1;
      return json({ error: 'UnauthorizedAccess', message: `Unauthorized: Invalid token ${FASHN_KEY}` }, 401);
    };
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PROVIDER_AUTH');
    expect(String(job.errorMessage)).not.toContain(FASHN_KEY);
    expect(job.creditsCharged).toBe(0);
    expect(runs).toBe(1);
    expect((job.steps as Array<Record<string, unknown>>)[0]!.costCents).toBe(0);
  });

  it('429 OutOfCredits : facturation, jamais réessayé', async () => {
    const mock = t.fashnMock({ onRun: () => json({ error: 'OutOfCredits', message: 'No API credits remaining' }, 429) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PROVIDER_BILLING');
    expect(mock.state.runs).toBe(1);
    expect(mock.state.statuses).toBe(0);
  });

  it('429 RateLimitExceeded à la soumission : réessai puis succès (rien n’est facturé deux fois)', async () => {
    const mock = t.fashnMock({
      onRun: (attempt) => (attempt === 1 ? json({ error: 'RateLimitExceeded', message: 'Too many requests' }, 429, { 'retry-after': '0' }) : null),
    });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(mock.state.runs).toBe(2);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(1);
    expect(steps[0]!.costCents).toBe(7.5);
  });

  it('429 ConcurrencyLimitExceeded persistant : abandon après quatre tentatives, sans coût', async () => {
    const mock = t.fashnMock({ onRun: () => json({ error: 'ConcurrencyLimitExceeded', message: 'Too many concurrent predictions' }, 429) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PROVIDER_RATE_LIMIT');
    expect(mock.state.runs).toBe(4);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCents).toBe(0);
    expect(steps[0]!.costCertain).toBe(true);
  });

  it('400 BadRequest : requête invalide, un seul appel, pas de repli', async () => {
    const mock = t.fashnMock({ onRun: () => json({ error: 'BadRequest', message: 'Invalid request format' }, 400) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.errorCode).toBe('PROVIDER_REQUEST');
    expect(mock.state.runs).toBe(1);
  });

  it('statut 500 persistant : la prédiction a pu être facturée, coût incertain et aucun crédit débité', async () => {
    const mock = t.fashnMock({ onStatus: () => json({ error: 'InternalServerError', message: 'Server-side error' }, 500) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('PROVIDER_ERROR');
    expect(mock.state.runs).toBe(1);
    expect(mock.state.statuses).toBe(4);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCertain).toBe(false);
    expect(steps[0]!.costCents).toBe(7.5);
    expect(job.creditsCharged).toBe(0);
  });

  it('statut 500 puis 429 puis succès : la génération aboutit', async () => {
    const mock = t.fashnMock({
      onStatus: (attempt) => {
        if (attempt === 1) return json({ error: 'InternalServerError' }, 500);
        if (attempt === 2) return json({ error: 'RateLimitExceeded' }, 429, { 'retry-after': '0' });
        return null;
      },
    });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(mock.state.statuses).toBe(3);
  });

  it('coupure réseau passagère pendant l’interrogation : réessai puis succès', async () => {
    let statuses = 0;
    ctx.server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'net-1' });
      statuses += 1;
      if (statuses === 1) throw new Error('Connexion interrompue');
      return json({ status: 'completed', output: [`data:image/jpeg;base64,${ctx.resultImage.toString('base64')}`] }, 200, { 'x-fashn-credits-used': '1' });
    };
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(statuses).toBe(2);
  });

  it.each(['PoseError', 'ContentModerationError', 'ImageLoadError', 'InputValidationError'])(
    'erreur d’exécution %s : aucun réessai, aucun coût, message explicite',
    async (name) => {
      const mock = t.fashnMock({ onStatus: () => json({ status: 'failed', error: { name, message: 'détail du fournisseur' } }) });
      ctx.server.ctx.fetchImpl = mock.fn;
      const job = await t.launch([ctx.topId]);
      expect(job.status).toBe('failed');
      expect(job.errorCode).toBe(name);
      expect(String(job.errorMessage)).toContain('Aucun crédit');
      expect(mock.state.runs).toBe(1);
      const steps = job.steps as Array<Record<string, unknown>>;
      expect(steps[0]!.costCents).toBe(0);
      expect(steps[0]!.costCertain).toBe(true);
    }
  );

  it('ThirdPartyError (réessayable) : repli sur FASHN Max, seul le repli est facturé', async () => {
    await t.enable('fashn-max');
    expect((await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/routing', headers: t.auth(), payload: { multiGarment: null, fallbacks: ['fashn-max'] } })).statusCode).toBe(200);
    const models: string[] = [];
    const mock = t.fashnMock({
      credits: 2,
      onStatus: (_attempt, id) => (id === 'job-1' ? json({ status: 'failed', error: { name: 'ThirdPartyError', message: 'upstream' } }) : null),
    });
    const inner = mock.fn;
    ctx.server.ctx.fetchImpl = async (url, init) => {
      if (url.endsWith('/v1/run')) models.push(String((JSON.parse(String(init?.body)) as { model_name: string }).model_name));
      return inner(url);
    };
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(models).toEqual(['tryon-v1.6', 'tryon-max']);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps.map((s) => [s.provider, s.status, s.attempt, s.costCents])).toEqual([
      ['fashn', 'failed', 0, 0],
      ['fashn-max', 'succeeded', 1, 15],
    ]);
  });

  it('sortie base64 expirée : génération facturée, image perdue, aucun crédit débité', async () => {
    const mock = t.fashnMock({ onStatus: () => json({ status: 'completed', output: ['<base64>_expired'] }, 200, { 'x-fashn-credits-used': '1' }) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('OUTPUT_EXPIRED');
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCents).toBe(7.5);
    expect(steps[0]!.costCertain).toBe(true);
    expect(job.creditsCharged).toBe(0);
  });

  it('délai dépassé : TIMEOUT et coût incertain', async () => {
    await t.enable('fashn', { timeoutMs: 40 });
    const mock = t.fashnMock({ onStatus: () => json({ status: 'processing' }) });
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('TIMEOUT');
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.costCertain).toBe(false);
    expect(steps[0]!.costCents).toBe(7.5);
    await t.enable('fashn');
  });

  it('espace les lectures de statut successives (limite FASHN : 50 requêtes par 10 s)', async () => {
    const key = `test-${Date.now()}-${Math.random()}`;
    const stamps: number[] = [];
    await Promise.all([0, 1, 2].map(() => waitForStatusSlot(key, 30).then(() => stamps.push(Date.now()))));
    expect(stamps).toHaveLength(3);
    expect(stamps[1]! - stamps[0]!).toBeGreaterThanOrEqual(25);
    expect(stamps[2]! - stamps[1]!).toBeGreaterThanOrEqual(25);
    // Un intervalle nul ou négatif ne ralentit rien.
    const before = Date.now();
    await waitForStatusSlot(key, 0);
    expect(Date.now() - before).toBeLessThan(25);
  });
});

// ------------------------------------------------------------------------------------------------------
describe('plafond de dépense mensuel', () => {
  let ctx: Ctx;
  let t: ReturnType<typeof tools>;

  beforeAll(async () => {
    ctx = await setup('plafond@exemple.fr');
    t = tools(ctx);
    await ctx.server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, ctx.userId));
    await t.enable('fashn');
    await ctx.server.ctx.settings.set('tryon_spend_lock', false);
  });
  afterAll(async () => ctx.server.close());

  beforeEach(async () => {
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 5000);
    await ctx.server.ctx.settings.set('tryon_spend_lock', false);
    await ctx.server.handle.db.delete(tryonJobs);
  });

  it('refuse une création qui ferait dépasser le plafond, sans appel fournisseur ni débit', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 10);

    const first = await t.launch([ctx.topId]);
    expect(first.status).toBe('succeeded');
    expect(mock.state.runs).toBe(1);

    const blocked = await t.create([ctx.topId]);
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('SPEND_CAP_REACHED');
    expect(mock.state.runs).toBe(1);

    const status = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: t.auth() });
    expect(status.json().spendCapReached).toBe(true);
    expect(status.json().available).toBe(false);
    expect(String(status.json().message)).toContain('plafond');

    const credits = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: t.auth() });
    expect(credits.json().balance).toBe(0);
    expect(credits.json().held).toBe(0);
  });

  it('compte les coûts incertains et les travaux en cours', async () => {
    // Coût incertain : coupure pendant l'interrogation.
    ctx.server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'lost-1' });
      throw new Error('Connexion interrompue');
    };
    const lost = await t.launch([ctx.topId]);
    expect(lost.status).toBe('failed');
    const cap = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() });
    expect(cap.json()).toMatchObject({ capCents: 5000, verifiedCents: 0, uncertainCents: 7.5, inProgressCents: 0, totalCents: 7.5, remainingCents: 4992.5, currency: 'USD' });

    // Travail en cours : son estimation est comptée.
    ctx.server.ctx.fetchImpl = t.fashnMock().fn;
    const pending = await new TryOnService(ctx.server.ctx).createJob(ctx.userId, { personFileId: ctx.personFileId, garmentIds: [ctx.topId] });
    const withPending = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() });
    expect(withPending.json()).toMatchObject({ uncertainCents: 7.5, inProgressCents: 7.5, totalCents: 15 });

    // 15 centimes déjà engagés ou réservés : un essai de plus à 7,5 centimes dépasse un plafond de 20 centimes.
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 20);
    const blocked = await t.create([ctx.topId]);
    expect(blocked.statusCode).toBe(503);
    expect(blocked.json().error.code).toBe('SPEND_CAP_REACHED');

    await new TryOnService(ctx.server.ctx).runJob(pending.id);
    const done = await t.waitForJob(pending.id);
    expect(done.status).toBe('succeeded');
  });

  it('revérifie le plafond à l’exécution, avant chaque appel', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await new TryOnService(ctx.server.ctx).createJob(ctx.userId, { personFileId: ctx.personFileId, garmentIds: [ctx.topId] });
    // Le plafond est abaissé entre la création et l'exécution.
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 1);
    await new TryOnService(ctx.server.ctx).runJob(job.id);
    const failed = await t.waitForJob(job.id);
    expect(failed.status).toBe('failed');
    expect(failed.errorCode).toBe('SPEND_CAP_REACHED');
    expect(mock.state.runs).toBe(0);
    expect(failed.creditsCharged).toBe(0);
  });

  it('administration : détail vérifié / incertain / en cours, modification journalisée, jamais désactivable', async () => {
    const other = await registerUser(ctx.server, 'plafond-simple@exemple.fr');
    const otherAuth = { authorization: `Bearer ${other.token}` };
    expect((await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: otherAuth })).statusCode).toBe(403);
    expect((await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/spend-cap', headers: otherAuth, payload: { capCents: 1 } })).statusCode).toBe(403);

    const initial = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() });
    expect(initial.json()).toEqual({ capCents: 5000, currency: 'USD', verifiedCents: 0, uncertainCents: 0, inProgressCents: 0, totalCents: 0, remainingCents: 5000 });

    const updated = await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth(), payload: { capCents: 250 } });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().capCents).toBe(250);
    const audit = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/audit', headers: t.auth() });
    expect((audit.json().audit as Array<{ action: string }>).map((a) => a.action)).toContain('admin.tryon.spend_cap');

    // Le plafond ne peut pas être désactivé.
    for (const capCents of [0, -5]) {
      const refused = await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth(), payload: { capCents } });
      expect(refused.statusCode).toBe(400);
    }
    expect((await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() })).json().capCents).toBe(250);

    // Une valeur invalide en base retombe sur le plafond par défaut (50 USD).
    for (const invalid of [0, -1, 'abc']) {
      await ctx.server.ctx.settings.set(SPEND_CAP_KEY, invalid);
      expect((await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() })).json().capCents).toBe(5000);
    }

    const routing = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/routing', headers: t.auth() });
    expect(routing.json().spendCapCents).toBe(5000);
  });

  it('créations simultanées : le plafond n’est jamais dépassé', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    // Deux essais à 7,5 centimes passent sous 20 centimes, pas trois.
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 20);

    const responses = await Promise.all([0, 1, 2, 3, 4].map(() => t.create([ctx.topId])));
    const accepted = responses.filter((r) => r.statusCode === 202);
    const refused = responses.filter((r) => r.statusCode === 503);
    expect(accepted).toHaveLength(2);
    expect(refused).toHaveLength(3);
    expect(refused.every((r) => r.json().error.code === 'SPEND_CAP_REACHED')).toBe(true);

    for (const res of accepted) await t.waitForJob(res.json().job.id);
    const spend = await new TryOnService(ctx.server.ctx).monthlySpend();
    expect(spend.totalCents).toBeLessThanOrEqual(20);
    expect(mock.state.runs).toBe(2);
  });

  it('revérifie le verrou de dépense avant chaque appel (verrou refermé pendant la génération)', async () => {
    const mock = t.fashnMock({
      onRun: async () => {
        // L'administrateur referme le verrou pendant le premier appel : le second ne doit pas partir.
        await ctx.server.ctx.settings.set('tryon_spend_lock', true);
        return null;
      },
    });
    ctx.server.ctx.fetchImpl = mock.fn;

    const job = await t.launch([ctx.topId, ctx.bottomId]);
    expect(mock.state.runs).toBe(1);
    expect(job.status).toBe('failed');
    expect(job.errorCode).toBe('TRYON_SPEND_LOCKED');
    expect(job.creditsCharged).toBe(0);
    const credits = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: t.auth() });
    expect(credits.json().held).toBe(0);
  });

  it('le plafond et le verrou ne peuvent pas être modifiés par l’écriture générique d’un réglage', async () => {
    const attempts: Array<[string, unknown]> = [
      ['tryon_monthly_spend_cap_cents', 1e12],
      ['tryon_monthly_spend_cap_cents', 0],
      ['tryon_monthly_spend_cap_cents', null],
      ['tryon_spend_lock', false],
    ];
    for (const [key, value] of attempts) {
      const res = await ctx.server.app.inject({ method: 'PUT', url: `/api/v1/admin/settings/${key}`, headers: t.auth(), payload: { value } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('PROTECTED_SETTING');
    }
    const cap = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: t.auth() });
    expect(cap.json().capCents).toBe(5000);
    expect(await new TryOnService(ctx.server.ctx).spendLocked()).toBe(false);

    // Un autre réglage reste modifiable.
    const other = await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/settings/free_monthly_generations', headers: t.auth(), payload: { value: 4 } });
    expect(other.statusCode).toBe(200);
  });
});

// ------------------------------------------------------------------------------------------------------
describe('sécurité de l’essayage', () => {
  let ctx: Ctx;
  let t: ReturnType<typeof tools>;

  beforeAll(async () => {
    ctx = await setup('securite@exemple.fr');
    t = tools(ctx);
    await ctx.server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, ctx.userId));
    await t.enable('fashn');
    await ctx.server.ctx.settings.set('tryon_spend_lock', false);
  });
  afterAll(async () => ctx.server.close());

  beforeEach(async () => {
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 5000);
    await ctx.server.handle.db.delete(tryonJobs);
    ctx.server.ctx.fetchImpl = t.fashnMock().fn;
  });

  it('aucun appel fournisseur sans confirmation explicite', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    const payload = { personFileId: ctx.personFileId, garmentIds: [ctx.topId] };

    for (const body of [payload, { ...payload, confirm: false }]) {
      const res = await ctx.server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: t.auth(), payload: body });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('CONFIRMATION_REQUIRED');
    }
    // Une valeur qui n'est pas un booléen est rejetée par la validation.
    const invalid = await ctx.server.app.inject({ method: 'POST', url: '/api/v1/tryon', headers: t.auth(), payload: { ...payload, confirm: 'oui' } });
    expect(invalid.statusCode).toBe(400);
    expect(mock.state.runs).toBe(0);

    // La relance exige la même confirmation.
    const job = await t.launch([ctx.topId]);
    const retry = await ctx.server.app.inject({ method: 'POST', url: `/api/v1/tryon/${job.id}/retry`, headers: t.auth() });
    expect(retry.statusCode).toBe(400);
    expect(retry.json().error.code).toBe('CONFIRMATION_REQUIRED');
    expect(mock.state.runs).toBe(1);
  });

  it('refuse la photo personnelle ou le vêtement d’un autre compte', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    const other = await registerUser(ctx.server, 'intrus@exemple.fr');
    const otherPerson = await uploadFile(ctx.server, other.token, 'person', await solidImage('#D9B99B', 300, 600));
    const otherGarmentFile = await uploadFile(ctx.server, other.token, 'garment', await solidImage('#2F6FB5'));
    const otherGarment = await ctx.server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: { authorization: `Bearer ${other.token}` },
      payload: { fileId: otherGarmentFile.id, category: 't-shirts', color: 'bleu', name: 'T-shirt d’un autre' },
    });

    const photo = await t.create([ctx.topId], { personFileId: otherPerson.id });
    expect(photo.statusCode).toBe(404);
    expect(photo.json().error.code).toBe('PERSON_PHOTO_NOT_FOUND');

    const garment = await t.create([otherGarment.json().garment.id]);
    expect(garment.statusCode).toBe(400);
    expect(garment.json().error.code).toBe('UNKNOWN_GARMENT');
    expect(mock.state.runs).toBe(0);
  });

  it('refuse une photo trop petite ou au format trop allongé (limites documentées)', async () => {
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    const tiny = await uploadFile(ctx.server, ctx.token, 'person', await solidImage('#D9B99B', 10, 10));
    const long = await uploadFile(ctx.server, ctx.token, 'person', await solidImage('#D9B99B', 400, 20));

    const tooSmall = await t.create([ctx.topId], { personFileId: tiny.id });
    expect(tooSmall.statusCode).toBe(400);
    expect(tooSmall.json().error.code).toBe('IMAGE_TOO_SMALL');

    const tooLong = await t.create([ctx.topId], { personFileId: long.id });
    expect(tooLong.statusCode).toBe(400);
    expect(tooLong.json().error.code).toBe('IMAGE_ASPECT_RATIO');
    expect(mock.state.runs).toBe(0);
  });

  it('une image résultat n’est pas accessible sans signature valide', async () => {
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    const resultUrl = String(job.resultUrl);
    const fileId = resultUrl.split('/api/v1/files/')[1]!.split('?')[0]!;

    const served = await ctx.server.app.inject({ method: 'GET', url: resultUrl });
    expect(served.statusCode).toBe(200);
    // La mise en cache ne survit pas à la validité de l'URL signée (une heure).
    expect(served.headers['cache-control']).toBe('private, max-age=3600');
    expect((await ctx.server.app.inject({ method: 'GET', url: `/api/v1/files/${fileId}` })).statusCode).toBe(403);
    expect((await ctx.server.app.inject({ method: 'GET', url: resultUrl.replace('sig=', 'sig=x') })).statusCode).toBe(403);

    const other = await registerUser(ctx.server, 'lecteur@exemple.fr');
    const withToken = await ctx.server.app.inject({ method: 'GET', url: `/api/v1/files/${fileId}`, headers: { authorization: `Bearer ${other.token}` } });
    expect(withToken.statusCode).toBe(403);
  });

  it('suppression : image effacée, travail masqué, dépense et quota conservés', async () => {
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(job.usedFreeQuota).toBe(true);
    const jobId = String(job.id);
    const resultUrl = String(job.resultUrl);
    const fileId = resultUrl.split('/api/v1/files/')[1]!.split('?')[0]!;

    const other = await registerUser(ctx.server, 'suppression-intrus@exemple.fr');
    const foreign = await ctx.server.app.inject({ method: 'DELETE', url: `/api/v1/tryon/${jobId}`, headers: { authorization: `Bearer ${other.token}` } });
    expect(foreign.statusCode).toBe(404);

    const deleted = await ctx.server.app.inject({ method: 'DELETE', url: `/api/v1/tryon/${jobId}`, headers: t.auth() });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json().ok).toBe(true);

    // L'image n'est plus servie et son fichier n'existe plus.
    expect((await ctx.server.app.inject({ method: 'GET', url: resultUrl })).statusCode).toBe(404);
    const remaining = await ctx.server.handle.db.select().from(files).where(eq(files.id, fileId));
    expect(remaining).toHaveLength(0);
    await expect(ctx.server.ctx.storage.get(`users/${ctx.userId}/tryon/${jobId}.jpg`)).rejects.toBeTruthy();

    // Le travail est masqué, mais la dépense et le quota consommés restent comptés.
    expect((await ctx.server.app.inject({ method: 'GET', url: `/api/v1/tryon/${jobId}`, headers: t.auth() })).statusCode).toBe(404);
    const list = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon', headers: t.auth() });
    expect(list.json().jobs).toHaveLength(0);
    const quota = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: t.auth() });
    expect(quota.json().used).toBe(1);
    const spend = await new TryOnService(ctx.server.ctx).monthlySpend();
    expect(spend.verifiedCents).toBe(7.5);
    expect((await ctx.server.app.inject({ method: 'DELETE', url: `/api/v1/tryon/${jobId}`, headers: t.auth() })).statusCode).toBe(404);
  });

  it('un essayage en cours ne peut pas être supprimé', async () => {
    const pending = await new TryOnService(ctx.server.ctx).createJob(ctx.userId, { personFileId: ctx.personFileId, garmentIds: [ctx.topId] });
    const res = await ctx.server.app.inject({ method: 'DELETE', url: `/api/v1/tryon/${pending.id}`, headers: t.auth() });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('JOB_IN_PROGRESS');
    await new TryOnService(ctx.server.ctx).runJob(pending.id);
    expect((await t.waitForJob(pending.id)).status).toBe('succeeded');
  });

  it('supprimer sa photo personnelle conserve les essayages et leurs images', async () => {
    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    const resultUrl = String(job.resultUrl);

    const photo = await ctx.server.app.inject({ method: 'POST', url: '/api/v1/tryon/photos', headers: t.auth(), payload: { fileId: ctx.personFileId } });
    expect(photo.statusCode).toBe(201);
    const removed = await ctx.server.app.inject({ method: 'DELETE', url: `/api/v1/tryon/photos/${photo.json().photo.id}`, headers: t.auth() });
    expect(removed.statusCode).toBe(200);

    const kept = await ctx.server.app.inject({ method: 'GET', url: `/api/v1/tryon/${job.id}`, headers: t.auth() });
    expect(kept.statusCode).toBe(200);
    expect(kept.json().job.personUrl).toBeNull();
    expect(kept.json().job.resultUrl).toBe(resultUrl);
    expect((await ctx.server.app.inject({ method: 'GET', url: resultUrl })).statusCode).toBe(200);

    // Sans photo, l'essayage ne peut plus être relancé.
    const retry = await ctx.server.app.inject({ method: 'POST', url: `/api/v1/tryon/${job.id}/retry`, headers: t.auth(), payload: { confirm: true } });
    expect(retry.statusCode).toBe(400);
    expect(retry.json().error.code).toBe('PERSON_PHOTO_NOT_FOUND');
  });

  it('le faux fournisseur local reste indisponible sans autorisation du serveur', async () => {
    await expect(ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const providers = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/admin/providers', headers: t.auth() });
    const fake = (providers.json().providers as Array<{ provider: string; ready: boolean; localOnly: boolean; hasSecret: boolean }>).find((p) => p.provider === 'fake');
    expect(fake).toMatchObject({ ready: false, localOnly: true, hasSecret: false });

    // Même imposé par un administrateur, il n'est pas opérationnel.
    const person = await uploadFile(ctx.server, ctx.token, 'person', await solidImage('#D9B99B', 300, 600));
    const forced = await t.create([ctx.topId], { personFileId: person.id, provider: 'fake' });
    expect(forced.statusCode).toBe(503);
    expect(forced.json().error.code).toBe('TRYON_UNAVAILABLE');
  });
});

// ------------------------------------------------------------------------------------------------------
describe('faux fournisseur local (outil de test)', () => {
  let ctx: Ctx;
  let t: ReturnType<typeof tools>;

  beforeAll(async () => {
    ctx = await setup('faux@exemple.fr', { allowFakeTryOn: true });
    t = tools(ctx);
  });
  afterAll(async () => ctx.server.close());

  beforeEach(async () => {
    await ctx.server.ctx.settings.set(SPEND_CAP_KEY, 5000);
    await ctx.server.ctx.settings.set('tryon_spend_lock', true);
    await ctx.server.ctx.settings.set('tryon_routing', { multiGarment: null, fallbacks: [] });
    await ctx.server.handle.db.delete(tryonJobs);
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: false }, null);
    await ctx.server.ctx.providers.save('tryon', 'fashn', { isEnabled: false }, null);
    let calls = 0;
    ctx.server.ctx.fetchImpl = async () => {
      calls += 1;
      throw new Error(`Aucun appel externe ne doit partir (${calls}).`);
    };
  });

  it('résultat simulé et filigrané, sans réseau ni coût, verrou de dépense actif', async () => {
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    const status = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: t.auth() });
    expect(status.json()).toMatchObject({ enabled: true, spendLocked: true, available: true, simulated: true, spendCapReached: false });
    expect(status.json().providers).toHaveLength(1);
    expect(status.json().providers[0]).toMatchObject({ provider: 'fake', simulated: true, ready: true, costPerGenerationCents: 0 });

    const job = await t.launch([ctx.topId]);
    expect(job.status).toBe('succeeded');
    expect(job.simulated).toBe(true);
    expect(job.provider).toBe('fake');
    expect(job.generations).toBe(1);
    const steps = job.steps as Array<Record<string, unknown>>;
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ provider: 'fake', model: 'fake-local', status: 'succeeded', costCents: 0, costCertain: true });
    expect(String(steps[0]!.providerJobId)).toMatch(/^fake-/);

    // Aucun quota ni crédit consommé.
    const quota = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: t.auth() });
    expect(quota.json().used).toBe(0);
    expect(job.usedFreeQuota).toBe(false);
    expect(job.creditsCharged).toBe(0);

    // L'image porte le bandeau rouge « ESSAI SIMULÉ » en haut.
    const image = await ctx.server.app.inject({ method: 'GET', url: String(job.resultUrl) });
    expect(image.statusCode).toBe(200);
    const { data, info } = await sharp(image.rawPayload).raw().toBuffer({ resolveWithObject: true });
    const pixel = (x: number, y: number) => {
      const i = (y * info.width + x) * info.channels;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
    const [r, g, b] = pixel(4, 4);
    expect(r).toBeGreaterThan(140);
    expect(g).toBeLessThan(60);
    expect(b).toBeLessThan(90);
    // Le bas de l'image n'est pas rouge (photo de la personne).
    const [, g2, b2] = pixel(4, info.height - 4);
    expect(g2).toBeGreaterThan(120);
    expect(b2).toBeGreaterThan(100);

    // Le bandeau occupe au moins 12 % de la hauteur et son texte blanc est réellement rendu
    // (une police absente donnerait un bandeau rouge sans mention).
    const bandHeight = Math.floor(info.height * 0.12);
    let white = 0;
    for (let y = 0; y < bandHeight; y++) {
      for (let x = 0; x < info.width; x++) {
        const [wr, wg, wb] = pixel(x, y);
        if (wr > 200 && wg > 200 && wb > 200) white += 1;
      }
    }
    expect(white).toBeGreaterThan(200);
  });

  it('la santé de l’API annonce le mode simulé, et lui seul', async () => {
    const off = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(off.json()).toMatchObject({ tryonReady: false, tryonSimulated: false });

    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    const on = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(on.json()).toMatchObject({ tryonReady: true, tryonSimulated: true });

    // Un fournisseur externe opérationnel : le mode simulé n'est plus annoncé.
    await t.enable('fashn');
    const external = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(external.json()).toMatchObject({ tryonReady: true, tryonSimulated: false });
  });

  it('deux vêtements : un appel par vêtement, comme FASHN v1.6', async () => {
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    const job = await t.launch([ctx.topId, ctx.bottomId]);
    expect(job.status).toBe('succeeded');
    expect(job.generations).toBe(2);
    expect((job.steps as Array<Record<string, unknown>>).map((s) => s.index)).toEqual([0, 1]);
  });

  it('refuse les pièces que FASHN v1.6 ne prend pas en charge', async () => {
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    const res = await t.create([ctx.shoesId]);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('TRYON_UNAVAILABLE');
  });

  it('n’est jamais choisi tant qu’un fournisseur externe est opérationnel, et le verrou reste actif', async () => {
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    await t.enable('fashn');

    // Verrou actif : le fournisseur externe est bloqué, aucun appel ne part.
    const locked = await t.create([ctx.topId]);
    expect(locked.statusCode).toBe(503);
    expect(locked.json().error.code).toBe('TRYON_SPEND_LOCKED');
    const status = await ctx.server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: t.auth() });
    expect(status.json()).toMatchObject({ available: false, simulated: false, spendLocked: true });
    expect(status.json().providers.map((p: { provider: string }) => p.provider)).toEqual(['fashn']);

    // Verrou levé : c'est FASHN qui traite la demande, jamais le faux fournisseur.
    await ctx.server.ctx.settings.set('tryon_spend_lock', false);
    const mock = t.fashnMock();
    ctx.server.ctx.fetchImpl = mock.fn;
    const job = await t.launch([ctx.topId]);
    expect(job.provider).toBe('fashn');
    expect(job.simulated).toBe(false);
    expect(mock.state.runs).toBe(1);
  });

  it('ne peut pas être utilisé comme fournisseur de repli', async () => {
    await ctx.server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, ctx.userId));
    await ctx.server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null);
    const routing = await ctx.server.app.inject({ method: 'PUT', url: '/api/v1/admin/tryon/routing', headers: t.auth(), payload: { multiGarment: null, fallbacks: ['fake'] } });
    expect(routing.statusCode).toBe(400);
    expect(String(routing.json().error.message)).toContain('réservé aux tests');
  });

  it('refuse de tourner si le serveur ne l’autorise pas, même appelé directement', async () => {
    const provider = new LocalFakeProvider();
    const req = { personImage: ctx.resultImage, personMimeType: 'image/jpeg', garments: [{ image: ctx.resultImage, mimeType: 'image/jpeg', slot: 'top' as const, name: 'T-shirt' }] };
    await expect(provider.generate(req, { secret: '', config: {} })).rejects.toBeInstanceOf(ProviderError);
    await expect(provider.generate(req, { secret: '', config: {}, allowLocal: false })).rejects.toMatchObject({ code: 'PROVIDER_CONFIG' });
    const result = await provider.generate(req, { secret: '', config: {}, allowLocal: true });
    expect(result.model).toBe('fake-local');
    expect(result.mimeType).toBe('image/jpeg');
  });

  it('le faux fournisseur ne déclenche jamais un appel réseau ni un coût', async () => {
    const provider = new LocalFakeProvider();
    let fetchCalled = false;
    // Un fetch qui lève si jamais appelé : le faux fournisseur ne doit pas l'utiliser.
    const fakeFetch: any = async () => {
      fetchCalled = true;
      throw new Error('fetch ne doit jamais être appelé par le faux fournisseur');
    };

    const req = { personImage: ctx.resultImage, personMimeType: 'image/jpeg', garments: [{ image: ctx.resultImage, mimeType: 'image/jpeg', slot: 'top' as const, name: 'T-shirt' }] };
    const result = await provider.generate(req, { secret: '', config: {}, fetchImpl: fakeFetch, allowLocal: true });

    expect(fetchCalled).toBe(false);
    expect(result.model).toBe('fake-local');
    expect(result.mimeType).toBe('image/jpeg');

    // Le catalogue confirme : coût nul, local uniquement.
    const entry = tryOnEntry('fake')!;
    expect(entry.localOnly).toBe(true);
    expect(entry.estimateCost({}, 2)!.usd).toBe(0);
    expect(entry.actualCost({}, undefined)).toEqual({ cost: { usd: 0, basis: expect.stringContaining('local') }, certain: true });
  });
});
