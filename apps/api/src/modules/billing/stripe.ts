import { and, desc, eq, or } from 'drizzle-orm';
import Stripe from 'stripe';
import type { AppContext } from '../../context';
import { payments, payouts, plans, stripeWebhookEvents, subscriptions, users } from '../../db/schema';
import { secretFingerprint } from '../../lib/crypto';
import { badRequest, conflict, notFound, serviceUnavailable } from '../../lib/errors';
import { DEFAULT_VAT_RATE, splitVat, stripeFeeCents } from './economics';
import { settleReferralOnFirstPurchase } from './referrals';

export type StripeMode = 'unconfigured' | 'test' | 'live';

export interface StripeReadinessStatus {
  configured: boolean;
  webhookConfigured: boolean;
  mode: StripeMode;
  livePaymentsEnabled: boolean;
  checkoutReady: boolean;
  keyFingerprint: string | null;
  webhookUrl: string;
  payoutScheduleNote: string;
  legalActivationChecklist: Array<{ step: string; detail: string; done: boolean }>;
}

export function getStripeClient(ctx: AppContext): Stripe | null {
  const key = ctx.config.secrets.stripeSecretKey?.trim();
  if (!key) return null;
  return new Stripe(key, { maxNetworkRetries: ctx.config.env === 'test' ? 0 : 2 });
}

export function detectStripeMode(secretKey?: string): StripeMode {
  if (!secretKey?.trim()) return 'unconfigured';
  if (secretKey.trim().startsWith('sk_live_')) return 'live';
  return 'test';
}

export async function getStripeStatus(ctx: AppContext): Promise<StripeReadinessStatus> {
  const key = ctx.config.secrets.stripeSecretKey?.trim();
  const webhookSecret = ctx.config.secrets.stripeWebhookSecret?.trim();
  const mode = detectStripeMode(key);
  const livePaymentsEnabled = (await ctx.settings.getValue<boolean>('payments_live_enabled', false)) === true;
  const activePaidPlans = await ctx.db.select({ id: plans.id }).from(plans).where(and(eq(plans.isActive, true), eq(plans.isHypothesis, false)));
  const hasPaidActiveOffer = activePaidPlans.some((p) => p.id !== 'free');
  const checkoutReady = !!key && (mode === 'test' || livePaymentsEnabled);

  return {
    configured: !!key,
    webhookConfigured: !!webhookSecret,
    mode,
    livePaymentsEnabled,
    checkoutReady,
    keyFingerprint: key ? secretFingerprint(key) : null,
    webhookUrl: `${ctx.config.publicBaseUrl}/api/v1/billing/webhook/stripe`,
    payoutScheduleNote:
      'Stripe prélève automatiquement ses frais par transaction puis reverse le solde net sur le compte bancaire vérifié de DRESSIA selon le calendrier Stripe (ex. quotidien ou hebdomadaire). Aucun virement manuel requis.',
    legalActivationChecklist: [
      {
        step: '1. Structure juridique et représentant légal',
        detail: 'Immatriculer l’entreprise (micro-entreprise, SASU/SAS ou EURL) et désigner le représentant légal (pièce d’identité + justificatif de domicile).',
        done: mode === 'live' && livePaymentsEnabled,
      },
      {
        step: '2. Compte bancaire professionnel & KYC Stripe',
        detail: 'Ouvrir un compte bancaire professionnel dédié (IBAN au nom de l’entité) et compléter la vérification d’identité (KYC) directement dans le tableau de bord Stripe.',
        done: mode === 'live' && livePaymentsEnabled,
      },
      {
        step: '3. Régime de TVA et mentions légales',
        detail: 'Vérifier le taux de TVA applicable (20 % ou franchise en base 0 % selon le chiffre d’affaires), publier les CGV, mentions légales et politique de remboursement.',
        done: true,
      },
      {
        step: '4. Clés serveur de production et webhook',
        detail: 'Remplacer sk_test_ / whsec_test_ par sk_live_ et whsec_live_ uniquement dans les variables d’environnement serveur (Vercel) — jamais dans l’application mobile.',
        done: mode === 'live' && !!webhookSecret,
      },
      {
        step: '5. Validation des offres et déverrouillage',
        detail: 'Activer les packs validés et passer payments_live_enabled à true depuis l’administration.',
        done: livePaymentsEnabled && hasPaidActiveOffer,
      },
    ],
  };
}

