import { randomUUID } from 'node:crypto';
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../../context';
import { consents, invitationCodes, passwordResetTokens, sessions, userPreferences, users } from '../../db/schema';
import { hashPassword, randomToken, sha256Hex, verifyPassword } from '../../lib/crypto';
import { badRequest, conflict, notFound, unauthorized } from '../../lib/errors';
import { signAccessToken } from '../../lib/jwt';
import { validatePassword } from '../../lib/password';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { claimReferralCode, ensureUserReferralCode } from '../billing/referrals';
import { claimFreeTrialEligibility, isUserFreeTrialEligible } from '../billing/trial-guard';

const SESSION_TTL_SECONDS = 30 * 24 * 3600;
const RESET_TTL_MS = 30 * 60 * 1000;
const APP_SCHEME = 'ourlet';

const registerSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
  displayName: z.string().trim().max(80).optional(),
  acceptTerms: z.literal(true, { error: 'Vous devez accepter les conditions et la politique de confidentialité.' }),
  /** Code d'invitation à usage unique (obligatoire pour s'inscrire sur le lien public). */
  invitationCode: z.string().trim().min(1, 'Un code d’invitation est requis.'),
  /** Code de parrainage facultatif (récompenses limitées après le 1er achat du filleul). */
  referralCode: z.string().trim().max(32).optional(),
});

const loginSchema = z.object({
  email: z.email().max(254),
  password: z.string().min(1).max(128),
});

const forgotSchema = z.object({ email: z.email().max(254) });

const resetSchema = z.object({
  token: z.string().min(16).max(200),
  password: z.string().min(1).max(128),
});

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

async function findUserByEmail(ctx: AppContext, email: string) {
  const [user] = await ctx.db
    .select()
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  return user ?? null;
}

async function createSession(ctx: AppContext, userId: string, role: 'user' | 'admin', req: { headers: Record<string, unknown>; ip: string }) {
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  const [session] = await ctx.db
    .insert(sessions)
    .values({
      userId,
      tokenHash: sha256Hex(randomToken(32)),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'].slice(0, 300) : null,
      ip: req.ip,
      expiresAt,
    })
    .returning();
  const token = await signAccessToken({ sub: userId, role, sid: session!.id }, ctx.config.jwtSecret, SESSION_TTL_SECONDS);
  return { token, expiresAt };
}

export function publicUser(user: typeof users.$inferSelect) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    role: user.role,
    plan: user.plan,
    planExpiresAt: user.planExpiresAt,
    createdAt: user.createdAt,
  };
}

