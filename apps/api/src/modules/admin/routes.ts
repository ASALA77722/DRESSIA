import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import {
  aiUsageLogs,
  auditLogs,
  creditLedger,
  errorLogs,
  freeTrialClaims,
  garments,
  outfits,
  payments,
  payouts,
  plans,
  referrals,
  shoppingSources,
  tryonJobs,
  users,
} from '../../db/schema';
import { encryptSecret } from '../../lib/crypto';
import { badRequest, notFound } from '../../lib/errors';
import { pagination, parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import {
  APPLE_SMALL_BUSINESS_RATE,
  appleIapFeeCents,
  computePackEconomics,
  computeSubscriptionEconomics,
  DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS,
  DEFAULT_VAT_RATE,
  roundMetric,
  splitVat,
  stripeFeeCents,
  unitTryOnCosts,
  usdCentsToEurCents,
} from '../billing/economics';
import { getStripeStatus, refundStripePayment } from '../billing/stripe';
import { tryOnEntry } from '../tryon/providers/catalog';
import { roundCostCents } from '../tryon/providers/pricing';
import { DEFAULT_ROUTING, parseRouting, ROUTING_SETTING_KEY, SPEND_CAP_KEY, SPEND_LOCK_KEY } from '../tryon/routing';
import { TryOnService } from '../tryon/service';

const providerUpdateSchema = z.object({
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  secret: z.string().max(20_000).nullable().optional(),
  /** Coût forcé par appel (centimes USD) ; `null` revient à la grille tarifaire du catalogue. */
  costPerGenerationCents: z.number().min(0).max(1_000_000).nullable().optional(),
  currency: z.string().length(3).optional(),
  dataRetention: z.string().max(2000).optional(),
  trainsOnData: z.boolean().optional(),
  notes: z.string().max(2000).optional(),
});

const planUpdateSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  priceCents: z.number().int().min(0).max(10_000_000).optional(),
  credits: z.number().int().min(0).max(100_000).optional(),
  monthlyGenerations: z.number().int().min(0).max(100_000).nullable().optional(),
  isActive: z.boolean().optional(),
  isHypothesis: z.boolean().optional(),
  features: z.array(z.string().trim().max(200)).max(20).optional(),
});

const userUpdateSchema = z.object({
  status: z.enum(['active', 'suspended']).optional(),
  plan: z.enum(['free', 'premium']).optional(),
});

const grantSchema = z.object({
  amount: z.number().int().min(1).max(100_000),
  description: z.string().trim().max(200).optional(),
  idempotencyKey: z.uuid(),
});

const routingSchema = z.object({
  multiGarment: z.string().min(1).max(40).nullable(),
  fallbacks: z.array(z.string().min(1).max(40)).max(5),
});

const sourceUpdateSchema = z.object({
  isEnabled: z.boolean().optional(),
  marketplace: z.string().trim().max(20).optional(),
  clientId: z.string().trim().max(200).optional(),
  clientSecret: z.string().trim().max(200).optional(),
});