export async function assertStripeCheckoutAllowed(ctx: AppContext): Promise<{ stripe: Stripe; livemode: boolean }> {
  const stripe = getStripeClient(ctx);
  const key = ctx.config.secrets.stripeSecretKey?.trim() ?? '';
  if (!stripe || !key) {
    throw serviceUnavailable('BILLING_UNAVAILABLE', 'Le paiement n’est pas configuré (clé Stripe absente). Aucun montant n’a été débité.');
  }
  const livemode = key.startsWith('sk_live_');
  const liveAuthorized = (await ctx.settings.getValue<boolean>('payments_live_enabled', false)) === true;
  if (livemode && !liveAuthorized) {
    throw serviceUnavailable(
      'BILLING_LOCKED',
      'Les paiements réels sont verrouillés en attente de validation légale et administrateur. Aucun montant n’a été débité.'
    );
  }
  return { stripe, livemode };
}

function periodEnd(sub: Stripe.Subscription): Date | null {
  const legacy = (sub as unknown as { current_period_end?: number }).current_period_end;
  const item = sub.items?.data?.[0] as unknown as { current_period_end?: number } | undefined;
  const ts = legacy ?? item?.current_period_end;
  return typeof ts === 'number' ? new Date(ts * 1000) : null;
}

export async function activateSubscription(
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

export async function createStripeCheckoutSession(
  ctx: AppContext,
  userId: string,
  planId: string,
  clientIdempotencyKey?: string
): Promise<{ url: string | null; sessionId: string; livemode: boolean }> {
  const { stripe, livemode } = await assertStripeCheckoutAllowed(ctx);
  const [plan] = await ctx.db.select().from(plans).where(and(eq(plans.id, planId), eq(plans.isActive, true)));
  if (!plan || plan.kind === 'free' || plan.isHypothesis) {
    throw notFound('PLAN_NOT_FOUND', 'Offre introuvable ou non validée.');
  }

  if (clientIdempotencyKey) {
    const reqIdemKey = `stripe:req:${userId}:${plan.id}:${clientIdempotencyKey}`;
    const [existing] = await ctx.db.select().from(payments).where(eq(payments.idempotencyKey, reqIdemKey)).limit(1);
    if (existing) {
      if (existing.status === 'succeeded') {
        throw conflict('DUPLICATE_PAYMENT', 'Ce paiement a déjà été validé.');
      }
      const rawUrl = (existing.raw as { checkoutUrl?: string } | null)?.checkoutUrl;
      if (existing.status === 'pending' && rawUrl) {
        return { url: rawUrl, sessionId: existing.externalId, livemode: existing.livemode };
      }
    }
  }

  const vatRate = await ctx.settings.getNumber('vat_rate', DEFAULT_VAT_RATE);
  const { vatCents } = splitVat(plan.priceCents, vatRate);
  const idempotencyKey = `checkout:${userId}:${plan.id}:${clientIdempotencyKey ?? crypto.randomUUID()}`;
  const base = ctx.config.publicBaseUrl;

  const sessionParams: Stripe.Checkout.SessionCreateParams = {
    mode: plan.kind === 'subscription' ? 'subscription' : 'payment',
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: plan.currency.toLowerCase(),
          unit_amount: plan.priceCents,
          product_data: { name: `${ctx.config.brandName} — ${plan.name}` },
          ...(plan.kind === 'subscription' ? { recurring: { interval: 'month' } } : {}),
        },
      },
    ],
    client_reference_id: userId,
    metadata: { userId, planId: plan.id, vatRate: String(vatRate) },
    ...(plan.kind === 'pack' ? { payment_intent_data: { metadata: { userId, planId: plan.id } } } : {}),
    success_url: `${base}/profile/credits?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${base}/profile/credits?checkout=cancel`,
  };

  const session = await stripe.checkout.sessions.create(sessionParams, { idempotencyKey });

  await ctx.db
    .insert(payments)
    .values({
      userId,
      provider: 'stripe',
      externalId: session.id,
      planId: plan.id,
      amountCents: plan.priceCents,
      vatCents,
      currency: plan.currency,
      status: 'pending',
      paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
      livemode,
      idempotencyKey: clientIdempotencyKey ? `stripe:req:${userId}:${plan.id}:${clientIdempotencyKey}` : `stripe:session:${session.id}`,
      raw: { checkoutUrl: session.url, mode: session.mode },
    })
    .onConflictDoNothing();

  return { url: session.url, sessionId: session.id, livemode };
}

