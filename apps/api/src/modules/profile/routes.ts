import { desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import {
  consents,
  creditLedger,
  files,
  garments,
  outfits,
  outfitItems,
  personPhotos,
  shoppingFavorites,
  stylistMessages,
  tryonJobs,
  userPreferences,
  users,
} from '../../db/schema';
import { verifyPassword } from '../../lib/crypto';
import { forbidden, notFound } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { accountSummary } from '../auth/routes';

export const CONSENT_TYPES = ['terms', 'privacy', 'analytics', 'marketing', 'ai_training'] as const;

const preferencesSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  accent: z.string().trim().min(1).max(30).optional(),
  personalizationEnabled: z.boolean().optional(),
  locale: z.string().trim().min(2).max(10).optional(),
  favoriteColors: z.array(z.string().trim().max(40)).max(20).optional(),
  favoriteBrands: z.array(z.string().trim().max(80)).max(30).optional(),
  preferredStyles: z.array(z.string().trim().max(40)).max(20).optional(),
  sizes: z.record(z.string().max(30), z.string().max(20)).optional(),
  notifications: z.record(z.string().max(30), z.boolean()).optional(),
  recommendationPrefs: z.partialRecord(z.enum(['unworn', 'complete', 'favorite', 'season']), z.boolean()).optional(),
  onboardingCompleted: z.boolean().optional(),
});

const profileSchema = z.object({ displayName: z.string().trim().min(1).max(80) });

const consentSchema = z.object({
  type: z.enum(CONSENT_TYPES),
  granted: z.boolean(),
});

const deleteSchema = z.object({
  password: z.string().min(1).max(128),
  confirm: z.literal('SUPPRIMER', { error: 'Saisissez SUPPRIMER pour confirmer la suppression.' }),
});

export function registerProfileRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  app.patch('/profile', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(profileSchema, req.body);
    await ctx.db.update(users).set({ displayName: body.displayName, updatedAt: new Date() }).where(eq(users.id, userId));
    return accountSummary(ctx, userId);
  });

  app.put('/profile/preferences', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(preferencesSchema, req.body);
    await ctx.db
      .insert(userPreferences)
      .values({ userId, ...body })
      .onConflictDoUpdate({ target: userPreferences.userId, set: { ...body, updatedAt: new Date() } });
    return accountSummary(ctx, userId);
  });

  app.get('/profile/consents', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const rows = await ctx.db.select().from(consents).where(eq(consents.userId, userId)).orderBy(desc(consents.grantedAt));
    const current: Record<string, { granted: boolean; version: string; grantedAt: Date }> = {};
    for (const row of rows) {
      if (!current[row.type]) current[row.type] = { granted: row.granted, version: row.version, grantedAt: row.grantedAt };
    }
    return { current, history: rows };
  });

  app.post('/profile/consents', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(consentSchema, req.body);
    // Les consentements contractuels ne peuvent pas être retirés sans supprimer le compte.
    if ((body.type === 'terms' || body.type === 'privacy') && !body.granted) {
      throw forbidden('CONSENT_REQUIRED', 'Les conditions et la politique de confidentialité sont nécessaires à l’utilisation du service.');
    }
    const version = body.type === 'terms' ? ctx.config.termsVersion : body.type === 'privacy' ? ctx.config.privacyVersion : '1.0';
    const [row] = await ctx.db
      .insert(consents)
      .values({ userId, type: body.type, granted: body.granted, version, ip: req.ip })
      .returning();
    await ctx.audit({ actorUserId: userId, action: 'consent.update', targetType: 'consent', targetId: body.type, metadata: { granted: body.granted }, ip: req.ip });
    return { consent: row };
  });

  /** Portabilité RGPD : export complet des données du compte (les photos restent accessibles via leurs liens privés). */
  app.get('/profile/export', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    const [prefs, consentRows, fileRows, garmentRows, outfitRows, itemRows, photoRows, jobRows, ledgerRows, messageRows, favoriteRows] =
      await Promise.all([
        ctx.db.select().from(userPreferences).where(eq(userPreferences.userId, userId)),
        ctx.db.select().from(consents).where(eq(consents.userId, userId)),
        ctx.db.select().from(files).where(eq(files.ownerId, userId)),
        ctx.db.select().from(garments).where(eq(garments.userId, userId)),
        ctx.db.select().from(outfits).where(eq(outfits.userId, userId)),
        ctx.db
          .select({ outfitId: outfitItems.outfitId, garmentId: outfitItems.garmentId, slot: outfitItems.slot })
          .from(outfitItems)
          .innerJoin(outfits, eq(outfitItems.outfitId, outfits.id))
          .where(eq(outfits.userId, userId)),
        ctx.db.select().from(personPhotos).where(eq(personPhotos.userId, userId)),
        ctx.db.select().from(tryonJobs).where(eq(tryonJobs.userId, userId)),
        ctx.db.select().from(creditLedger).where(eq(creditLedger.userId, userId)),
        ctx.db.select().from(stylistMessages).where(eq(stylistMessages.userId, userId)),
        ctx.db.select().from(shoppingFavorites).where(eq(shoppingFavorites.userId, userId)),
      ]);
    const { passwordHash: _ignored, ...safeUser } = user;
    return {
      exportedAt: new Date().toISOString(),
      account: safeUser,
      preferences: prefs[0] ?? null,
      consents: consentRows,
      files: fileRows.map((f) => ({ id: f.id, kind: f.kind, mimeType: f.mimeType, sizeBytes: f.sizeBytes, createdAt: f.createdAt })),
      garments: garmentRows,
      outfits: outfitRows.map((o) => ({ ...o, items: itemRows.filter((i) => i.outfitId === o.id) })),
      personPhotos: photoRows,
      tryonJobs: jobRows,
      credits: ledgerRows,
      stylistMessages: messageRows,
      shoppingFavorites: favoriteRows,
    };
  });

  /** Droit à l'effacement : supprime le compte, toutes les données et tous les fichiers privés. */
  app.delete('/profile', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    const body = parse(deleteSchema, req.body);
    const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
    if (!(await verifyPassword(body.password, user.passwordHash))) {
      throw forbidden('INVALID_PASSWORD', 'Mot de passe incorrect.');
    }
    const owned = await ctx.db.select({ id: files.id, storageKey: files.storageKey }).from(files).where(eq(files.ownerId, userId));
    for (const f of owned) {
      try {
        await ctx.storage.delete(f.storageKey);
      } catch (err) {
        await ctx.logError({ level: 'warn', code: 'FILE_DELETE_FAILED', message: String(err), userId, context: { fileId: f.id } });
      }
    }
    await ctx.db.delete(users).where(eq(users.id, userId));
    await ctx.audit({ action: 'account.delete', targetType: 'user', targetId: userId, metadata: { filesDeleted: owned.length }, ip: req.ip });
    return { ok: true, message: 'Votre compte et vos données ont été supprimés.' };
  });
}
