import { and, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { payments, plans, subscriptions, users } from '../../db/schema';
import { badRequest, notFound, serviceUnavailable, unauthorized } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';

const checkoutSchema = z.object({
  planId: z.string().trim().min(1).max(60),
  idempotencyKey: z.uuid().optional(),
});

function stripeClient(ctx: AppContext): Stripe | null {
  const key = ctx.config.secrets.stripeSecretKey;
  return key ? new Stripe(key) : null;
}

/** Fin de période d'un abonnement Stripe, compatible avec les versions récentes de l'API. */
function periodEnd(sub: Stripe.Subscription): Date | null {
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  const item = sub.items?.data?.[0] as unknown as { current_period_end?: number } | undefined;
  const ts = legacy ?? item?.current_period_end;
  return typeof ts === 'number' ? new Date(ts * 1000) : null;
}

async function activateSubscription(
  ctx: AppContext,
  userId: string,
  provider: string,
  externalId: string,
  planId: string,
  endsAt: Date | null
): Promise<void> {
  await ctx.db
    .insert(subscriptions)
    .values({
      userId,
      provider,
      externalId,
      planId,
      status: 'active',
      currentPeriodStart: new Date(),
      currentPeriodEnd: endsAt,
    })
    .onConflictDoUpdate({
      target: [subscriptions.provider, subscriptions.externalId],
      set: { status: 'active', planId, currentPeriodEnd: endsAt, updatedAt: new Date() },
    });
  await ctx.db.update(users).set({ plan: 'premium', planExpiresAt: endsAt, updatedAt: new Date() }).where(eq(users.id, userId));
}

export function registerBillingRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAuth } = guards;

  app.get('/billing/plans', { preHandler: requireAuth }, async () => {
    const rows = await ctx.db.select().from(plans).orderBy(plans.sortOrder);
    const active = rows.filter((p) => p.isActive);
    return {
      plans: active,
      // Offres désactivées : affichées à titre informatif, jamais achetables tant qu'elles ne sont pas activées.
      upcoming: rows.filter((p) => !p.isActive),
      notice: rows.some((p) => p.isHypothesis)
        ? 'Certains tarifs sont des hypothèses de travail : ils doivent être validés avant toute commercialisation.'
        : null,
      paymentMethods: {
        web: ctx.config.secrets.stripeSecretKey ? 'stripe' : null,
        mobile: ctx.config.secrets.revenueCatWebhookSecret ? 'revenuecat' : null,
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
        planId: payments.planId,
        amountCents: payments.amountCents,
        currency: payments.currency,
        status: payments.status,
        createdAt: payments.createdAt,
      })
      .from(payments)
      .where(eq(payments.userId, userId))
      .orderBy(desc(payments.createdAt))
      .limit(100);
    return { payments: rows };
  });

  /** Paiement Web (Stripe Checkout). Aucun paiement n'est simulé : sans clé Stripe, la route répond 503. */
  app.post('/billing/checkout', { preHandler: requireAuth, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(checkoutSchema, req.body);
    const stripe = stripeClient(ctx);
    if (!stripe) {
      throw serviceUnavailable('BILLING_UNAVAILABLE', 'Le paiement n’est pas configuré (clé Stripe absente). Aucun montant n’a été débité.');
    }
    const [plan] = await ctx.db.select().from(plans).where(and(eq(plans.id, body.planId), eq(plans.isActive, true)));
    if (!plan || plan.kind === 'free') throw notFound('PLAN_NOT_FOUND', 'Offre introuvable.');

    const idempotencyKey = `checkout:${userId}:${plan.id}:${body.idempotencyKey ?? crypto.randomUUID()}`;
    const base = ctx.config.publicBaseUrl;
    const session = await stripe.checkout.sessions.create(
      {
        mode: plan.kind === 'subscription' ? 'subscription' : 'payment',
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: plan.currency.toLowerCase(),
              unit_amount: plan.priceCents,
              product_data: { name: `${ctx.config.brandName} — ${plan.name}` },
              ...(plan.kind === 'subscription' ? { recurring: { interval: 'month' as const } } : {}),
            },
          },
        ],
        client_reference_id: userId,
        metadata: { userId, planId: plan.id },
        success_url: `${base}/billing/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${base}/billing/cancel`,
      },
      { idempotencyKey }
    );
    await ctx.db
      .insert(payments)
      .values({
        userId,
        provider: 'stripe',
        externalId: session.id,
        planId: plan.id,
        amountCents: plan.priceCents,
        currency: plan.currency,
        status: 'pending',
        idempotencyKey: `stripe:session:${session.id}`,
      })
      .onConflictDoNothing();
    return { url: session.url, sessionId: session.id };
  });

  app.post('/billing/webhook/stripe', async (req, reply) => {
    const stripe = stripeClient(ctx);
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

    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId = session.metadata?.userId;
      const planId = session.metadata?.planId;
      const [payment] = await ctx.db.select().from(payments).where(eq(payments.externalId, session.id));
      if (userId && planId && payment && payment.status !== 'succeeded') {
        const [plan] = await ctx.db.select().from(plans).where(eq(plans.id, planId));
        if (plan) {
          await ctx.db
            .update(payments)
            .set({
              status: 'succeeded',
              amountCents: session.amount_total ?? plan.priceCents,
              currency: (session.currency ?? plan.currency).toUpperCase(),
              raw: { eventId: event.id, mode: session.mode },
              updatedAt: new Date(),
            })
            .where(eq(payments.id, payment.id));
          if (plan.kind === 'pack' && plan.credits > 0) {
            // Clé d'idempotence = événement Stripe : un même paiement ne crédite jamais deux fois.
            await ctx.ledger.grant(userId, plan.credits, 'purchase', `stripe:${event.id}`, {
              description: `Achat ${plan.name}`,
              referenceType: 'payment',
              referenceId: payment.id,
            });
          } else if (plan.kind === 'subscription' && typeof session.subscription === 'string') {
            const sub = await stripe.subscriptions.retrieve(session.subscription);
            await activateSubscription(ctx, userId, 'stripe', sub.id, plan.id, periodEnd(sub));
          }
          await ctx.audit({ actorUserId: userId, action: 'billing.payment_succeeded', targetType: 'payment', targetId: payment.id, metadata: { planId } });
        }
      }
    } else if (event.type === 'invoice.paid') {
      const invoice = event.data.object as Stripe.Invoice;
      const subId =
        (invoice.parent?.subscription_details?.subscription as string | undefined) ??
        ((invoice as unknown as { subscription?: string }).subscription || undefined);
      if (subId) {
        const [sub] = await ctx.db.select().from(subscriptions).where(and(eq(subscriptions.provider, 'stripe'), eq(subscriptions.externalId, subId)));
        if (sub) {
          const remote = await stripe.subscriptions.retrieve(subId);
          const endsAt = periodEnd(remote);
          await activateSubscription(ctx, sub.userId, 'stripe', subId, sub.planId ?? 'premium_monthly', endsAt);
          await ctx.db
            .insert(payments)
            .values({
              userId: sub.userId,
              provider: 'stripe',
              externalId: invoice.id,
              planId: sub.planId,
              amountCents: invoice.amount_paid ?? 0,
              currency: (invoice.currency ?? 'eur').toUpperCase(),
              status: 'succeeded',
              idempotencyKey: `stripe:invoice:${invoice.id}`,
            })
            .onConflictDoNothing();
        }
      }
    } else if (event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as Stripe.Subscription;
      await ctx.db
        .update(subscriptions)
        .set({ status: 'canceled', updatedAt: new Date() })
        .where(and(eq(subscriptions.provider, 'stripe'), eq(subscriptions.externalId, sub.id)));
      const [row] = await ctx.db.select().from(subscriptions).where(and(eq(subscriptions.provider, 'stripe'), eq(subscriptions.externalId, sub.id)));
      if (row) {
        const [other] = await ctx.db
          .select({ id: subscriptions.id })
          .from(subscriptions)
          .where(and(eq(subscriptions.userId, row.userId), eq(subscriptions.status, 'active')))
          .limit(1);
        if (!other) await ctx.db.update(users).set({ plan: 'free', planExpiresAt: null }).where(eq(users.id, row.userId));
      }
    }
    return reply.code(200).send({ received: true });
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
            raw: { environment: e.environment ?? null },
          })
          .onConflictDoNothing();
        await ctx.ledger.grant(userId, plan.credits, 'purchase', `revenuecat:${e.transaction_id}`, {
          description: `Achat ${plan.name}`,
          referenceType: 'payment',
          referenceId: e.transaction_id,
        });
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
}
