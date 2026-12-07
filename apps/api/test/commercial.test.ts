import { eq } from 'drizzle-orm';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payments, users } from '../src/db/schema';
import {
  appleIapFeeCents,
  computePackEconomics,
  computeSubscriptionEconomics,
  splitVat,
  stripeFeeCents,
  unitTryOnCosts,
} from '../src/modules/billing/economics';
import { canonicalEmail, isDisposableEmail } from '../src/modules/billing/trial-guard';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

describe('système commercial, rentabilité, anti-abus, parrainage et avis', () => {
  let server: TestServer;
  let adminToken: string;
  let adminId: string;
  let resultImage: Buffer;

  beforeAll(async () => {
    server = await createTestServer({ secrets: { stripeSecretKey: 'sk_live_locked_test', stripeWebhookSecret: 'whsec_test_secret' } });
    ({ token: adminToken, userId: adminId } = await registerUser(server, 'admin-com@exemple.fr'));
    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, adminId));
    await server.ctx.providers.save('tryon', 'fashn', { isEnabled: true, secret: 'fashn-key', config: { pollIntervalMs: 1, statusMinIntervalMs: 0 } }, null);
    await server.ctx.providers.save('tryon', 'fashn-max', { isEnabled: true, secret: 'fashn-key', config: { pollIntervalMs: 1, statusMinIntervalMs: 0 } }, null);
    await server.ctx.settings.set('tryon_spend_lock', false);
    resultImage = await solidImage('#445566');
  });
  afterAll(async () => server.close());

  const authOf = (t: string) => ({ authorization: `Bearer ${t}` });

  it('calcule exactement les coûts FASHN, TVA, frais Stripe vs Apple iOS et marge contributive par pack', () => {
    const units = unitTryOnCosts({ usdToEur: 0.92, vatRate: 0.2, storageCostPerTryonEurCents: 0.5 });
    expect(units.standard.fashnCredits).toBe(1);
    expect(units.standard.fashnCostUsdCents).toBe(7.5);
    expect(units.standard.fashnCostEurCents).toBe(6.9);
    expect(units.hdBalanced1k.fashnCredits).toBe(2);
    expect(units.hdBalanced1k.dressiaCreditsRequired).toBe(2);
    expect(units.hdBalanced1k.fashnCostUsdCents).toBe(15);
    expect(units.freeTrial3Standard.fashnCostUsdCents).toBe(22.5);
    expect(units.freeTrial3Standard.fashnCostEurCents).toBe(20.7);

    expect(splitVat(199, 0.2)).toEqual({ exVatCents: 166, vatCents: 33 });
    expect(stripeFeeCents(199)).toBe(28);
    expect(appleIapFeeCents(199, 0.2, 0.15)).toBe(25);
    expect(appleIapFeeCents(1199, 0.2, 0.26)).toBe(260);

    const base = 199 / 10;
    const p10 = computePackEconomics({ id: 'pack_10', name: '10', priceCents: 199, credits: 10, currency: 'EUR' }, base, 'pack_75');
    const p30 = computePackEconomics({ id: 'pack_30', name: '30', priceCents: 499, credits: 30, currency: 'EUR' }, base, 'pack_75');
    const p75 = computePackEconomics({ id: 'pack_75', name: '75', priceCents: 1199, credits: 75, currency: 'EUR' }, base, 'pack_75');

    expect(p10.pricePerTryonCents).toBe(19.9);
    expect(p30.pricePerTryonCents).toBe(16.63);
    expect(p30.savingsVsBaseCents).toBe(98);
    expect(p75.pricePerTryonCents).toBe(15.99);
    expect(p75.isBestValue).toBe(true);
    expect(p75.savingsVsBasePct).toBe(20);
    expect(p75.savingsVsBaseCents).toBe(294);
    expect(p10.channels.webStripe.contributionMarginCents).toBeGreaterThan(0);
    expect(p30.channels.iosSmallBusiness15.contributionMarginCents).toBeGreaterThan(0);
    expect(p75.channels.iosStandardEu26.contributionMarginCents).toBeGreaterThan(0);
    expect(p75.disclaimer).toContain('Ne constitue pas un bénéfice net');

    const sub = computeSubscriptionEconomics(799, 40);
    expect(sub.exVatCents).toBe(666);
    expect(sub.vatCents).toBe(133);
    expect(sub.scenarios[0]!.channels.webStripe.contributionMarginCents).toBe(308);
    expect(sub.scenarios[2]!.channels.iosSmallBusiness15.contributionMarginCents).toBeLessThan(0);
    expect(sub.scenarios[2]!.channels.iosStandardEu26.contributionMarginCents).toBeLessThan(0);
  });

  it('prévisualise les packs proposés uniquement pour l’admin et les cache aux clients', async () => {
    const regular = await registerUser(server, 'client-normal@exemple.fr');
    const clientPlans = await server.app.inject({ method: 'GET', url: '/api/v1/billing/plans', headers: authOf(regular.token) });
    expect(clientPlans.json().plans.map((p: { id: string }) => p.id)).toEqual(['free']);
    expect(clientPlans.json().previewPacks).toEqual([]);
    expect(clientPlans.json().upcoming).toEqual([]);

    const adminPlans = await server.app.inject({ method: 'GET', url: '/api/v1/billing/plans', headers: authOf(adminToken) });
    expect(adminPlans.json().previewPacks.map((p: { id: string }) => p.id)).toEqual(['pack_10', 'pack_30', 'pack_75']);
    expect(adminPlans.json().previewPacks.find((p: { id: string }) => p.id === 'pack_75').economics.savingsVsBaseCents).toBe(294);
  });

  it('bloque les paiements réels tant que payments_live_enabled n’est pas activé', async () => {
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/checkout',
      headers: authOf(adminToken),
      payload: { planId: 'pack_10' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('BILLING_LOCKED');
  });

  it('protège contre les abus de comptes multiples (+alias, points Gmail, domaine jetable)', async () => {
    expect(canonicalEmail('J.Doe+promo@gmail.com')).toBe('jdoe@gmail.com');
    expect(isDisposableEmail('test@yopmail.com')).toBe(true);

    const first = await registerUser(server, 'alice.dupont@gmail.com');
    const q1 = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: authOf(first.token) });
    expect(q1.json()).toMatchObject({ limit: 3, remaining: 3, oneTime: true, eligible: true });

    const alias = await registerUser(server, 'alicedupont+deux@gmail.com');
    const q2 = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: authOf(alias.token) });
    expect(q2.json()).toMatchObject({ limit: 0, remaining: 0, eligible: false });

    const disposable = await registerUser(server, 'spam@yopmail.com');
    const q3 = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/quota', headers: authOf(disposable.token) });
    expect(q3.json()).toMatchObject({ limit: 0, remaining: 0, eligible: false });
  });

  it('facture un essayage HD à son coût réel en crédits (jamais comme 1 essayage standard) et autorise un avis authentique après réussite', async () => {
    const u = await registerUser(server, 'hduser@exemple.fr');
    const auth = authOf(u.token);

    // Avis refusé avant tout essayage réussi
    const deniedReview = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/reviews',
      headers: auth,
      payload: { rating: 5, comment: 'Très belle application pour tester mes tenues.' },
    });
    expect(deniedReview.statusCode).toBe(403);
    expect(deniedReview.json().error.code).toBe('TRYON_REQUIRED');

    const person = await uploadFile(server, u.token, 'person', await solidImage('#D9B99B', 300, 600));
    const gf = await uploadFile(server, u.token, 'garment', await solidImage('#112233'));
    const garmentRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth,
      payload: { fileId: gf.id, category: 't-shirts', color: 'bleu', name: 'Chemise test' },
    });
    const garmentId = garmentRes.json().garment.id as string;

    // HD sans crédits achetés : refusé (les 3 essais gratuits sont uniquement pour le mode Standard)
    const hdNoCredits = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth,
      payload: { personFileId: person.id, garmentIds: [garmentId], quality: 'hd', confirm: true },
    });
    expect(hdNoCredits.statusCode).toBe(402);

    // Offrons 5 crédits achetés et lançons un essayage HD (Balanced 1K = 2 crédits)
    await server.ctx.ledger.grant(u.userId, 5, 'purchase', 'test:hd:grant5');
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: 'hd-job-1' });
      if (url.includes('/v1/status/')) {
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${resultImage.toString('base64')}`] }, 200, {
          'x-fashn-credits-used': '2',
        });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const hdOk = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth,
      payload: { personFileId: person.id, garmentIds: [garmentId], quality: 'hd', confirm: true },
    });
    expect(hdOk.statusCode).toBe(202);
    const hdJobId = hdOk.json().job.id as string;
    const jobRes = await server.app.inject({ method: 'GET', url: `/api/v1/tryon/${hdJobId}`, headers: auth });
    expect(jobRes.json().job.status).toBe('succeeded');
    expect(jobRes.json().job.creditsCharged).toBe(2);

    const creditsAfter = await server.app.inject({ method: 'GET', url: '/api/v1/billing/credits', headers: auth });
    expect(creditsAfter.json().balance).toBe(3);

    // Maintenant l'avis authentique est autorisé et publié
    const okReview = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/reviews',
      headers: auth,
      payload: { rating: 5, comment: 'Rendu très réaliste sur ma chemise, interface claire.' },
    });
    expect(okReview.statusCode).toBe(201);
    const reviewsList = await server.app.inject({ method: 'GET', url: '/api/v1/billing/reviews', headers: auth });
    expect(reviewsList.json().totalCount).toBe(1);
    expect(reviewsList.json().averageRating).toBe(5);
  });

  it('gère le parrainage limité après 1er achat réel et alimente le tableau de rentabilité admin', async () => {
    const referrer = await registerUser(server, 'parrain@exemple.fr');
    const refInfo = await server.app.inject({ method: 'GET', url: '/api/v1/billing/referral', headers: authOf(referrer.token) });
    const code = refInfo.json().code as string;
    expect(code).toMatch(/^DRS-/);

    const referee = await registerUser(server, 'filleul@exemple.fr');
    const claim = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/referral/claim',
      headers: authOf(referee.token),
      payload: { code },
    });
    expect(claim.statusCode).toBe(200);

    // Avant achat : 0 bonus attribué
    expect((await server.ctx.ledger.balance(referrer.userId)).balance).toBe(0);

    // Paiement confirmé Stripe pour le filleul (pack_30 à 4,99 €)
    await server.handle.db.insert(payments).values({
      userId: referee.userId,
      provider: 'stripe',
      externalId: 'cs_ref_1',
      planId: 'pack_30',
      amountCents: 499,
      currency: 'EUR',
      status: 'pending',
      idempotencyKey: 'stripe:session:cs_ref_1',
    });
    const payload = JSON.stringify({
      id: 'evt_ref_1',
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_ref_1',
          object: 'checkout.session',
          metadata: { userId: referee.userId, planId: 'pack_30' },
          amount_total: 499,
          currency: 'eur',
          mode: 'payment',
        },
      },
    });
    const sig = new Stripe('sk_live_locked_test').webhooks.generateTestHeaderString({ payload, secret: 'whsec_test_secret' });
    const wh = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': sig },
      payload,
    });
    expect(wh.statusCode).toBe(200);

    // Parrain : +2 crédits, Filleul : 30 + 1 = 31 crédits
    expect((await server.ctx.ledger.balance(referrer.userId)).balance).toBe(2);
    expect((await server.ctx.ledger.balance(referee.userId)).balance).toBe(31);

    // Tableau de rentabilité admin
    const prof = await server.app.inject({ method: 'GET', url: '/api/v1/admin/profitability', headers: authOf(adminToken) });
    expect(prof.statusCode).toBe(200);
    const data = prof.json();
    expect(data.users.paidUsers).toBe(1);
    expect(data.users.freeUsers).toBeGreaterThanOrEqual(4);
    expect(data.users.conversionRatePct).toBeGreaterThan(0);
    expect(data.users.blockedAbuseAttempts).toBe(2);
    expect(data.tryons.hdTryons).toBe(1);
    expect(data.costs.fashnActualUsdCents).toBeGreaterThan(0);
    expect(data.revenue.grossEurCents).toBe(499);
    expect(data.revenue.byChannel.webStripe.count).toBe(1);
    expect(data.profitability.disclaimer).toContain('Ne constitue pas un bénéfice net');
    expect(data.packEconomics).toHaveLength(3);
    expect(data.subscriptionEconomics.priceCents).toBe(799);
    expect(data.subscriptionEconomics.scenarios).toHaveLength(3);
  });

  it('empêche de dépasser 3 essais gratuits en parallèle, ne débite pas sur échec et bloque la ré-inscription après suppression', async () => {
    const raceUser = await registerUser(server, 'race-free@exemple.fr');
    const auth = authOf(raceUser.token);
    const person = await uploadFile(server, raceUser.token, 'person', await solidImage('#D9B99B', 300, 600));
    const gf = await uploadFile(server, raceUser.token, 'garment', await solidImage('#223344'));
    const garmentRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth,
      payload: { fileId: gf.id, category: 't-shirts', color: 'bleu', name: 'Top course' },
    });
    const garmentId = garmentRes.json().garment.id as string;

    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ id: `race-${Math.random()}` });
      if (url.includes('/v1/status/')) {
        return json({ status: 'completed', output: [`data:image/jpeg;base64,${resultImage.toString('base64')}`] }, 200, {
          'x-fashn-credits-used': '1',
        });
      }
      throw new Error(`URL inattendue : ${url}`);
    };

    const responses = await Promise.all(
      Array.from({ length: 5 }, () =>
        server.app.inject({
          method: 'POST',
          url: '/api/v1/tryon',
          headers: auth,
          payload: { personFileId: person.id, garmentIds: [garmentId], confirm: true },
        })
      )
    );
    expect(responses.filter((r) => r.statusCode === 202)).toHaveLength(3);
    expect(responses.filter((r) => r.statusCode === 402)).toHaveLength(2);

    // Vérifier qu'un échec ne débite pas de crédit acheté
    await server.ctx.ledger.grant(raceUser.userId, 2, 'purchase', 'test:race:grant2');
    server.ctx.fetchImpl = async (url) => {
      if (url.endsWith('/v1/run')) return json({ error: { message: 'FASHN error' } }, 500);
      throw new Error(`URL inattendue : ${url}`);
    };
    const failedHd = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth,
      payload: { personFileId: person.id, garmentIds: [garmentId], quality: 'hd', confirm: true },
    });
    expect(failedHd.statusCode).toBe(202);
    const balAfterFail = await server.ctx.ledger.balance(raceUser.userId);
    expect(balAfterFail.balance).toBe(2);
    expect(balAfterFail.held).toBe(0);

    // Suppression du compte puis ré-inscription avec le même e-mail -> 0 essai gratuit
    const delRes = await server.app.inject({
      method: 'DELETE',
      url: '/api/v1/profile',
      headers: auth,
      payload: { password: 'MotDePasse!Solide1', confirm: 'SUPPRIMER' },
    });
    expect(delRes.statusCode).toBe(200);
    const recreated = await registerUser(server, 'race-free@exemple.fr');
    const qRecreated = await server.app.inject({
      method: 'GET',
      url: '/api/v1/tryon/quota',
      headers: authOf(recreated.token),
    });
    expect(qRecreated.json()).toMatchObject({ limit: 0, remaining: 0, eligible: false });
  });

  it('empêche l’auto-parrainage', async () => {
    const code = (await server.app.inject({ method: 'GET', url: '/api/v1/billing/referral', headers: authOf(adminToken) })).json()
      .code as string;

    const selfClaim = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/referral/claim',
      headers: authOf(adminToken),
      payload: { code },
    });
    expect(selfClaim.statusCode).toBe(400);
  });
});
