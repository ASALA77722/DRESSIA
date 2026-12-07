import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import Stripe from 'stripe';
import { payments, users } from '../src/db/schema';
import { secretFingerprint } from '../src/lib/crypto';
import { createTestServer, registerUser, type TestServer } from './helpers';

describe('paiements, crédits et administration', () => {
  let server: TestServer;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    server = await createTestServer({ secrets: { stripeSecretKey: 'sk_test_fake', stripeWebhookSecret: 'whsec_test_secret' } });
    ({ token, userId } = await registerUser(server, 'paiement@exemple.fr'));
  });
  afterAll(async () => server.close());

  const auth = () => ({ authorization: `Bearer ${token}` });

  it('affiche les packs validés sans abonnement forcé et distingue web vs mobile', async () => {
    const res = await server.app.inject({ method: 'GET', url: '/api/v1/billing/plans', headers: auth() });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      plans: Array<{ id: string; priceCents: number; isHypothesis: boolean; kind: string; economics: { isBestValue: boolean; pricePerTryonCents: number } | null }>;
      upcoming: Array<{ id: string; priceCents: number; isHypothesis: boolean; kind: string }>;
      trial: { freeTryons: number; oneTime: boolean; eligible: boolean };
    };
    expect(body.plans.map((p) => p.id)).toEqual(['free', 'pack_10', 'pack_30', 'pack_75']);
    expect(body.plans.find((p) => p.id === 'pack_10')!.priceCents).toBe(199);
    expect(body.plans.find((p) => p.id === 'pack_30')!.priceCents).toBe(499);
    expect(body.plans.find((p) => p.id === 'pack_75')!.priceCents).toBe(1199);
    expect(body.plans.find((p) => p.id === 'pack_75')!.economics?.isBestValue).toBe(true);
    expect(body.plans.every((p) => !p.isHypothesis)).toBe(true);
    expect(body.upcoming.map((p) => p.id)).toEqual(['premium_monthly']);
    expect(body.trial).toEqual({ freeTryons: 3, oneTime: true, eligible: true });
    expect(res.json().notice).toBeNull();
    expect(res.json().paymentMethods.web).toBe('stripe');
    expect(res.json().paymentMethods.mobile).toBeNull();
  });

  it('crédite un pack une seule fois même si le webhook est rejoué', async () => {
    await server.handle.db.insert(payments).values({
      userId,
      provider: 'stripe',
      externalId: 'cs_test_1',
      planId: 'pack_10',
      amountCents: 199,
      currency: 'EUR',
      status: 'pending',
      idempotencyKey: 'stripe:session:cs_test_1',
    });
    const event = {
      id: 'evt_test_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_1',
          object: 'checkout.session',
          metadata: { userId, planId: 'pack_10' },
          amount_total: 199,
          currency: 'eur',
          mode: 'payment',
        },
      },
    };
    const payload = JSON.stringify(event);
    const stripe = new Stripe('sk_test_fake');
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });

    const bad = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
      payload,
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('INVALID_SIGNATURE');

    for (let i = 0; i < 2; i++) {
      const res = await server.app.inject({
        method: 'POST',
        url: '/api/v1/billing/webhook/stripe',
        headers: { 'content-type': 'application/json', 'stripe-signature': header },
        payload,
      });
      expect(res.statusCode).toBe(200);
    }

    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(10);
    expect(credits.json().history).toHaveLength(1);
    expect(credits.json().history[0].reason).toBe('purchase');

    const [payment] = await server.handle.db.select().from(payments).where(eq(payments.externalId, 'cs_test_1'));
    expect(payment!.status).toBe('succeeded');
    const history = await server.app.inject({ method: 'GET', url: '/api/v1/billing/payments', headers: auth() });
    expect(history.json().payments[0].amountCents).toBe(199);
  });

  it('traite les achats intégrés RevenueCat avec signature', async () => {
    const server2 = await createTestServer({ secrets: { revenueCatWebhookSecret: 'rc_secret' } });
    const { token: t2, userId: u2 } = await registerUser(server2, 'mobile@exemple.fr');
    const payload = {
      event: {
        type: 'NON_RENEWING_PURCHASE',
        app_user_id: u2,
        product_id: 'pack_30',
        transaction_id: 'txn-1',
        store: 'APP_STORE',
        environment: 'SANDBOX',
      },
    };
    const denied = await server2.app.inject({ method: 'POST', url: '/api/v1/billing/webhook/revenuecat', payload });
    expect(denied.statusCode).toBe(401);

    for (let i = 0; i < 2; i++) {
      const ok = await server2.app.inject({
        method: 'POST',
        url: '/api/v1/billing/webhook/revenuecat',
        headers: { authorization: 'Bearer rc_secret' },
        payload,
      });
      expect(ok.statusCode).toBe(200);
    }
    const credits = await server2.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: { authorization: `Bearer ${t2}` } });
    expect(credits.json().balance).toBe(30);

    const subscription = {
      event: { type: 'INITIAL_PURCHASE', app_user_id: u2, product_id: 'premium_monthly', original_transaction_id: 'orig-1', expiration_at_ms: Date.now() + 86_400_000, store: 'PLAY_STORE' },
    };
    const sub = await server2.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/revenuecat',
      headers: { authorization: 'Bearer rc_secret' },
      payload: subscription,
    });
    expect(sub.statusCode).toBe(200);
    const state = await server2.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: { authorization: `Bearer ${t2}` } });
    expect(state.json().plan).toBe('premium');
    expect(state.json().subscription.status).toBe('active');

    const expired = await server2.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/revenuecat',
      headers: { authorization: 'Bearer rc_secret' },
      payload: { event: { ...subscription.event, type: 'EXPIRATION' } },
    });
    expect(expired.statusCode).toBe(200);
    const after = await server2.app.inject({ method: 'GET', url: '/api/v1/billing/subscription', headers: { authorization: `Bearer ${t2}` } });
    expect(after.json().plan).toBe('free');
    await server2.close();
  });

  it('ne simule aucun paiement quand Stripe n’est pas configuré', async () => {
    const server2 = await createTestServer();
    const { token: t2 } = await registerUser(server2, 'sanspaiement@exemple.fr');
    const res = await server2.app.inject({
      method: 'POST',
      url: '/api/v1/billing/checkout',
      headers: { authorization: `Bearer ${t2}` },
      payload: { planId: 'pack_10' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('BILLING_UNAVAILABLE');
    const plans = await server2.app.inject({ method: 'GET', url: '/api/v1/billing/plans', headers: { authorization: `Bearer ${t2}` } });
    expect(plans.json().paymentMethods.web).toBeNull();
    await server2.close();
  });

  it('réserve l’administration aux comptes autorisés', async () => {
    const denied = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    expect(denied.statusCode).toBe(403);

    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, userId));
    const metrics = await server.app.inject({ method: 'GET', url: '/api/v1/admin/metrics', headers: auth() });
    expect(metrics.statusCode).toBe(200);
    const body = metrics.json();
    expect(body.users.total).toBeGreaterThanOrEqual(1);
    expect(body.revenue.succeededEurCents).toBe(199);
    expect(body.credits.outstanding).toBe(10);
    expect(body.providers.length).toBe(9);
    expect(body.tryon.spendLocked).toBe(true);

    const userList = await server.app.inject({ method: 'GET', url: '/api/v1/admin/users?q=paiement', headers: auth() });
    expect(userList.json().users).toHaveLength(1);
    expect(userList.json().users[0].credits).toBe(10);

    const key = '11111111-1111-4111-8111-111111111111';
    for (let i = 0; i < 2; i++) {
      const grant = await server.app.inject({
        method: 'POST',
        url: `/api/v1/admin/users/${userId}/credits`,
        headers: auth(),
        payload: { amount: 5, description: 'Geste commercial', idempotencyKey: key },
      });
      expect(grant.statusCode).toBe(200);
    }
    const credits = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth() });
    expect(credits.json().balance).toBe(15);

    const provider = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/fashn',
      headers: auth(),
      payload: { isEnabled: true, secret: 'sk-secret-value', costPerGenerationCents: 8 },
    });
    expect(provider.statusCode).toBe(200);
    expect(provider.json().provider.ready).toBe(true);
    // Le secret n'est jamais renvoyé : seule une empreinte non réversible permet de vérifier quelle clé est chargée.
    expect(provider.json().provider.secretFingerprint).toBe(secretFingerprint('sk-secret-value'));
    expect(provider.json().provider.secretFingerprint).not.toContain('sk-s');
    expect(provider.body).not.toContain('sk-secret-value');

    const override = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/fashn',
      headers: auth(),
      payload: { costPerGenerationCents: null },
    });
    expect(override.statusCode).toBe(200);
    expect(override.json().provider.costOverrideCents).toBeNull();
    // Sans coût forcé, la grille tarifaire du catalogue s'applique : 1 crédit FASHN v1.6 = 0,075 USD.
    expect(override.json().provider.costPerGenerationCents).toBe(7.5);

    const inConfig = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/fashn',
      headers: auth(),
      payload: { config: { apiKey: 'sk-secret-value' } },
    });
    expect(inConfig.statusCode).toBe(400);
    expect(inConfig.json().error.code).toBe('SECRET_IN_CONFIG');

    const training = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/fashn',
      headers: auth(),
      payload: { trainsOnData: true },
    });
    expect(training.statusCode).toBe(400);

    // Google : l'ancien modèle Virtual Try-On est retiré, et les modèles non pris en charge sont refusés.
    const retired = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/vertex',
      headers: auth(),
      payload: { isEnabled: true },
    });
    expect(retired.statusCode).toBe(400);
    expect(retired.json().error.code).toBe('PROVIDER_RETIRED');

    for (const [provider, model] of [
      ['gemini', 'virtual-try-on-001'],
      ['gemini-vertex', 'gemini-2.5-flash-image'],
      ['fashn', 'tryon-v2'],
    ] as const) {
      const refused = await server.app.inject({
        method: 'PUT',
        url: `/api/v1/admin/providers/tryon/${provider}`,
        headers: auth(),
        payload: { config: { model } },
      });
      expect(refused.statusCode).toBe(400);
      expect(refused.json().error.code).toBe('MODEL_NOT_ALLOWED');
    }

    const allowed = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/providers/tryon/gemini-vertex',
      headers: auth(),
      payload: { config: { model: 'gemini-3.1-flash-image', location: 'eu', imageSize: '1K' } },
    });
    expect(allowed.statusCode).toBe(200);
    expect(allowed.json().provider.modelAllowed).toBe(true);

    const routing = await server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/routing', headers: auth() });
    expect(routing.statusCode).toBe(200);
    expect(routing.json().spendLocked).toBe(true);
    expect(routing.json().providers.find((p: { provider: string }) => p.provider === 'vertex').status).toBe('retired');

    const badMulti = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/tryon/routing',
      headers: auth(),
      payload: { multiGarment: 'fashn', fallbacks: [] },
    });
    expect(badMulti.statusCode).toBe(400);
    expect(badMulti.json().error.code).toBe('NOT_MULTI_GARMENT');

    const badFallback = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/tryon/routing',
      headers: auth(),
      payload: { multiGarment: null, fallbacks: ['vertex'] },
    });
    expect(badFallback.statusCode).toBe(400);
    expect(badFallback.json().error.code).toBe('UNKNOWN_PROVIDER');

    const goodRouting = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/admin/tryon/routing',
      headers: auth(),
      payload: { multiGarment: 'gemini-vertex', fallbacks: ['gemini'] },
    });
    expect(goodRouting.statusCode).toBe(200);
    expect(goodRouting.json().routing).toEqual({ multiGarment: 'gemini-vertex', fallbacks: ['gemini'] });

    const flag = await server.app.inject({ method: 'PUT', url: '/api/v1/admin/flags/tryon', headers: auth(), payload: { enabled: false } });
    expect(flag.statusCode).toBe(200);
    const home = await server.app.inject({ method: 'GET', url: '/api/v1/home', headers: auth() });
    expect(home.json().quickActions.tryon.available).toBe(false);

    const audit = await server.app.inject({ method: 'GET', url: '/api/v1/admin/audit', headers: auth() });
    const actions = (audit.json().audit as Array<{ action: string }>).map((a) => a.action);
    expect(actions).toContain('admin.credits.grant');
    expect(actions).toContain('admin.provider.update');
    expect(actions).toContain('admin.tryon.routing');
  });
});