interface ExtractedChargeAccounting {
  paymentIntentId: string | null;
  chargeId: string | null;
  stripeFeeCents: number;
  feeEstimated: boolean;
  paymentMethodType: string | null;
  receiptUrl: string | null;
}

async function resolveStripeChargeAccounting(
  ctx: AppContext,
  stripe: Stripe,
  session: Stripe.Checkout.Session,
  amountCents: number
): Promise<ExtractedChargeAccounting> {
  const paymentIntentId = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null;
  const fallbackFee = stripeFeeCents(amountCents);

  if (!paymentIntentId || ctx.config.secrets.stripeSecretKey?.includes('fake')) {
    return {
      paymentIntentId,
      chargeId: null,
      stripeFeeCents: fallbackFee,
      feeEstimated: true,
      paymentMethodType: session.payment_method_types?.[0] ?? null,
      receiptUrl: null,
    };
  }

  try {
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId, { expand: ['latest_charge.balance_transaction'] });
    const charge = typeof pi.latest_charge === 'object' && pi.latest_charge ? pi.latest_charge : null;
    const bt = charge && typeof charge.balance_transaction === 'object' && charge.balance_transaction ? charge.balance_transaction : null;
    const actualFee = typeof bt?.fee === 'number' ? bt.fee : null;
    return {
      paymentIntentId,
      chargeId: charge?.id ?? null,
      stripeFeeCents: actualFee ?? fallbackFee,
      feeEstimated: actualFee === null,
      paymentMethodType: charge?.payment_method_details?.type ?? session.payment_method_types?.[0] ?? null,
      receiptUrl: charge?.receipt_url ?? null,
    };
  } catch {
    return {
      paymentIntentId,
      chargeId: null,
      stripeFeeCents: fallbackFee,
      feeEstimated: true,
      paymentMethodType: session.payment_method_types?.[0] ?? null,
      receiptUrl: null,
    };
  }
}

async function fulfillPaidCheckoutSession(ctx: AppContext, stripe: Stripe, event: Stripe.Event, session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status && session.payment_status !== 'paid') {
    return;
  }
  const userId = session.metadata?.userId ?? session.client_reference_id ?? undefined;
  const planId = session.metadata?.planId;
  if (!userId || !planId) return;

  const vatRate = await ctx.settings.getNumber('vat_rate', DEFAULT_VAT_RATE);
  const accounting = await resolveStripeChargeAccounting(ctx, stripe, session, session.amount_total ?? 0);

  const result = await ctx.db.transaction(async (tx) => {
    const [existingPayment] = await tx
      .select()
      .from(payments)
      .where(and(eq(payments.provider, 'stripe'), eq(payments.externalId, session.id)))
      .for('update');

    if (existingPayment?.status === 'succeeded' || existingPayment?.status === 'refunded') {
      return null;
    }

    const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
    if (!plan) return null;

    const amountCents = session.amount_total ?? existingPayment?.amountCents ?? plan.priceCents;
    const currency = (session.currency ?? existingPayment?.currency ?? plan.currency).toUpperCase();
    const { vatCents } = splitVat(amountCents, vatRate);
    const feeCents = accounting.stripeFeeCents || stripeFeeCents(amountCents);
    const netCents = amountCents - vatCents - feeCents;

    if (existingPayment) {
      await tx
        .update(payments)
        .set({
          status: 'succeeded',
          amountCents,
          vatCents,
          stripeFeeCents: feeCents,
          netCents,
          currency,
          paymentIntentId: accounting.paymentIntentId ?? existingPayment.paymentIntentId,
          chargeId: accounting.chargeId,
          paymentMethodType: accounting.paymentMethodType,
          receiptUrl: accounting.receiptUrl,
          livemode: event.livemode === true,
          raw: { eventId: event.id, mode: session.mode, feeEstimated: accounting.feeEstimated },
          updatedAt: new Date(),
        })
        .where(eq(payments.id, existingPayment.id));
      return { paymentId: existingPayment.id, plan };
    }

    const [inserted] = await tx
      .insert(payments)
      .values({
        userId,
        provider: 'stripe',
        externalId: session.id,
        planId: plan.id,
        amountCents,
        vatCents,
        stripeFeeCents: feeCents,
        netCents,
        currency,
        status: 'succeeded',
        paymentIntentId: accounting.paymentIntentId,
        chargeId: accounting.chargeId,
        paymentMethodType: accounting.paymentMethodType,
        receiptUrl: accounting.receiptUrl,
        livemode: event.livemode === true,
        idempotencyKey: `stripe:session:${session.id}`,
        raw: { eventId: event.id, mode: session.mode, feeEstimated: accounting.feeEstimated },
      })
      .returning();

    return { paymentId: inserted!.id, plan };
  });

  if (!result) return;

  const { paymentId, plan } = result;
  if (plan.kind === 'pack' && plan.credits > 0) {
    await ctx.ledger.grant(userId, plan.credits, 'purchase', `stripe:${event.id}`, {
      description: `Achat ${plan.name}`,
      referenceType: 'payment',
      referenceId: paymentId,
    });
    await settleReferralOnFirstPurchase(ctx, userId, paymentId).catch(() => undefined);
  } else if (plan.kind === 'subscription' && typeof session.subscription === 'string') {
    const sub = await stripe.subscriptions.retrieve(session.subscription);
    await activateSubscription(ctx, userId, 'stripe', sub.id, plan.id, periodEnd(sub));
  }

  await ctx.audit({
    actorUserId: userId,
    action: 'billing.payment_succeeded',
    targetType: 'payment',
    targetId: paymentId,
    metadata: { planId, eventId: event.id, livemode: event.livemode === true },
  });
}