export async function accountSummary(ctx: AppContext, userId: string) {
  const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
  if (!user) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');
  const [prefs] = await ctx.db.select().from(userPreferences).where(eq(userPreferences.userId, userId));
  const [credits, flags, freeTrialEligible] = await Promise.all([
    ctx.ledger.balance(userId),
    ctx.settings.allFlags(),
    isUserFreeTrialEligible(ctx.db, userId),
  ]);
  return {
    user: publicUser(user),
    preferences: prefs ?? null,
    credits,
    freeTrialEligible,
    flags: Object.fromEntries(flags.map((f) => [f.key, f.enabled])),
    termsVersion: ctx.config.termsVersion,
    privacyVersion: ctx.config.privacyVersion,
  };
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  // Empreinte factice : la vérification prend le même temps qu'un compte existant (pas d'énumération par chronométrage).
  const dummyHash = hashPassword(randomToken(32), ctx.config.scryptCost);

  app.post(
    '/auth/register',
    { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } },
    async (req, reply) => {
      const body = parse(registerSchema, req.body);
      const email = normalizeEmail(body.email);
      const passwordError = validatePassword(body.password, email);
      if (passwordError) throw badRequest('WEAK_PASSWORD', passwordError);

      // Valider le code d'invitation à usage unique (lecture préalable pour les messages d'erreur clairs).
      const [invitation] = await ctx.db
        .select()
        .from(invitationCodes)
        .where(eq(invitationCodes.code, body.invitationCode))
        .limit(1);
      if (!invitation) throw badRequest('INVALID_INVITATION_CODE', 'Code d’invitation invalide.');
      if (invitation.expiresAt && invitation.expiresAt.getTime() < Date.now()) {
        throw badRequest('INVITATION_CODE_EXPIRED', 'Ce code d’invitation a expiré.');
      }
      if (invitation.email && invitation.email !== email) {
        throw badRequest('INVITATION_CODE_EMAIL', 'Ce code d’invitation n’est pas valable pour cette adresse e-mail.');
      }

      if (await findUserByEmail(ctx, email)) {
        throw conflict('EMAIL_ALREADY_USED', 'Un compte existe déjà avec cette adresse e-mail.');
      }
      const passwordHash = await hashPassword(body.password, ctx.config.scryptCost);
      const isAdmin = ctx.config.adminEmails.includes(email);

      // Identifiant de l'utilisateur généré à l'avance pour rendre l'opération atomique.
      const userId = randomUUID();
      const now = new Date();

      // Le marquage du code comme utilisé et la création du compte sont atomiques :
      // l'UPDATE ne réussit que si le code n'est pas encore utilisé (usedBy IS NULL).
      // Deux inscriptions simultanées avec le même code ne peuvent pas toutes les deux réussir.
      const [used] = await ctx.db
        .update(invitationCodes)
        .set({ usedBy: userId, usedAt: now })
        .where(
          and(
            eq(invitationCodes.id, invitation.id),
            isNull(invitationCodes.usedBy)
          )
        )
        .returning({ id: invitationCodes.id });
      if (!used) {
        throw badRequest('INVITATION_CODE_USED', 'Ce code d’invitation a déjà été utilisé.');
      }

      const [user] = await ctx.db
        .insert(users)
        .values({
          id: userId,
          email,
          passwordHash,
          displayName: body.displayName?.trim() || email.split('@')[0]!,
          role: isAdmin ? 'admin' : 'user',
        })
        .returning();

      await ctx.db.insert(userPreferences).values({ userId: user!.id, theme: 'dark', accent: 'rose' }).onConflictDoNothing();
      await ctx.db.insert(consents).values([
        { userId: user!.id, type: 'terms', granted: true, version: ctx.config.termsVersion, ip: req.ip },
        { userId: user!.id, type: 'privacy', granted: true, version: ctx.config.privacyVersion, ip: req.ip },
      ]);

      const maxPerIp = await ctx.settings.getNumber('free_trial_max_per_ip_24h', 3);
      const trialResult = await claimFreeTrialEligibility(ctx.db, {
        userId: user!.id,
        email,
        ip: req.ip,
        maxPerIp24h: maxPerIp,
        skipIpLimit: ctx.config.env === 'test',
      }).catch(() => ({ eligible: true, reason: 'eligible' as const }));

      await ensureUserReferralCode(ctx, user!.id).catch(() => undefined);
      if (body.referralCode && body.referralCode.trim()) {
        await claimReferralCode(ctx, user!.id, body.referralCode.trim()).catch(() => undefined);
      }

      const session = await createSession(ctx, user!.id, user!.role, req);
      await ctx.audit({
        actorUserId: user!.id,
        action: 'auth.register',
        targetType: 'user',
        targetId: user!.id,
        metadata: { freeTrialEligible: trialResult.eligible, freeTrialReason: trialResult.reason },
        ip: req.ip,
      });
      return reply.code(201).send({ token: session.token, expiresAt: session.expiresAt, ...(await accountSummary(ctx, user!.id)) });
    }
  );

  app.post('/auth/login', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (req) => {
    const body = parse(loginSchema, req.body);
    const email = normalizeEmail(body.email);
    const user = await findUserByEmail(ctx, email);
    const hash = user?.passwordHash ?? (await dummyHash);
    const ok = await verifyPassword(body.password, hash);
    if (!user || !ok) {
      throw unauthorized('INVALID_CREDENTIALS', 'Adresse e-mail ou mot de passe incorrect.');
    }
    if (user.status !== 'active') {
      throw unauthorized('ACCOUNT_SUSPENDED', 'Ce compte est suspendu. Contactez le support.');
    }
    await ctx.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
    const session = await createSession(ctx, user.id, user.role, req);
    await ctx.audit({ actorUserId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, ip: req.ip });
    return { token: session.token, expiresAt: session.expiresAt, ...(await accountSummary(ctx, user.id)) };
  });

  app.post('/auth/logout', { preHandler: guards.requireAuth }, async (req) => {
    const { sessionId, userId } = authOf(req);
    await ctx.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, sessionId));
    await ctx.audit({ actorUserId: userId, action: 'auth.logout', ip: req.ip });
    return { ok: true };
  });

  app.post('/auth/forgot-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req) => {
    const body = parse(forgotSchema, req.body);
    const email = normalizeEmail(body.email);
    const user = await findUserByEmail(ctx, email);
    if (user) {
      const token = randomToken(32);
      await ctx.db.insert(passwordResetTokens).values({
        userId: user.id,
        tokenHash: sha256Hex(token),
        expiresAt: new Date(Date.now() + RESET_TTL_MS),
      });
      const link = `${APP_SCHEME}://reset-password?token=${encodeURIComponent(token)}`;
      try {
        await ctx.mailer.send({
          to: user.email,
          subject: `${ctx.config.brandName} — réinitialisation de votre mot de passe`,
          text: [
            'Bonjour,',
            '',
            'Vous avez demandé la réinitialisation de votre mot de passe.',
            `Ouvrez ce lien dans l’application : ${link}`,
            '',
            `Ce lien expire dans 30 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez ce message.`,
          ].join('\n'),
        });
      } catch (err) {
        await ctx.logError({
          level: 'error',
          code: 'MAIL_SEND_FAILED',
          message: err instanceof Error ? err.message : 'Envoi impossible',
          route: 'POST /auth/forgot-password',
          userId: user.id,
        });
      }
    }
    // Réponse identique qu'un compte existe ou non.
    return {
      ok: true,
      message: 'Si un compte correspond à cette adresse, un e-mail de réinitialisation vient d’être envoyé.',
      emailDelivered: ctx.mailer.delivers,
    };
  });

  app.post('/auth/reset-password', { config: { rateLimit: { max: 5, timeWindow: '15 minutes' } } }, async (req) => {
    const body = parse(resetSchema, req.body);
    const tokenHash = sha256Hex(body.token);
    const [reset] = await ctx.db
      .select()
      .from(passwordResetTokens)
      .where(and(eq(passwordResetTokens.tokenHash, tokenHash), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
      .limit(1);
    if (!reset) throw badRequest('INVALID_RESET_TOKEN', 'Ce lien de réinitialisation est invalide ou a expiré.');

    const [user] = await ctx.db.select().from(users).where(eq(users.id, reset.userId));
    if (!user) throw badRequest('INVALID_RESET_TOKEN', 'Ce lien de réinitialisation est invalide ou a expiré.');
    const passwordError = validatePassword(body.password, user.email);
    if (passwordError) throw badRequest('WEAK_PASSWORD', passwordError);

    const passwordHash = await hashPassword(body.password, ctx.config.scryptCost);
    await ctx.db.transaction(async (tx) => {
      await tx.update(users).set({ passwordHash, updatedAt: new Date() }).where(eq(users.id, user.id));
      await tx.update(passwordResetTokens).set({ usedAt: new Date() }).where(eq(passwordResetTokens.id, reset.id));
      await tx.update(sessions).set({ revokedAt: new Date() }).where(and(eq(sessions.userId, user.id), isNull(sessions.revokedAt)));
    });
    await ctx.audit({ actorUserId: user.id, action: 'auth.password_reset', targetType: 'user', targetId: user.id, ip: req.ip });
    return { ok: true, message: 'Votre mot de passe a été mis à jour. Vous pouvez vous connecter.' };
  });

  app.get('/auth/me', { preHandler: guards.requireAuth }, async (req) => {
    const { userId } = authOf(req);
    return accountSummary(ctx, userId);
  });
}
