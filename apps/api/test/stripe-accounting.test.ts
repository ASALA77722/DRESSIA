import { eq } from 'drizzle-orm';
import Stripe from 'stripe';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { payments, plans, payouts, stripeWebhookEvents, users } from '../src/db/schema';
import { createTestServer, registerUser, type TestServer } from './helpers';

function signStripeEvent(event: Record<string, unknown>, secret = 'whsec_test_secret') {
  const payload = JSON.stringify(event);
  const stripe = new Stripe('sk_test_fake');
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret });
  return { payload, signature };
}

describe('Stripe Checkout test-mode, webhooks, remboursements, versements bancaires et comptabilité', () => {
  let server: TestServer;
  let adminToken: string;
  let adminId: string;
  let buyerToken: string;
  let buyerId: string;

  beforeAll(async () => {
    server = await createTestServer({
      secrets: {
        stripeSecretKey: 'sk_test_fake',
        stripeWebhookSecret: 'whsec_test_secret',
      },
    });
    ({ token: adminToken, userId: adminId } = await registerUser(server, 'admin-stripe@exemple.fr'));
    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, adminId));
    ({ token: buyerToken, userId: buyerId } = await registerUser(server, 'acheteur-stripe@exemple.fr'));

    // Activation temporaire d'un pack en test unitaire (sans toucher aux données de prod) pour vérifier tout le flux d'achat.
    await server.handle.db
      .update(plans)
      .set({ isActive: true, isHypothesis: false })
      .where(eq(plans.id, 'pack_30'));
  });

  afterAll(async () => server.close());

  it('expose le statut Stripe en mode test sans fuiter la clé secrète et fournit la checklist légale', async () => {
    const res = await server.app.inject({
      method: 'GET',
      url: '/api/v1/admin/stripe/status',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.mode).toBe('test');
    expect(body.configured).toBe(true);
    expect(body.webhookConfigured).toBe(true);
    expect(body.livePaymentsEnabled).toBe(false);
    expect(body.checkoutReady).toBe(true);
    expect(body.webhookUrl).toBe('http://localhost:4000/api/v1/billing/webhook/stripe');
    expect(body.legalActivationChecklist).toHaveLength(5);
    expect(res.body).not.toContain('sk_test_fake');
  });

  it('verrouille une clé live tant que payments_live_enabled reste à false', async () => {
    const liveServer = await createTestServer({
      secrets: { stripeSecretKey: 'sk_live_locked_test', stripeWebhookSecret: 'whsec_live_test' },
    });
    const { token } = await registerUser(liveServer, 'live-lock@exemple.fr');
    await liveServer.handle.db.update(plans).set({ isActive: true, isHypothesis: false }).where(eq(plans.id, 'pack_10'));

    const res = await liveServer.app.inject({
      method: 'POST',
      url: '/api/v1/billing/checkout',
      headers: { authorization: `Bearer ${token}` },
      payload: { planId: 'pack_10' },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('BILLING_LOCKED');
    await liveServer.close();
  });

  it('n’attribue aucun crédit si payment_status != paid puis crédite une seule fois sur confirmation et gère les remboursements', async () => {
    await server.handle.db.insert(payments).values({
      userId: buyerId,
      provider: 'stripe',
      externalId: 'cs_test_pack30',
      planId: 'pack_30',
      amountCents: 499,
      currency: 'EUR',
      status: 'pending',
      paymentIntentId: 'pi_test_pack30',
      idempotencyKey: 'stripe:session:cs_test_pack30',
    });

    // 1. Paiement différé non encore payé : ne crédite rien.
    const unpaid = signStripeEvent({
      id: 'evt_unpaid_1',
      object: 'event',
      type: 'checkout.session.completed',
      livemode: false,
      data: {
        object: {
          id: 'cs_test_pack30',
          object: 'checkout.session',
          payment_status: 'unpaid',
          payment_intent: 'pi_test_pack30',
          metadata: { userId: buyerId, planId: 'pack_30' },
          amount_total: 499,
          currency: 'eur',
          mode: 'payment',
        },
      },
    });
    const unpaidRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': unpaid.signature },
      payload: unpaid.payload,
    });
    expect(unpaidRes.statusCode).toBe(200);

    let balanceRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/billing/credits',
      headers: { authorization: `Bearer ${buyerToken}` },
    });
    expect(balanceRes.json().balance).toBe(0);

    // 2. Confirmation réelle (async_payment_succeeded) + rejeu du même événement : crédite exactement 30 crédits une seule fois.
    const paid = signStripeEvent({
      id: 'evt_paid_1',
      object: 'event',
      type: 'checkout.session.async_payment_succeeded',
      livemode: false,
      data: {
        object: {
          id: 'cs_test_pack30',
          object: 'checkout.session',
          payment_status: 'paid',
          payment_intent: 'pi_test_pack30',
          payment_method_types: ['card'],
          metadata: { userId: buyerId, planId: 'pack_30' },
          amount_total: 499,
          currency: 'eur',
          mode: 'payment',
        },
      },
    });
    for (let i = 0; i < 2; i++) {
      const ok = await server.app.inject({
        method: 'POST',
        url: '/api/v1/billing/webhook/stripe',
        headers: { 'content-type': 'application/json', 'stripe-signature': paid.signature },
        payload: paid.payload,
      });
      expect(ok.statusCode).toBe(200);
      if (i === 1) expect(ok.json().duplicate).toBe(true);
    }

    balanceRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/billing/credits',
      headers: { authorization: `Bearer ${buyerToken}` },
    });
    expect(balanceRes.json().balance).toBe(30);

    // Consultation du statut par l'acheteur autorisée, refusée pour un autre utilisateur.
    const checkOwn = await server.app.inject({
      method: 'GET',
      url: '/api/v1/billing/checkout/cs_test_pack30',
      headers: { authorization: `Bearer ${buyerToken}` },
    });
    expect(checkOwn.statusCode).toBe(200);
    expect(checkOwn.json().payment.status).toBe('succeeded');

    const checkOther = await server.app.inject({
      method: 'GET',
      url: '/api/v1/billing/checkout/cs_test_pack30',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(checkOther.statusCode).toBe(404);

    // Vérification comptable : TVA (83 ct), frais Stripe (Math.round(499*0.015)+25 = 32 ct), net (384 ct).
    const [paidRow] = await server.handle.db.select().from(payments).where(eq(payments.externalId, 'cs_test_pack30'));
    expect(paidRow!.vatCents).toBe(83);
    expect(paidRow!.stripeFeeCents).toBe(32);
    expect(paidRow!.netCents).toBe(384);

    // 3. Paiement échoué séparé : enregistré en failed, 0 crédit accordé.
    await server.handle.db.insert(payments).values({
      userId: buyerId,
      provider: 'stripe',
      externalId: 'cs_test_failed',
      planId: 'pack_10',
      amountCents: 199,
      currency: 'EUR',
      status: 'pending',
      paymentIntentId: 'pi_test_failed',
      idempotencyKey: 'stripe:session:cs_test_failed',
    });
    const failed = signStripeEvent({
      id: 'evt_failed_1',
      object: 'event',
      type: 'payment_intent.payment_failed',
      livemode: false,
      data: {
        object: {
          id: 'pi_test_failed',
          object: 'payment_intent',
          last_payment_error: { code: 'card_declined', message: 'Votre carte a été refusée.' },
        },
      },
    });
    const failedRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': failed.signature },
      payload: failed.payload,
    });
    expect(failedRes.statusCode).toBe(200);
    const [failedRow] = await server.handle.db.select().from(payments).where(eq(payments.externalId, 'cs_test_failed'));
    expect(failedRow!.status).toBe('failed');
    expect(failedRow!.failureMessage).toBe('Votre carte a été refusée.');

    // 4. Versements bancaires automatiques Stripe (payout.in_transit -> payout.paid).
    for (const ev of [
      { id: 'evt_po_1', type: 'payout.created', status: 'in_transit', amount: 384 },
      { id: 'evt_po_2', type: 'payout.paid', status: 'paid', amount: 384 },
    ]) {
      const po = signStripeEvent({
        id: ev.id,
        object: 'event',
        type: ev.type,
        livemode: false,
        data: {
          object: {
            id: 'po_test_1',
            object: 'payout',
            amount: ev.amount,
            currency: 'eur',
            status: ev.status,
            method: 'standard',
            arrival_date: Math.floor(Date.now() / 1000) + 86400,
            livemode: false,
          },
        },
      });
      const poRes = await server.app.inject({
        method: 'POST',
        url: '/api/v1/billing/webhook/stripe',
        headers: { 'content-type': 'application/json', 'stripe-signature': po.signature },
        payload: po.payload,
      });
      expect(poRes.statusCode).toBe(200);
    }

    const payoutsRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/admin/payouts',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(payoutsRes.statusCode).toBe(200);
    expect(payoutsRes.json().summary.paidEurCents).toBe(384);

    // Vérification des 7 postes comptables sur /admin/profitability avant remboursement.
    const profBefore = await server.app.inject({
      method: 'GET',
      url: '/api/v1/admin/profitability',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(profBefore.statusCode).toBe(200);
    const accBefore = profBefore.json().accounting;
    expect(accBefore.paidByCustomersEurCents).toBe(499);
    expect(accBefore.stripeFeesEurCents).toBe(32);
    expect(accBefore.vatEurCents).toBe(83);
    expect(accBefore.refundedEurCents).toBe(0);
    expect(accBefore.bankPayouts.paidEurCents).toBe(384);
    expect(accBefore.remainingAmountEurCents).toBe(384);

    // 5. Remboursement Stripe via webhook charge.refunded : marque refunded et retire les crédits non consommés.
    const refunded = signStripeEvent({
      id: 'evt_refund_1',
      object: 'event',
      type: 'charge.refunded',
      livemode: false,
      data: {
        object: {
          id: 'ch_test_1',
          object: 'charge',
          payment_intent: 'pi_test_pack30',
          amount_refunded: 499,
        },
      },
    });
    const refRes = await server.app.inject({
      method: 'POST',
      url: '/api/v1/billing/webhook/stripe',
      headers: { 'content-type': 'application/json', 'stripe-signature': refunded.signature },
      payload: refunded.payload,
    });
    expect(refRes.statusCode).toBe(200);

    balanceRes = await server.app.inject({
      method: 'GET',
      url: '/api/v1/billing/credits',
      headers: { authorization: `Bearer ${buyerToken}` },
    });
    expect(balanceRes.json().balance).toBe(0);

    const profAfter = await server.app.inject({
      method: 'GET',
      url: '/api/v1/admin/profitability',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(profAfter.json().accounting.refundedEurCents).toBe(499);
    expect(profAfter.json().accounting.paidByCustomersEurCents).toBe(0);

    // Vérifie qu'aucun doublon d'événement webhook n'est enregistré.
    const events = await server.handle.db.select().from(stripeWebhookEvents);
    expect(events.length).toBe(6);
    const payoutRows = await server.handle.db.select().from(payouts);
    expect(payoutRows).toHaveLength(1);
    expect(payoutRows[0]!.status).toBe('paid');
  });
});