async function markPaymentFailed(
  ctx: AppContext,
  opts: { sessionId?: string | null; paymentIntentId?: string | null; code?: string | null; message?: string | null; eventId: string }
): Promise<void> {
  const filters = [
    ...(opts.sessionId ? [eq(payments.externalId, opts.sessionId)] : []),
    ...(opts.paymentIntentId ? [eq(payments.paymentIntentId, opts.paymentIntentId)] : []),
  ];
  if (!filters.length) return;

  const [payment] = await ctx.db
    .select()
    .from(payments)
    .where(and(eq(payments.provider, 'stripe'), filters.length === 1 ? filters[0]! : or(...filters)))
    .orderBy(desc(payments.createdAt))
    .limit(1);

  if (!payment || payment.status === 'succeeded' || payment.status === 'refunded') return;

  await ctx.db
    .update(payments)
    .set({
      status: 'failed',
      failureCode: opts.code ?? 'payment_failed',
      failureMessage: opts.message ?? 'Paiement refusé ou expiré.',
      updatedAt: new Date(),
    })
    .where(eq(payments.id, payment.id));

  await ctx.audit({
    actorUserId: payment.userId,
    action: 'billing.payment_failed',
    targetType: 'payment',
    targetId: payment.id,
    metadata: { code: opts.code, message: opts.message, eventId: opts.eventId },
  });
}

async function applyChargeRefund(
  ctx: AppContext,
  stripe: Stripe,
  eventId: string,
  charge: Stripe.Charge
): Promise<void> {
  const paymentIntentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
  let payment: typeof payments.$inferSelect | undefined;

  if (paymentIntentId) {
    [payment] = await ctx.db
      .select()
      .from(payments)
      .where(and(eq(payments.provider, 'stripe'), eq(payments.paymentIntentId, paymentIntentId)))
      .limit(1);
  }
  if (!payment && charge.id) {
    [payment] = await ctx.db
      .select()
      .from(payments)
      .where(and(eq(payments.provider, 'stripe'), eq(payments.chargeId, charge.id)))
      .limit(1);
  }
  if (!payment && paymentIntentId) {
    const sessionsList = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 }).catch(() => null);
    const sessionId = sessionsList?.data?.[0]?.id;
    if (sessionId) {
      [payment] = await ctx.db
        .select()
        .from(payments)
        .where(and(eq(payments.provider, 'stripe'), eq(payments.externalId, sessionId)))
        .limit(1);
    }
  }

  if (!payment) return;

  const refundedCents = Math.min(payment.amountCents, charge.amount_refunded > 0 ? charge.amount_refunded : payment.amountCents);
  await ctx.db
    .update(payments)
    .set({
      status: 'refunded',
      refundedCents,
      refundedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(payments.id, payment.id));

  let revokedCredits = 0;
  if (payment.userId && payment.planId) {
    const [plan] = await ctx.db.select().from(plans).where(eq(plans.id, payment.planId));
    if (plan && plan.credits > 0 && payment.amountCents > 0) {
      const targetRevoke = Math.round((plan.credits * refundedCents) / payment.amountCents);
      const balance = await ctx.ledger.balance(payment.userId);
      revokedCredits = Math.min(balance.available, targetRevoke);
      if (revokedCredits > 0) {
        await ctx.ledger
          .debit(payment.userId, revokedCredits, 'refund', `stripe:refund:${eventId}`, {
            description: `Remboursement ${plan.name}`,
            referenceType: 'payment',
            referenceId: payment.id,
          })
          .catch(() => {
            revokedCredits = 0;
          });
      }
    }
  }

  await ctx.audit({
    actorUserId: payment.userId,
    action: 'billing.payment_refunded',
    targetType: 'payment',
    targetId: payment.id,
    metadata: { refundedCents, revokedCredits, eventId },
  });
}

