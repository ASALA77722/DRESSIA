import { and, desc, eq, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { payments, plans, reviews, subscriptions, tryonJobs, users } from '../../db/schema';
import { badRequest, forbidden, notFound, serviceUnavailable, unauthorized } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import {
  APPLE_EU_STANDARD_RATE,
  APPLE_SMALL_BUSINESS_RATE,
  computePackEconomics,
  DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS,
  DEFAULT_VAT_RATE,
  STRIPE_EU_FIXED_CENTS,
  STRIPE_EU_PERCENT_RATE,
  unitTryOnCosts,
} from './economics';
import { claimReferralCode, getReferralSummary, settleReferralOnFirstPurchase } from './referrals';
import {
  activateSubscription,
  createStripeCheckoutSession,
  detectStripeMode,
  getStripeClient,
  handleStripeWebhookEvent,
} from './stripe';
import { isUserFreeTrialEligible } from './trial-guard';

const checkoutSchema = z.object({
  planId: z.string().trim().min(1).max(60),
  idempotencyKey: z.uuid().optional(),
});

const reviewSchema = z.object({
  rating: z.number().int().min(1).max(5),
  comment: z.string().trim().min(10, 'Votre avis doit contenir au moins 10 caractères.').max(500),
});

export function registerBillingRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;

  app.get('/billing/plans', { preHandler: requireAuth }, async (req) => {
    const { userId, role } = authOf(req);
    const isAdmin = role === 'admin';
    const [rows, usdToEur, vatRate, appleIapFeeRate, storageCostPerTryonEurCents, livePaymentsEnabled, eligible] = await Promise.all([
      ctx.db.select().from(plans).orderBy(plans.sortOrder),
      ctx.settings.getNumber('usd_to_eur', 0.92),
      ctx.settings.getNumber('vat_rate', DEFAULT_VAT_RATE),
      ctx.settings.getNumber('apple_iap_fee_rate', APPLE_SMALL_BUSINESS_RATE),
      ctx.settings.getNumber('storage_cost_per_tryon_eur_cents', DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS),
      ctx.settings.getValue<boolean>('payments_live_enabled', false),
      isUserFreeTrialEligible(ctx.db, userId),
    ]);

    // Seules les offres actives ET validées (non hypothétiques) sont visibles et achetables par les utilisateurs.
    const active = rows.filter((p) => p.isActive && !p.isHypothesis);
    const allPacks = rows.filter((p) => p.kind === 'pack' && p.credits > 0);
    const basePricePerCredit = allPacks.length ? Math.max(...allPacks.map((p) => p.priceCents / p.credits)) : 0;
    const bestPack = allPacks.reduce<(typeof allPacks)[number] | null>((best, p) => {
      if (!best) return p;
      return p.priceCents / p.credits < best.priceCents / best.credits ? p : best;
    }, null);

    const assumptions = { usdToEur, vatRate, appleIapFeeRate, storageCostPerTryonEurCents };
    const enrich = (p: (typeof rows)[number]) =>
      p.kind !== 'pack' || p.credits <= 0
        ? { ...p, economics: null }
        : { ...p, economics: computePackEconomics(p, basePricePerCredit, bestPack?.id ?? '', assumptions) };

    const enrichedActive = active.map(enrich);
    // Les tarifs proposés non validés restent strictement invisibles pour les clients ; seul l'admin peut prévisualiser les packs proposés.
    const previewPacks = isAdmin ? allPacks.filter((p) => !p.isActive || p.isHypothesis).map(enrich) : [];

    const stripeKey = ctx.config.secrets.stripeSecretKey;
    const stripeMode = detectStripeMode(stripeKey);
    const webEnabled = !!stripeKey && (stripeMode === 'test' || livePaymentsEnabled === true);
    const mobileEnabled = !!ctx.config.secrets.revenueCatWebhookSecret && livePaymentsEnabled === true;

    return {
      plans: enrichedActive,
      previewPacks,
      upcoming: [],
      notice: null,
      trial: {
        freeTryons: await ctx.settings.getNumber('free_monthly_generations', 3),
        oneTime: true,
        eligible,
      },
      unitCosts: unitTryOnCosts(assumptions),
      paymentMethods: {
        web: webEnabled ? 'stripe' : null,
        mobile: ctx.config.secrets.revenueCatWebhookSecret ? 'revenuecat' : null,
      },
      paymentChannels: {
        livePaymentsEnabled: livePaymentsEnabled === true,
        web: {
          provider: 'stripe',
          configured: !!stripeKey,
          mode: stripeMode,
          active: webEnabled,
          feePercent: STRIPE_EU_PERCENT_RATE * 100,
          feeFixedCents: STRIPE_EU_FIXED_CENTS,
          feeLabel: '1,5 % + 0,25 € (carte EEE standard)',
        },
        ios: {
          provider: 'revenuecat',
          configured: !!ctx.config.secrets.revenueCatWebhookSecret,
          active: mobileEnabled,
          smallBusinessFeePercent: APPLE_SMALL_BUSINESS_RATE * 100,
          standardEuFeePercent: APPLE_EU_STANDARD_RATE * 100,
          feeLabel: '15 % Small Business Program (ou 26 % standard UE sur App Store)',
        },
      },
    };
  });

  app.get('/billing/credits', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const [balance, history] = await Promise.all([ctx.ledger.balance(userId), ctx.ledger.history(userId, 50)]);
    return { ...balance, history };
  });

  app.get('/billing/payments', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await ctx.db
      .select({
        id: payments.id,
        provider: payments.provider,
        externalId: payments.externalId,
        planId: payments.planId,
        amountCents: payments.amountCents,
        stripeFeeCents: payments.stripeFeeCents,
        vatCents: payments.vatCents,
        netCents: payments.netCents,
        refundedCents: payments.refundedCents,
        currency: payments.currency,
        status: payments.status,
        paymentMethodType: payments.paymentMethodType,
        receiptUrl: payments.receiptUrl,
        failureMessage: payments.failureMessage,
        refundedAt: payments.refundedAt,
        livemode: payments.livemode,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt))
      .limit(100);
    return { payments: rows };
  });

  /**
   * Paiement Web (Stripe Checkout). Aucun paiement n'est simulé : sans clé Stripe, la route répond 503.
   * Une clé live (`sk_live_`) exige en plus l'activation explicite `payments_live_enabled = true`.
   */
  app.post('/billing/checkout', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(checkoutSchema, req.body);
    return createStripeCheckoutSession(ctx, userId, body.planId, body.idempotencyKey);
  });

  app.get('/billing/checkout/:sessionId', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const { sessionId } = parse(z.object({ sessionId: z.string().trim().min(1).max(200) }), req.params);
    const [payment] = await ctx.db
      .select({
        id: payments.id,
        externalId: payments.externalId,
        planId: payments.planId,
        amountCents: payments.amountCents,
        currency: payments.currency,
        status: payments.status,
        failureMessage: payments.failureMessage,
        receiptUrl: payments.receiptUrl,
        livemode: payments.livemode,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(and(eq(payments.userId, userId), eq(payments.provider, 'stripe'), eq(payments.externalId, sessionId)))
      .limit(1);
    if (!payment) throw notFound('PAYMENT_NOT_FOUND', 'Session de paiement introuvable.');
    return { payment };
  });

  app.post('/billing/webhook/stripe', async (req, reply) => {
    const stripe = getStripeClient(ctx);
    const secret = ctx.config.secrets.stripeWebhookSecret;
    if (!stripe || !secret) throw serviceUnavailable('BILLING_UNAVAILABLE', 'Webhook Stripe non configuré.');
    const signature = req.headers['stripe-signature'];
    if (typeof signature !== 'string' || !req.rawBody) throw badRequest('INVALID_SIGNATURE', 'Signature Stripe manquante.');
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.rawBody, signature, secret);
    } catch {
      throw badRequest('INVALID_SIGNATURE', 'Signature Stripe invalide.');
    }
    const result = await handleStripeWebhookEvent(ctx, stripe, event);
    return reply.code(200).send(result);
  });

  /** Achats intégrés iOS/Android (via RevenueCat). La signature est le jeton d'autorisation configuré côté RevenueCat. */
  app.post('/billing/webhook/revenuecat', async (req, reply) => {
    const secret = ctx.config.secrets.revenueCatWebhookSecret;
    if (!secret) throw serviceUnavailable('BILLING_UNAVAILABLE', 'Webhook RevenueCat non configuré.');
    if (req.headers.authorization !== `Bearer ${secret}`) throw unauthorized('INVALID_SIGNATURE', 'Signature RevenueCat invalide.');
    const body = parse(
      z.object({
        event: z.object({
          type: z.string(),
          app_user_id: z.string(),
          product_id: z.string(),
          transaction_id: z.string().optional(),
          original_transaction_id: z.string().optional(),
          expiration_at_ms: z.number().nullable().optional(),
          environment: z.string().optional(),
          store: z.string().optional(),
        }),
      }),
      req.body
    );
    const e = body.event;
    const userIdOk = z.uuid().safeParse(e.app_user_id);
    if (!userIdOk.success) return reply.code(202).send({ ignored: true, reason: 'app_user_id non reconnu' });
    const userId = userIdOk.data;
    const [plan] = await ctx.db.select().from(plans).where(eq(plans.id, e.product_id));
    if (!plan) return reply.code(202).send({ ignored: true, reason: 'produit inconnu' });
    const externalId = e.original_transaction_id ?? e.transaction_id ?? `${userId}:${e.product_id}`;
    const endsAt = e.expiration_at_ms ? new Date(e.expiration_at_ms) : null;

    if (plan.kind === 'pack') {
      if (e.type === 'NON_RENEWING_PURCHASE' && e.transaction_id) {
        const [insertedPayment] = await ctx.db
          .insert(payments)
          .values({
            userId,
            provider: `revenuecat:${(e.store ?? 'store').toLowerCase()}`,
            externalId: e.transaction_id,
            planId: plan.id,
            amountCents: plan.priceCents,
            currency: plan.currency,
            status: 'succeeded',
            idempotencyKey: `revenuecat:${e.transaction_id}`,
            raw: { environment: e.environment ?? null, store: e.store ?? null },
          })
          .onConflictDoNothing()
          .returning();
        await ctx.ledger.grant(userId, plan.credits, 'purchase', `revenuecat:${e.transaction_id}`, {
          description: `Achat ${plan.name}`,
          referenceType: 'payment',
          referenceId: e.transaction_id,
        });
        if (insertedPayment) {
          await settleReferralOnFirstPurchase(ctx, userId, insertedPayment.id).catch(() => undefined);
        }
      } else if (e.type === 'REFUND' && e.transaction_id) {
        await ctx.db
          .update(payments)
          .set({ status: 'refunded', updatedAt: new Date() })
          .where(eq(payments.idempotencyKey, `revenuecat:${e.transaction_id}`));
      }
    } else if (plan.kind === 'subscription') {
      if (e.type === 'INITIAL_PURCHASE' || e.type === 'RENEWAL' || e.type === 'PRODUCT_CHANGE' || e.type === 'UNCANCELLATION') {
        await activateSubscription(ctx, userId, 'revenuecat', externalId, plan.id, endsAt);
        if (e.transaction_id) {
          await ctx.db
            .insert(payments)
            .values({
              userId,
              provider: `revenuecat:${(e.store ?? 'store').toLowerCase()}`,
              externalId: e.transaction_id,
              planId: plan.id,
              amountCents: plan.priceCents,
              currency: plan.currency,
              status: 'succeeded',
              idempotencyKey: `revenuecat:${e.transaction_id}`,
              raw: { environment: e.environment ?? null, type: e.type },
            })
            .onConflictDoNothing();
        }
      } else if (e.type === 'EXPIRATION' || e.type === 'REFUND') {
        await ctx.db
          .update(subscriptions)
          .set({ status: 'expired', updatedAt: new Date() })
          .where(and(eq(subscriptions.provider, 'revenuecat'), eq(subscriptions.externalId, externalId)));
        await ctx.db.update(users).set({ plan: 'free', planExpiresAt: null }).where(eq(users.id, userId));
      }
    }
    await ctx.audit({ actorUserId: userId, action: `billing.revenuecat.${e.type.toLowerCase()}`, targetType: 'subscription', targetId: externalId });
    return reply.code(200).send({ received: true });
  });

  app.get('/billing/subscription', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await ctx.db.select().from(subscriptions).where(eq(subscriptions.userId, userId)).orderBy(desc(subscriptions.createdAt));
    const [user] = await ctx.db.select({ plan: users.plan, planExpiresAt: users.planExpiresAt }).from(users).where(eq(users.id, userId));
    const active = rows.find((r) => r.status === 'active' && (!r.currentPeriodEnd || r.currentPeriodEnd.getTime() > Date.now()));
    return { plan: user?.plan ?? 'free', planExpiresAt: user?.planExpiresAt ?? null, subscription: active ?? null, history: rows };
  });

  // ------------------------------------------------------------------ parrainage limité & contrôlé
  app.get('/billing/referral', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return getReferralSummary(ctx, userId);
  });

  app.post('/billing/referral/claim', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(z.object({ code: z.string().trim().min(3).max(32) }), req.body);
    const referral = await claimReferralCode(ctx, userId, body.code);
    return {
      ok: true,
      referral: {
        id: referral.id,
        status: referral.status,
        referrerCredits: referral.referrerCredits,
        refereeCredits: referral.refereeCredits,
      },
      message: 'Code enregistré : votre bonus de bienvenue sera crédité automatiquement lors de votre premier achat de pack.',
    };
  });

  // ------------------------------------------------------------------ avis authentiques (uniquement après essayage réussi)
  app.get('/billing/reviews', { preHandler: requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const [rows, tryonCountRow, myReviewRows] = await Promise.all([
      ctx.db
        .select({
          id: reviews.id,
          authorName: reviews.authorName,
          rating: reviews.rating,
          comment: reviews.comment,
          verifiedTryonsCount: reviews.verifiedTryonsCount,
          createdAt: reviews.createdAt,
        })
        .from(reviews)
        .where(eq(reviews.isPublished, true))
        .orderBy(desc(reviews.createdAt))
        .limit(30),
      ctx.db
        .select({ v: sql<number>`count(*)::int` })
        .from(tryonJobs)
        .where(and(eq(tryonJobs.userId, userId), eq(tryonJobs.status, 'succeeded'))),
      ctx.db.select().from(reviews).where(eq(reviews.userId, userId)).limit(1),
    ]);

    const totalCount = rows.length;
    const averageRating =
      totalCount > 0 ? Math.round((rows.reduce((sum, r) => sum + r.rating, 0) / totalCount) * 10) / 10 : null;
    const succeededTryons = tryonCountRow[0]?.v ?? 0;

    return {
      reviews: rows,
      averageRating,
      totalCount,
      canReview: succeededTryons > 0,
      succeededTryons,
      myReview: myReviewRows[0] ?? null,
    };
  });

  app.post('/billing/reviews', { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req, reply) => {
    const { userId } = authOf(req);
    const body = parse(reviewSchema, req.body);
    const [tryonCountRow] = await ctx.db
      .select({ v: sql<number>`count(*)::int` })
      .from(tryonJobs)
      .where(and(eq(tryonJobs.userId, userId), eq(tryonJobs.status, 'succeeded')));
    const verifiedTryonsCount = tryonCountRow?.v ?? 0;
    if (verifiedTryonsCount < 1) {
      throw forbidden('TRYON_REQUIRED', 'Réalisez au moins un essayage réussi avant de publier un avis authentique.');
    }

    const [user] = await ctx.db.select({ displayName: users.displayName }).from(users).where(eq(users.id, userId)).limit(1);
    const authorName = (user?.displayName?.trim() || 'Membre DRESSIA').slice(0, 40);

    const [saved] = await ctx.db
      .insert(reviews)
      .values({
        userId,
        authorName,
        rating: body.rating,
        comment: body.comment,
        verifiedTryonsCount,
        isPublished: true,
      })
      .onConflictDoUpdate({
        target: reviews.userId,
        set: {
          authorName,
          rating: body.rating,
          comment: body.comment,
          verifiedTryonsCount,
          updatedAt: new Date(),
        },
      })
      .returning();

    return reply.code(201).send({ review: saved });
  });
}