export function registerAdminRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  const { requireAdmin } = guards;

  app.get('/admin/metrics', { preHandler: requireAdmin }, async () => {
    const usdToEur = await ctx.settings.getNumber('usd_to_eur', 0.92);
    const [
      userStats,
      garmentCount,
      outfitCount,
      jobStats,
      aiStats,
      revenueStats,
      creditStats,
      errorStats,
      providerRows,
      tryonCosts,
    ] = await Promise.all([
      ctx.db
        .select({
          total: sql<number>`count(*)::int`,
          premium: sql<number>`count(*) filter (where ${users.plan} = 'premium')::int`,
          suspended: sql<number>`count(*) filter (where ${users.status} = 'suspended')::int`,
          new30d: sql<number>`count(*) filter (where ${users.createdAt} > now() - interval '30 days')::int`,
        })
        .from(users),
      ctx.db.select({ v: sql<number>`count(*)::int` }).from(garments),
      ctx.db.select({ v: sql<number>`count(*)::int` }).from(outfits),
      ctx.db
        .select({
          status: tryonJobs.status,
          jobs: sql<number>`count(*)::int`,
          generations: sql<number>`coalesce(sum(${tryonJobs.generations}), 0)::int`,
        })
        .from(tryonJobs)
        .groupBy(tryonJobs.status),
      ctx.db
        .select({
          kind: aiUsageLogs.kind,
          provider: aiUsageLogs.provider,
          currency: aiUsageLogs.currency,
          calls: sql<number>`count(*)::int`,
          failures: sql<number>`count(*) filter (where ${aiUsageLogs.status} = 'failed')::int`,
          costCents: sql<number>`coalesce(sum(${aiUsageLogs.costCents}), 0)::float8`,
          uncertainCostCents: sql<number>`coalesce(sum(${aiUsageLogs.costCents}) filter (where ${aiUsageLogs.costCertain} = false), 0)::float8`,
        })
        .from(aiUsageLogs)
        .groupBy(aiUsageLogs.kind, aiUsageLogs.provider, aiUsageLogs.currency),
      ctx.db
        .select({
          status: payments.status,
          currency: payments.currency,
          count: sql<number>`count(*)::int`,
          amountCents: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int`,
        })
        .from(payments)
        .groupBy(payments.status, payments.currency),
      ctx.db
        .select({
          granted: sql<number>`coalesce(sum(${creditLedger.delta}) filter (where ${creditLedger.delta} > 0), 0)::int`,
          consumed: sql<number>`coalesce(-sum(${creditLedger.delta}) filter (where ${creditLedger.delta} < 0), 0)::int`,
          outstanding: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int`,
        })
        .from(creditLedger),
      ctx.db
        .select({
          last24h: sql<number>`count(*) filter (where ${errorLogs.createdAt} > now() - interval '24 hours')::int`,
          total: sql<number>`count(*)::int`,
        })
        .from(errorLogs),
      ctx.providers.list(),
      ctx.db
        .select({
          estimated: sql<number>`coalesce(sum(${tryonJobs.estimatedCostCents}), 0)::float8`,
          actual: sql<number>`coalesce(sum(${tryonJobs.actualCostCents}), 0)::float8`,
          uncertain: sql<number>`coalesce(sum(${tryonJobs.uncertainCostCents}), 0)::float8`,
        })
        .from(tryonJobs),
    ]);

    const aiCostEurCents =
      Math.round(aiStats.reduce((acc, s) => acc + s.costCents * (s.currency === 'USD' ? usdToEur : 1), 0) * 100) / 100;
    const spendLocked = await new TryOnService(ctx).spendLocked();
    const revenueCents = revenueStats.filter((r) => r.status === 'succeeded' && r.currency === 'EUR').reduce((acc, r) => acc + r.amountCents, 0);
    return {
      generatedAt: new Date().toISOString(),
      users: userStats[0],
      content: { garments: garmentCount[0]?.v ?? 0, outfits: outfitCount[0]?.v ?? 0 },
      tryon: {
        byStatus: Object.fromEntries(jobStats.map((j) => [j.status, { jobs: j.jobs, generations: j.generations }])),
        generations: jobStats.reduce((acc, j) => acc + j.generations, 0),
        spendLocked,
        // Coûts en centimes USD : `actual` est vérifié (consommation renvoyée par le fournisseur ou tarif
        // déterministe), `uncertain` est celui que le fournisseur a pu facturer sans que l'on puisse le vérifier.
        cost: {
          estimatedCents: tryonCosts[0]?.estimated ?? 0,
          actualCents: tryonCosts[0]?.actual ?? 0,
          uncertainCents: tryonCosts[0]?.uncertain ?? 0,
          currency: 'USD',
        },
      },
      ai: {
        byProvider: aiStats,
        estimatedCostEurCents: aiCostEurCents,
        usdToEur,
        note: 'Coûts calculés à partir de la consommation renvoyée par chaque fournisseur ; à rapprocher des factures réelles.',
      },
      revenue: {
        byStatus: revenueStats,
        succeededEurCents: revenueCents,
        note: 'Revenus enregistrés à partir des paiements confirmés (Stripe / RevenueCat).',
      },
      credits: creditStats[0],
      errors: errorStats[0],
      providers: providerRows.map((p) => ({ kind: p.kind, provider: p.provider, label: p.label, isEnabled: p.isEnabled, ready: p.ready, costPerGenerationCents: p.costPerGenerationCents, currency: p.currency })),
    };
  });

  app.get('/admin/users', { preHandler: requireAdmin }, async (req) => {
    const q = (req.query ?? {}) as Record<string, string | undefined>;
    const { limit, offset } = pagination(q, 50, 200);
    const where = q.q ? or(ilike(users.email, `%${q.q}%`), ilike(users.displayName, `%${q.q}%`)) : undefined;
    const rows = await ctx.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        role: users.role,
        status: users.status,
        plan: users.plan,
        planExpiresAt: users.planExpiresAt,
        createdAt: users.createdAt,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(where)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset);
    // Soldes de crédits : agrégation séparée (une sous-requête corrélée serait mal qualifiée par Drizzle).
    const ids = rows.map((r) => r.id);
    const balances = ids.length
      ? await ctx.db
          .select({ userId: creditLedger.userId, total: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
          .from(creditLedger)
          .where(inArray(creditLedger.userId, ids))
          .groupBy(creditLedger.userId)
      : [];
    const byUser = new Map(balances.map((b) => [b.userId, b.total]));
    return { users: rows.map((r) => ({ ...r, credits: byUser.get(r.id) ?? 0 })), limit, offset };
  });

  app.patch('/admin/users/:id', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(userUpdateSchema, req.body);
    if (id === actorId && body.status === 'suspended') {
      throw badRequest('SELF_SUSPEND', 'Vous ne pouvez pas suspendre votre propre compte.');
    }
    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (body.status) patch.status = body.status;
    if (body.plan) {
      patch.plan = body.plan;
      patch.planExpiresAt = body.plan === 'premium' ? new Date(Date.now() + 30 * 24 * 3600 * 1000) : null;
    }
    const [row] = await ctx.db.update(users).set(patch).where(eq(users.id, id)).returning();
    if (!row) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    await ctx.audit({ actorUserId: actorId, action: 'admin.user.update', targetType: 'user', targetId: id, metadata: body, ip: req.ip });
    return { user: { id: row.id, email: row.email, status: row.status, plan: row.plan, planExpiresAt: row.planExpiresAt } };
  });

  app.post('/admin/users/:id/credits', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(grantSchema, req.body);
    const [user] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.id, id));
    if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    const entry = await ctx.ledger.grant(id, body.amount, 'admin', `admin:${actorId}:${body.idempotencyKey}`, {
      description: body.description ?? 'Geste commercial',
    });
    await ctx.audit({ actorUserId: actorId, action: 'admin.credits.grant', targetType: 'user', targetId: id, metadata: { amount: body.amount }, ip: req.ip });
    return { entry };
  });

  app.get('/admin/plans', { preHandler: requireAdmin }, async () => {
    const rows = await ctx.db.select().from(plans).orderBy(plans.sortOrder);
    return { plans: rows };
  });

  app.patch('/admin/plans/:id', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { id } = parse(z.object({ id: z.string().min(1).max(60) }), req.params);
    const body = parse(planUpdateSchema, req.body);
    const [row] = await ctx.db.update(plans).set({ ...body, updatedAt: new Date() }).where(eq(plans.id, id)).returning();
    if (!row) throw notFound('PLAN_NOT_FOUND', 'Offre introuvable.');
    await ctx.audit({ actorUserId: actorId, action: 'admin.plan.update', targetType: 'plan', targetId: id, metadata: body, ip: req.ip });
    return { plan: row };
  });

  app.get('/admin/providers', { preHandler: requireAdmin }, async () => ({ providers: await ctx.providers.list() }));

  app.put('/admin/providers/:kind/:provider', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { kind, provider } = parse(z.object({ kind: z.enum(['tryon', 'llm']), provider: z.string().min(1).max(40) }), req.params);
    const body = parse(providerUpdateSchema, req.body);
    const summary = await ctx.providers.save(kind, provider, body, actorId);
    await ctx.audit({
      actorUserId: actorId,
      action: 'admin.provider.update',
      targetType: 'provider',
      targetId: `${kind}:${provider}`,
      metadata: { ...body, secret: body.secret === undefined ? undefined : '***' },
      ip: req.ip,
    });
    return { provider: summary };
  });

  app.post('/admin/providers/:kind/:provider/check', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { kind, provider } = parse(z.object({ kind: z.enum(['tryon', 'llm']), provider: z.string().min(1).max(40) }), req.params);
    const result = await ctx.providers.verifyConnection(kind, provider, ctx.fetchImpl);
    await ctx.audit({
      actorUserId: actorId,
      action: 'admin.provider.check',
      targetType: 'provider',
      targetId: `${kind}:${provider}`,
      metadata: { ok: result.ok, status: result.status, httpStatus: result.httpStatus },
      ip: req.ip,
    });
    return result;
  });

  /** État du routage des essayages : verrou de dépense, plafond de dépense, fournisseur multi-vêtements, ordre de repli. */
  app.get('/admin/tryon/routing', { preHandler: requireAdmin }, async () => {
    const providers = await ctx.providers.list('tryon');
    const service = new TryOnService(ctx);
    return {
      spendLocked: await service.spendLocked(),
      spendCapCents: await service.spendCapCents(),
      routing: parseRouting(await ctx.settings.getValue(ROUTING_SETTING_KEY, DEFAULT_ROUTING)),
      providers: providers.map((p) => {
        const impl = ctx.providers.tryOn(p.provider);
        const capabilities = impl ? (impl.capabilitiesFor?.(p.config) ?? impl.capabilities) : null;
        return {
          provider: p.provider,
          label: p.label,
          status: p.status,
          ready: p.ready,
          isDefault: p.isDefault,
          localOnly: p.localOnly,
          multiGarment: capabilities?.multiGarment ?? false,
          supportedSlots: capabilities?.supportedSlots ?? [],
          supportsSeed: p.supportsSeed,
          model: p.model,
          costPerGenerationCents: p.costPerGenerationCents,
          costBasis: p.costBasis,
          currency: p.currency,
        };
      }),
    };
  });

  /**
   * Coût estimé d'un essayage pour un fournisseur donné : un appel par tenue (fournisseur multi-vêtements)
   * ou un appel par vêtement. Le nombre d'images envoyées dépend du nombre de pièces.
   */
  app.get('/admin/tryon/estimate', { preHandler: requireAdmin }, async (req) => {
    const query = parse(z.object({ provider: z.string().min(1).max(40), garments: z.coerce.number().int().min(1).max(4) }), req.query);
    const resolved = (await ctx.providers.ready('tryon')).find((p) => p.provider === query.provider);
    const impl = ctx.providers.tryOn(query.provider);
    if (!resolved || !impl) throw notFound('PROVIDER_NOT_READY', `Le fournisseur « ${query.provider} » n’est pas opérationnel.`);
    const capabilities = impl.capabilitiesFor?.(resolved.config) ?? impl.capabilities;
    const calls = capabilities.multiGarment ? 1 : query.garments;
    const cost = resolved.estimateCost(capabilities.multiGarment ? 1 + query.garments : 2);
    return {
      provider: query.provider,
      garments: query.garments,
      calls,
      multiGarment: capabilities.multiGarment,
      costCents: roundCostCents(cost.usd * 100 * calls),
      basis: cost.basis,
      currency: resolved.currency,
    };
  });

  app.put('/admin/tryon/routing', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const body = parse(routingSchema, req.body);
    const check = (id: string): string | null => {
      const entry = tryOnEntry(id);
      if (!entry || entry.status !== 'active') return `Le fournisseur « ${id} » est inconnu ou retiré.`;
      // Un fournisseur local (outil de test) ne peut jamais être un fournisseur multi-vêtements ni un repli.
      if (entry.localOnly) return `Le fournisseur « ${id} » est réservé aux tests et ne peut pas être utilisé dans le routage.`;
      return null;
    };
    const problems = [body.multiGarment, ...body.fallbacks].filter((v): v is string => v !== null).map(check).filter((v): v is string => v !== null);
    if (problems.length) throw badRequest('UNKNOWN_PROVIDER', problems[0]!);
    if (body.multiGarment) {
      const impl = ctx.providers.tryOn(body.multiGarment);
      const capabilities = impl ? (impl.capabilitiesFor?.(tryOnEntry(body.multiGarment)!.defaultConfig) ?? impl.capabilities) : null;
      if (!capabilities?.multiGarment) {
        throw badRequest('NOT_MULTI_GARMENT', `Le fournisseur « ${body.multiGarment} » traite un vêtement par appel : il ne peut pas être le fournisseur multi-vêtements.`);
      }
    }
    const routing = parseRouting({ multiGarment: body.multiGarment, fallbacks: body.fallbacks });
    await ctx.settings.set(ROUTING_SETTING_KEY, routing);
    await ctx.audit({ actorUserId: actorId, action: 'admin.tryon.routing', targetType: 'setting', targetId: ROUTING_SETTING_KEY, metadata: routing, ip: req.ip });
    return { routing };
  });

  /**
   * Verrou de dépense : `locked: true` interdit tout appel à un fournisseur d'essayage (valeur par défaut).
   * Le déverrouillage est journalisé ; il ne dispense pas d'activer un fournisseur et de lui confier une clé.
   */
  app.put('/admin/tryon/spend-lock', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { locked } = parse(z.object({ locked: z.boolean() }), req.body);
    await ctx.settings.set(SPEND_LOCK_KEY, locked);
    await ctx.audit({ actorUserId: actorId, action: locked ? 'admin.tryon.spend_lock.on' : 'admin.tryon.spend_lock.off', targetType: 'setting', targetId: SPEND_LOCK_KEY, metadata: { locked }, ip: req.ip });
    return { spendLocked: locked };
  });

  /**
   * Plafond de dépense mensuel de tous les essayages (toutes offres confondues), en centimes USD.
   * Le détail distingue les coûts vérifiés, les coûts possibles non vérifiés et les estimations en cours.
   */
  app.get('/admin/tryon/spend-cap', { preHandler: requireAdmin }, async () => {
    const service = new TryOnService(ctx);
    const [capCents, spend] = await Promise.all([service.spendCapCents(), service.monthlySpend()]);
    return {
      capCents,
      currency: 'USD',
      ...spend,
      remainingCents: roundCostCents(Math.max(0, capCents - spend.totalCents)),
    };
  });

  /** Le plafond ne peut pas être désactivé : il doit rester un montant strictement positif. */
  app.put('/admin/tryon/spend-cap', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { capCents } = parse(z.object({ capCents: z.number().positive().max(100_000_000) }), req.body);
    await ctx.settings.set(SPEND_CAP_KEY, capCents);
    await ctx.audit({ actorUserId: actorId, action: 'admin.tryon.spend_cap', targetType: 'setting', targetId: SPEND_CAP_KEY, metadata: { capCents }, ip: req.ip });
    return { capCents };
  });

  app.get('/admin/settings', { preHandler: requireAdmin }, async () => ({
    settings: await ctx.settings.all(),
    flags: await ctx.settings.allFlags(),
  }));

  app.put('/admin/settings/:key', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { key } = parse(z.object({ key: z.string().min(1).max(80) }), req.params);
    // Le verrou et le plafond de dépense ne se modifient que par leurs routes dédiées, qui les valident
    // (montant strictement positif, booléen) et les journalisent : l'écriture générique ne peut pas les
    // contourner, les affaiblir par une valeur invalide ni lever le plafond au-delà de sa limite.
    if (key === SPEND_CAP_KEY || key === SPEND_LOCK_KEY) {
      throw badRequest(
        'PROTECTED_SETTING',
        key === SPEND_CAP_KEY
          ? 'Le plafond de dépense se modifie par PUT /admin/tryon/spend-cap (montant strictement positif).'
          : 'Le verrou de dépense se modifie par PUT /admin/tryon/spend-lock.'
      );
    }
    const { value } = parse(z.object({ value: z.unknown() }), req.body);
    await ctx.settings.set(key, value);
    await ctx.audit({ actorUserId: actorId, action: 'admin.setting.update', targetType: 'setting', targetId: key, metadata: { value }, ip: req.ip });
    return { ok: true, key, value };
  });

  app.put('/admin/flags/:key', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { key } = parse(z.object({ key: z.string().min(1).max(80) }), req.params);
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    await ctx.settings.setFlag(key, enabled);
    await ctx.audit({ actorUserId: actorId, action: 'admin.flag.update', targetType: 'flag', targetId: key, metadata: { enabled }, ip: req.ip });
    return { ok: true, key, enabled };
  });

  app.get('/admin/errors', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db.select().from(errorLogs).orderBy(desc(errorLogs.createdAt)).limit(limit);
    return { errors: rows };
  });

  app.get('/admin/ai-usage', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db.select().from(aiUsageLogs).orderBy(desc(aiUsageLogs.createdAt)).limit(limit);
    return { usage: rows };
  });

  app.get('/admin/audit', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
    return { audit: rows };
  });

  app.get('/admin/sources', { preHandler: requireAdmin }, async () => {
    const rows = await ctx.db.select().from(shoppingSources);
    return {
      sources: rows.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        isEnabled: r.isEnabled,
        config: r.config,
        hasSecret: !!r.secretEnc || (!!ctx.config.secrets.ebayClientId && !!ctx.config.secrets.ebayClientSecret),
        status: r.status,
        lastSyncedAt: r.lastSyncedAt,
        lastError: r.lastError,
      })),
    };
  });

  app.put('/admin/sources/:id', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(sourceUpdateSchema, req.body);
    const [row] = await ctx.db.select().from(shoppingSources).where(eq(shoppingSources.id, id));
    if (!row) throw notFound('SOURCE_NOT_FOUND', 'Source introuvable.');
    const patch: Partial<typeof shoppingSources.$inferInsert> = { updatedAt: new Date() };
    if (body.isEnabled !== undefined) patch.isEnabled = body.isEnabled;
    if (body.marketplace) patch.config = { ...row.config, marketplace: body.marketplace };
    if (body.clientId && body.clientSecret) {
      patch.secretEnc = encryptSecret(JSON.stringify({ clientId: body.clientId, clientSecret: body.clientSecret }), ctx.config.encryptionKey);
    }
    const [updated] = await ctx.db.update(shoppingSources).set(patch).where(eq(shoppingSources.id, id)).returning();
    await ctx.audit({
      actorUserId: actorId,
      action: 'admin.source.update',
      targetType: 'shopping_source',
      targetId: id,
      metadata: { isEnabled: body.isEnabled, marketplace: body.marketplace, credentials: body.clientId ? '***' : undefined },
      ip: req.ip,
    });
    return { source: { id: updated!.id, isEnabled: updated!.isEnabled, config: updated!.config, status: updated!.status } };
  });

  app.get('/admin/jobs', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db
      .select({
        id: tryonJobs.id,
        userId: tryonJobs.userId,
        status: tryonJobs.status,
        provider: tryonJobs.provider,
        model: tryonJobs.model,
        generations: tryonJobs.generations,
        estimatedCostCents: tryonJobs.estimatedCostCents,
        actualCostCents: tryonJobs.actualCostCents,
        uncertainCostCents: tryonJobs.uncertainCostCents,
        steps: tryonJobs.steps,
        creditsCharged: tryonJobs.creditsCharged,
        errorCode: tryonJobs.errorCode,
        createdAt: tryonJobs.createdAt,
        finishedAt: tryonJobs.finishedAt,
        deletedAt: tryonJobs.deletedAt,
      })
      .from(tryonJobs)
      .orderBy(desc(tryonJobs.createdAt))
      .limit(limit);
    return { jobs: rows };
  });

  app.get('/admin/stripe/status', { preHandler: requireAdmin }, async () => getStripeStatus(ctx));

  app.get('/admin/payments', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db
      .select({
        payment: payments,
        userEmail: users.email,
      })
      .from(payments)
      .leftJoin(users, eq(payments.userId, users.id))
      .orderBy(desc(payments.createdAt))
      .limit(limit);
    return {
      payments: rows.map(({ payment, userEmail }) => ({
        ...payment,
        raw: undefined,
        userEmail: userEmail ?? null,
      })),
    };
  });

  app.post('/admin/payments/:id/refund', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const body = parse(
      z.object({
        amountCents: z.number().int().positive().optional(),
        reason: z.enum(['duplicate', 'fraudulent', 'requested_by_customer']).optional(),
      }),
      req.body ?? {}
    );
    return refundStripePayment(ctx, actorId, id, body);
  });

  app.get('/admin/payouts', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db.select().from(payouts).orderBy(desc(payouts.createdAt)).limit(limit);
    const summary = { paidEurCents: 0, inTransitEurCents: 0, pendingEurCents: 0, failedEurCents: 0 };
    for (const p of rows) {
      if (p.currency !== 'EUR') continue;
      if (p.status === 'paid') summary.paidEurCents += p.amountCents;
      else if (p.status === 'in_transit') summary.inTransitEurCents += p.amountCents;
      else if (p.status === 'pending') summary.pendingEurCents += p.amountCents;
      else if (p.status === 'failed') summary.failedEurCents += p.amountCents;
    }
    return { payouts: rows, summary };
  });

  app.get('/admin/credits', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db
      .select({ entry: creditLedger, email: users.email })
      .from(creditLedger)
      .leftJoin(users, eq(creditLedger.userId, users.id))
      .orderBy(desc(creditLedger.createdAt))
      .limit(limit);
    return { entries: rows.map((r) => ({ ...r.entry, email: r.email })) };
  });

  app.get('/admin/revenue', { preHandler: requireAdmin }, async () => {
    const rows = await ctx.db
      .select({
        month: sql<string>`to_char(date_trunc('month', ${payments.createdAt}), 'YYYY-MM')`,
        currency: payments.currency,
        amountCents: sql<number>`coalesce(sum(${payments.amountCents}), 0)::int`,
        count: sql<number>`count(*)::int`,
      })
      .from(payments)
      .where(and(eq(payments.status, 'succeeded')))
      .groupBy(sql`date_trunc('month', ${payments.createdAt})`, payments.currency)
      .orderBy(sql`date_trunc('month', ${payments.createdAt}) desc`);
    return { monthly: rows };
  });

  /**
   * Tableau de rentabilité complet : utilisateurs gratuits vs payants, conversion, essayages standard/HD,
   * dépenses réelles FASHN, recettes par canal (Web Stripe vs iOS App Store), TVA & frais estimés,
   * stockage/styliste IA, marge contributive restante (distincte du bénéfice net) et coût moyen par utilisateur.
   */
  app.get('/admin/profitability', { preHandler: requireAdmin }, async () => {
    const [
      usdToEur,
      vatRate,
      appleIapFeeRate,
      storageCostPerTryonEurCents,
      totalUsersRow,
      paidUsersRow,
      trialAbuseRow,
      tryonAgg,
      aiByKindProvider,
      paymentRows,
      payoutRows,
      planRows,
      referralStats,
    ] = await Promise.all([
      ctx.settings.getNumber('usd_to_eur', 0.92),
      ctx.settings.getNumber('vat_rate', DEFAULT_VAT_RATE),
      ctx.settings.getNumber('apple_iap_fee_rate', APPLE_SMALL_BUSINESS_RATE),
      ctx.settings.getNumber('storage_cost_per_tryon_eur_cents', DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS),
      ctx.db.select({ total: sql<number>`count(*)::int` }).from(users),
      ctx.db
        .select({
          count: sql<number>`count(distinct ${payments.userId})::int`,
        })
        .from(payments)
        .where(eq(payments.status, 'succeeded')),
      ctx.db
        .select({
          eligible: sql<number>`count(*) filter (where ${freeTrialClaims.eligible} = true)::int`,
          blocked: sql<number>`count(*) filter (where ${freeTrialClaims.eligible} = false)::int`,
        })
        .from(freeTrialClaims)
        .catch(() => [{ eligible: 0, blocked: 0 }]),
      ctx.db
        .select({
          totalSucceeded: sql<number>`coalesce(sum(${tryonJobs.generations}) filter (where ${tryonJobs.status} = 'succeeded'), 0)::int`,
          freeTryons: sql<number>`coalesce(sum(${tryonJobs.generations}) filter (where ${tryonJobs.status} = 'succeeded' and ${tryonJobs.usedFreeQuota} = true), 0)::int`,
          paidTryons: sql<number>`coalesce(sum(${tryonJobs.generations}) filter (where ${tryonJobs.status} = 'succeeded' and ${tryonJobs.usedFreeQuota} = false and ${tryonJobs.creditsCharged} > 0), 0)::int`,
          hdTryons: sql<number>`coalesce(sum(${tryonJobs.generations}) filter (where ${tryonJobs.status} = 'succeeded' and (${tryonJobs.provider} = 'fashn-max' or ${tryonJobs.creditsCharged} > ${tryonJobs.generations})), 0)::int`,
          failedJobs: sql<number>`count(*) filter (where ${tryonJobs.status} = 'failed')::int`,
          fashnActualUsdCents: sql<number>`coalesce(sum(${tryonJobs.actualCostCents}) filter (where ${tryonJobs.provider} in ('fashn', 'fashn-max')), 0)::float8`,
          fashnUncertainUsdCents: sql<number>`coalesce(sum(${tryonJobs.uncertainCostCents}) filter (where ${tryonJobs.provider} in ('fashn', 'fashn-max')), 0)::float8`,
          freeTrialsFashnUsdCents: sql<number>`coalesce(sum(coalesce(${tryonJobs.actualCostCents}, 0) + coalesce(${tryonJobs.uncertainCostCents}, 0)) filter (where ${tryonJobs.usedFreeQuota} = true and ${tryonJobs.provider} in ('fashn', 'fashn-max')), 0)::float8`,
        })
        .from(tryonJobs),
      ctx.db
        .select({
          kind: aiUsageLogs.kind,
          provider: aiUsageLogs.provider,
          currency: aiUsageLogs.currency,
          costCents: sql<number>`coalesce(sum(${aiUsageLogs.costCents}), 0)::float8`,
        })
        .from(aiUsageLogs)
        .groupBy(aiUsageLogs.kind, aiUsageLogs.provider, aiUsageLogs.currency),
      ctx.db
        .select({
          provider: payments.provider,
          amountCents: payments.amountCents,
          stripeFeeCents: payments.stripeFeeCents,
          vatCents: payments.vatCents,
          refundedCents: payments.refundedCents,
          currency: payments.currency,
          status: payments.status,
        })
        .from(payments),
      ctx.db
        .select({
          amountCents: payouts.amountCents,
          currency: payouts.currency,
          status: payouts.status,
        })
        .from(payouts)
        .catch(() => []),
      ctx.db.select().from(plans).orderBy(plans.sortOrder),
      ctx.db
        .select({
          pending: sql<number>`count(*) filter (where ${referrals.status} = 'pending')::int`,
          rewarded: sql<number>`count(*) filter (where ${referrals.status} = 'rewarded')::int`,
        })
        .from(referrals)
        .catch(() => [{ pending: 0, rewarded: 0 }]),
    ]);

    const totalUsers = totalUsersRow[0]?.total ?? 0;
    const paidUsers = paidUsersRow[0]?.count ?? 0;
    const freeUsers = Math.max(0, totalUsers - paidUsers);
    const conversionRatePct = totalUsers > 0 ? Math.round((paidUsers / totalUsers) * 10000) / 100 : 0;

    const tryon = tryonAgg[0]!;
    const standardTryons = Math.max(0, tryon.totalSucceeded - tryon.hdTryons);

    const toEur = (cents: number, currency: string) => (currency === 'USD' ? usdCentsToEurCents(cents, usdToEur) : cents);
    const fashnActualEurCents = usdCentsToEurCents(tryon.fashnActualUsdCents, usdToEur);
    const freeTrialsFashnEurCents = usdCentsToEurCents(tryon.freeTrialsFashnUsdCents, usdToEur);
    const stylistAiEurCents = roundMetric(
      aiByKindProvider.filter((r) => r.kind === 'stylist').reduce((acc, r) => acc + toEur(r.costCents, r.currency), 0)
    );
    const allAiEurCents = roundMetric(
      aiByKindProvider.reduce((acc, r) => acc + toEur(r.costCents, r.currency), 0)
    );
    const estimatedStorageEurCents = roundMetric(tryon.totalSucceeded * storageCostPerTryonEurCents);

    let grossEurCents = 0;
    let refundedEurCents = 0;
    let failedCount = 0;
    let vatEurCents = 0;
    const webStripe = { count: 0, grossEurCents: 0, feesEurCents: 0 };
    const iosAppStore = { count: 0, grossEurCents: 0, feesEurCents: 0 };
    const otherChannel = { count: 0, grossEurCents: 0, feesEurCents: 0 };

    for (const p of paymentRows) {
      if (p.currency !== 'EUR') continue;
      if (p.status === 'failed') {
        failedCount += 1;
        continue;
      }
      if (p.status === 'refunded') {
        refundedEurCents += p.refundedCents > 0 ? p.refundedCents : p.amountCents;
        continue;
      }
      if (p.status !== 'succeeded') continue;
      grossEurCents += p.amountCents;
      vatEurCents += p.vatCents ?? splitVat(p.amountCents, vatRate).vatCents;
      if (p.provider === 'stripe') {
        webStripe.count += 1;
        webStripe.grossEurCents += p.amountCents;
        webStripe.feesEurCents += p.stripeFeeCents ?? stripeFeeCents(p.amountCents);
      } else if (p.provider.includes('app_store') || p.provider.startsWith('revenuecat')) {
        iosAppStore.count += 1;
        iosAppStore.grossEurCents += p.amountCents;
        iosAppStore.feesEurCents += appleIapFeeCents(p.amountCents, vatRate, appleIapFeeRate);
      } else {
        otherChannel.count += 1;
        otherChannel.grossEurCents += p.amountCents;
      }
    }

    const netExVatEurCents = grossEurCents - vatEurCents;
    const paymentFeesEurCents = webStripe.feesEurCents + iosAppStore.feesEurCents + otherChannel.feesEurCents;
    const totalVariableCostsEurCents = roundMetric(allAiEurCents + estimatedStorageEurCents);
    const contributionMarginEurCents = roundMetric(netExVatEurCents - paymentFeesEurCents - totalVariableCostsEurCents);

    const bankPayouts = { paidEurCents: 0, inTransitEurCents: 0, pendingEurCents: 0, failedEurCents: 0, count: 0 };
    for (const po of payoutRows) {
      if (po.currency !== 'EUR') continue;
      bankPayouts.count += 1;
      if (po.status === 'paid') bankPayouts.paidEurCents += po.amountCents;
      else if (po.status === 'in_transit') bankPayouts.inTransitEurCents += po.amountCents;
      else if (po.status === 'pending') bankPayouts.pendingEurCents += po.amountCents;
      else if (po.status === 'failed') bankPayouts.failedEurCents += po.amountCents;
    }

    const allPacks = planRows.filter((p) => p.kind === 'pack' && p.credits > 0);
    const basePricePerCredit = allPacks.length ? Math.max(...allPacks.map((p) => p.priceCents / p.credits)) : 0;
    const bestPack = allPacks.reduce<(typeof allPacks)[number] | null>((best, p) => {
      if (!best) return p;
      return p.priceCents / p.credits < best.priceCents / best.credits ? p : best;
    }, null);
    const assumptions = { usdToEur, vatRate, appleIapFeeRate, storageCostPerTryonEurCents };
    const premiumPlan = planRows.find((p) => p.id === 'premium_monthly');

    return {
      generatedAt: new Date().toISOString(),
      assumptions: { usdToEur, vatRate, appleIapFeeRate, storageCostPerTryonEurCents },
      users: {
        total: totalUsers,
        freeUsers,
        paidUsers,
        conversionRatePct,
        freeTrialEligibleCount: trialAbuseRow[0]?.eligible ?? 0,
        blockedAbuseAttempts: trialAbuseRow[0]?.blocked ?? 0,
      },
      referrals: referralStats[0] ?? { pending: 0, rewarded: 0 },
      tryons: {
        totalSucceeded: tryon.totalSucceeded,
        freeTryons: tryon.freeTryons,
        paidTryons: tryon.paidTryons,
        standardTryons,
        hdTryons: tryon.hdTryons,
        failedJobs: tryon.failedJobs,
      },
      costs: {
        fashnActualUsdCents: roundMetric(tryon.fashnActualUsdCents),
        fashnActualEurCents,
        fashnUncertainUsdCents: roundMetric(tryon.fashnUncertainUsdCents),
        freeTrialsFashnEurCents,
        stylistAiEurCents,
        allAiEurCents,
        estimatedStorageEurCents,
        totalVariableCostsEurCents,
      },
      revenue: {
        grossEurCents,
        refundedEurCents,
        failedCount,
        vatEurCents,
        netExVatEurCents,
        paymentFeesEurCents,
        byChannel: { webStripe, iosAppStore, other: otherChannel },
      },
      accounting: {
        paidByCustomersEurCents: grossEurCents,
        stripeFeesEurCents: webStripe.feesEurCents,
        paymentFeesTotalEurCents: paymentFeesEurCents,
        vatEurCents,
        aiServicesEurCents: allAiEurCents,
        storageVariableEurCents: estimatedStorageEurCents,
        remainingAmountEurCents: contributionMarginEurCents,
        refundedEurCents,
        bankPayouts,
      },
      profitability: {
        contributionMarginEurCents,
        avgCostPerUserEurCents: totalUsers > 0 ? roundMetric(totalVariableCostsEurCents / totalUsers) : 0,
        avgFashnCostPerUserEurCents: totalUsers > 0 ? roundMetric(fashnActualEurCents / totalUsers) : 0,
        avgRevenuePerUserEurCents: totalUsers > 0 ? roundMetric(grossEurCents / totalUsers) : 0,
        avgRevenuePerPaidUserEurCents: paidUsers > 0 ? roundMetric(grossEurCents / paidUsers) : 0,
        disclaimer:
          'Marge contributive après TVA, frais de paiement, FASHN, styliste IA et stockage variable estimé. Ne constitue pas un bénéfice net (elle doit encore couvrir les coûts fixes d’hébergement Vercel/Supabase, le support, la comptabilité et les impôts).',
      },
      unitCosts: unitTryOnCosts(assumptions),
      packEconomics: allPacks.map((p) => computePackEconomics(p, basePricePerCredit, bestPack?.id ?? '', assumptions)),
      subscriptionEconomics: computeSubscriptionEconomics(
        premiumPlan?.priceCents ?? 799,
        premiumPlan?.monthlyGenerations ?? 40,
        assumptions
      ),
    };
  });
}