async function upsertStripePayout(ctx: AppContext, eventId: string, payout: Stripe.Payout): Promise<void> {
  const status = (['pending', 'in_transit', 'paid', 'failed', 'canceled'].includes(payout.status)
    ? payout.status
    : 'pending') as 'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled';

  const destinationSummary =
    typeof payout.destination === 'string' ? payout.destination : payout.destination?.id ?? null;

  await ctx.db
    .insert(payouts)
    .values({
      provider: 'stripe',
      externalId: payout.id,
      amountCents: payout.amount,
      currency: (payout.currency ?? 'eur').toUpperCase(),
      status,
      arrivalDate: typeof payout.arrival_date === 'number' ? new Date(payout.arrival_date * 1000) : null,
      method: payout.method ?? 'standard',
      destinationSummary,
      failureCode: payout.failure_code ?? null,
      failureMessage: payout.failure_message ?? null,
      livemode: payout.livemode === true,
    })
    .onConflictDoUpdate({
      target: [payouts.provider, payouts.externalId],
      set: {
        amountCents: payout.amount,
        status,
        arrivalDate: typeof payout.arrival_date === 'number' ? new Date(payout.arrival_date * 1000) : null,
        failureCode: payout.failure_code ?? null,
        failureMessage: payout.failure_message ?? null,
        updatedAt: new Date(),
      },
    });

  await ctx.audit({
    action: `billing.payout.${status}`,
    targetType: 'payout',
    targetId: payout.id,
    metadata: { amountCents: payout.amount, currency: payout.currency, eventId, livemode: payout.livemode === true },
  });
}

export async function handleStripeWebhookEvent(
  ctx: AppContext,
  stripe: Stripe,
  event: Stripe.Event
): Promise<{ received: true; duplicate?: true }> {
  const inserted = await ctx.db
    .insert(stripeWebhookEvents)
    .values({
      eventId: event.id,
      type: event.type,
      livemode: event.livemode === true,
    })
    .onConflictDoNothing()
    .returning();

  if (!inserted.length) {
    return { received: true, duplicate: true };
  }

  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      await fulfillPaidCheckoutSession(ctx, stripe, event, event.data.object as Stripe.Checkout.Session);
      break;
    }
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired': {
      const session = event.data.object as Stripe.Checkout.Session;
      await markPaymentFailed(ctx, {
        sessionId: session.id,
        paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
        code: event.type === 'checkout.session.expired' ? 'session_expired' : 'async_payment_failed',
        message:
          event.type === 'checkout.session.expired'
            ? 'Session de paiement expirée avant finalisation.'
            : 'Le paiement différé a échoué.',
        eventId: event.id,
      });
      break;
    }
    case 'payment_intent.payment_failed': {
      const pi = event.data.object as Stripe.PaymentIntent;
      await markPaymentFailed(ctx, {
        paymentIntentId: pi.id,
        code: pi.last_payment_error?.code ?? 'payment_failed',
        message: pi.last_payment_error?.message ?? 'Paiement refusé par l’établissement bancaire.',
        eventId: event.id,
      });
      break;
    }
    case 'charge.refunded': {
      await applyChargeRefund(ctx, stripe, event.id, event.data.object as Stripe.Charge);
      break;
    }
    case 'invoice.paid': {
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
          const amountCents = invoice.amount_paid ?? 0;
          const vatRate = await ctx.settings.getNumber('vat_rate', DEFAULT_VAT_RATE);
          const { vatCents } = splitVat(amountCents, vatRate);
          const feeCents = stripeFeeCents(amountCents);
          await ctx.db
            .insert(payments)
            .values({
              userId: sub.userId,
              provider: 'stripe',
              externalId: invoice.id,
              planId: sub.planId,
              amountCents,
              vatCents,
              stripeFeeCents: feeCents,
              netCents: amountCents - vatCents - feeCents,
              currency: (invoice.currency ?? 'eur').toUpperCase(),
              status: 'succeeded',
              livemode: event.livemode === true,
              idempotencyKey: `stripe:invoice:${invoice.id}`,
            })
            .onConflictDoNothing();
        }
      }
      break;
    }
    case 'customer.subscription.deleted': {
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
      break;
    }
    case 'payout.created':
    case 'payout.updated':
    case 'payout.paid':
    case 'payout.failed':
    case 'payout.canceled': {
      await upsertStripePayout(ctx, event.id, event.data.object as Stripe.Payout);
      break;
    }
    default:
      break;
  }

  return { received: true };
}

