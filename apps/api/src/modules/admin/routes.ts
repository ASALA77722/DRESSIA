import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import {
  aiUsageLogs,
  auditLogs,
  creditLedger,
  errorLogs,
  garments,
  outfits,
  payments,
  plans,
  shoppingSources,
  tryonJobs,
  users,
} from '../../db/schema';
import { encryptSecret } from '../../lib/crypto';
import { badRequest, notFound } from '../../lib/errors';
import { pagination, parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';

const providerUpdateSchema = z.object({
  isEnabled: z.boolean().optional(),
  isDefault: z.boolean().optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  secret: z.string().max(20_000).nullable().optional(),
  costPerGenerationCents: z.number().int().min(0).max(1_000_000).optional(),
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
          costCents: sql<number>`coalesce(sum(${aiUsageLogs.costCents}), 0)::int`,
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
    ]);

    const aiCostEurCents = aiStats.reduce((acc, s) => acc + Math.round(s.costCents * (s.currency === 'USD' ? usdToEur : 1)), 0);
    const revenueCents = revenueStats.filter((r) => r.status === 'succeeded' && r.currency === 'EUR').reduce((acc, r) => acc + r.amountCents, 0);
    return {
      generatedAt: new Date().toISOString(),
      users: userStats[0],
      content: { garments: garmentCount[0]?.v ?? 0, outfits: outfitCount[0]?.v ?? 0 },
      tryon: {
        byStatus: Object.fromEntries(jobStats.map((j) => [j.status, { jobs: j.jobs, generations: j.generations }])),
        generations: jobStats.reduce((acc, j) => acc + j.generations, 0),
      },
      ai: {
        byProvider: aiStats,
        estimatedCostEurCents: aiCostEurCents,
        usdToEur,
        note: 'Coûts estimés à partir des tarifs configurés par fournisseur ; à rapprocher des factures réelles.',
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
    if (body.trainsOnData === true && kind === 'tryon') {
      throw badRequest('TRAINING_NOT_ALLOWED', 'Un fournisseur d’essayage ne peut pas être activé avec entraînement sur les photos des utilisateurs.');
    }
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

  app.get('/admin/settings', { preHandler: requireAdmin }, async () => ({
    settings: await ctx.settings.all(),
    flags: await ctx.settings.allFlags(),
  }));

  app.put('/admin/settings/:key', { preHandler: requireAdmin }, async (req) => {
    const { userId: actorId } = authOf(req);
    const { key } = parse(z.object({ key: z.string().min(1).max(80) }), req.params);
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
        creditsCharged: tryonJobs.creditsCharged,
        errorCode: tryonJobs.errorCode,
        createdAt: tryonJobs.createdAt,
        finishedAt: tryonJobs.finishedAt,
      })
      .from(tryonJobs)
      .orderBy(desc(tryonJobs.createdAt))
      .limit(limit);
    return { jobs: rows };
  });

  app.get('/admin/payments', { preHandler: requireAdmin }, async (req) => {
    const { limit } = pagination(req.query as Record<string, unknown>, 50, 200);
    const rows = await ctx.db.select().from(payments).orderBy(desc(payments.createdAt)).limit(limit);
    return { payments: rows.map((p) => ({ ...p, raw: undefined })) };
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
}