export async function refundStripePayment(
  ctx: AppContext,
  actorUserId: string,
  paymentId: string,
  opts: { amountCents?: number; reason?: 'duplicate' | 'fraudulent' | 'requested_by_customer' } = {}
): Promise<{ refundId: string; refundedCents: number; revokedCredits: number }> {
  const { stripe } = await assertStripeCheckoutAllowed(ctx);
  const [payment] = await ctx.db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
  if (!payment) throw notFound('PAYMENT_NOT_FOUND', 'Paiement introuvable.');
  if (payment.provider !== 'stripe') {
    throw badRequest('UNSUPPORTED_PROVIDER', 'Seuls les paiements Stripe peuvent être remboursés depuis ce tableau de bord.');
  }
  if (payment.status !== 'succeeded') {
    throw conflict('INVALID_PAYMENT_STATUS', 'Seul un paiement confirmé peut être remboursé.');
  }
  const remaining = payment.amountCents - payment.refundedCents;
  if (remaining <= 0) {
    throw conflict('ALREADY_REFUNDED', 'Ce paiement a déjà été intégralement remboursé.');
  }
  const amount = opts.amountCents ?? remaining;
  if (!Number.isInteger(amount) || amount <= 0 || amount > remaining) {
    throw badRequest('INVALID_REFUND_AMOUNT', 'Le montant de remboursement est invalide.');
  }
  if (!payment.paymentIntentId) {
    throw badRequest('MISSING_PAYMENT_INTENT', 'Identifiant PaymentIntent absent : remboursement impossible sans référence Stripe.');
  }

  const refund = await stripe.refunds.create(
    {
      payment_intent: payment.paymentIntentId,
      amount,
      reason: opts.reason ?? 'requested_by_customer',
      metadata: { paymentId: payment.id, actorUserId },
    },
    { idempotencyKey: `admin:refund:${payment.id}:${payment.refundedCents}:${amount}` }
  );

  const newRefundedCents = payment.refundedCents + amount;
  await ctx.db
    .update(payments)
    .set({
      status: 'refunded',
      refundedCents: newRefundedCents,
      refundedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(payments.id, payment.id));

  let revokedCredits = 0;
  if (payment.userId && payment.planId) {
    const [plan] = await ctx.db.select().from(plans).where(eq(plans.id, payment.planId));
    if (plan && plan.credits > 0 && payment.amountCents > 0) {
      const targetRevoke = Math.round((plan.credits * amount) / payment.amountCents);
      const balance = await ctx.ledger.balance(payment.userId);
      revokedCredits = Math.min(balance.available, targetRevoke);
      if (revokedCredits > 0) {
        await ctx.ledger
          .debit(payment.userId, revokedCredits, 'refund', `admin:refund:${refund.id}`, {
            description: `Remboursement ${plan.name}`,
            referenceType: 'payment',
            referenceId: payment.id,
          })
          .catch(() => {
            revokedCredits = 0;
          });
      }
    }
  }

  await ctx.audit({
    actorUserId,
    action: 'admin.payment.refund',
    targetType: 'payment',
    targetId: payment.id,
    metadata: { refundId: refund.id, amountCents: amount, revokedCredits },
  });

  return { refundId: refund.id, refundedCents: newRefundedCents, revokedCredits };
}
