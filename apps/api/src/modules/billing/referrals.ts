import { randomBytes } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { payments, referralCodes, referrals, users } from '../../db/schema';
import { badRequest, conflict, notFound } from '../../lib/errors';
import { isUserFreeTrialEligible } from './trial-guard';

export const MAX_REWARDED_REFERRALS_PER_USER = 5;
export const REFERRER_BONUS_CREDITS = 2;
export const REFEREE_BONUS_CREDITS = 1;
const CLAIM_WINDOW_MS = 48 * 3600 * 1000;

function generateCode(): string {
  return `DRS-${randomBytes(3).toString('hex').toUpperCase()}`;
}

export async function ensureUserReferralCode(ctx: AppContext, userId: string): Promise<string> {
  const [existing] = await ctx.db.select().from(referralCodes).where(eq(referralCodes.userId, userId)).limit(1);
  if (existing) return existing.code;

  for (let i = 0; i < 6; i++) {
    const code = generateCode();
    try {
      const [inserted] = await ctx.db
        .insert(referralCodes)
        .values({ userId, code })
        .onConflictDoNothing()
        .returning();
      if (inserted) return inserted.code;
      const [reread] = await ctx.db.select().from(referralCodes).where(eq(referralCodes.userId, userId)).limit(1);
      if (reread) return reread.code;
    } catch {
      // collision rare sur le code : on réessaie
    }
  }
  throw new Error('Impossible de générer un code de parrainage unique.');
}

export async function claimReferralCode(ctx: AppContext, referredUserId: string, rawCode: string): Promise<typeof referrals.$inferSelect> {
  const code = rawCode.trim().toUpperCase();
  if (!code) throw badRequest('INVALID_REFERRAL_CODE', 'Code de parrainage invalide.');

  const [codeRow] = await ctx.db.select().from(referralCodes).where(eq(referralCodes.code, code)).limit(1);
  if (!codeRow) throw notFound('REFERRAL_CODE_NOT_FOUND', 'Ce code de parrainage est introuvable.');
  if (codeRow.userId === referredUserId) {
    throw badRequest('SELF_REFERRAL', 'Vous ne pouvez pas utiliser votre propre code de parrainage.');
  }

  const [referredUser] = await ctx.db.select().from(users).where(eq(users.id, referredUserId)).limit(1);
  if (!referredUser) throw notFound('USER_NOT_FOUND', 'Compte introuvable.');

  if (Date.now() - referredUser.createdAt.getTime() > CLAIM_WINDOW_MS) {
    throw badRequest('REFERRAL_WINDOW_EXPIRED', 'Un code de parrainage doit être saisi dans les 48 heures suivant l’inscription.');
  }

  const [existingPurchase] = await ctx.db
    .select({ id: payments.id })
    .from(payments)
    .where(and(eq(payments.userId, referredUserId), eq(payments.status, 'succeeded')))
    .limit(1);
  if (existingPurchase) {
    throw conflict('REFERRAL_AFTER_PURCHASE', 'Un code de parrainage doit être appliqué avant votre premier achat.');
  }

  const eligible = await isUserFreeTrialEligible(ctx.db, referredUserId);
  if (!eligible) {
    throw badRequest('REFERRAL_INELIGIBLE', 'Ce compte n’est pas éligible au programme de parrainage.');
  }

  const [already] = await ctx.db.select().from(referrals).where(eq(referrals.referredUserId, referredUserId)).limit(1);
  if (already) {
    throw conflict('REFERRAL_ALREADY_CLAIMED', 'Un code de parrainage a déjà été enregistré pour ce compte.');
  }

  const [rewardedRow] = await ctx.db
    .select({ count: sql<number>`count(*)::int` })
    .from(referrals)
    .where(and(eq(referrals.referrerUserId, codeRow.userId), eq(referrals.status, 'rewarded')));
  if ((rewardedRow?.count ?? 0) >= MAX_REWARDED_REFERRALS_PER_USER) {
    throw badRequest('REFERRAL_CAP_REACHED', 'Ce parrain a atteint la limite de 5 parrainages récompensés.');
  }

  const [row] = await ctx.db
    .insert(referrals)
    .values({
      referrerUserId: codeRow.userId,
      referredUserId,
      code,
      status: 'pending',
      referrerCredits: REFERRER_BONUS_CREDITS,
      refereeCredits: REFEREE_BONUS_CREDITS,
    })
    .returning();

  await ctx.audit({
    actorUserId: referredUserId,
    action: 'referral.claimed',
    targetType: 'referral',
    targetId: row!.id,
    metadata: { referrerUserId: codeRow.userId },
  });

  return row!;
}

/**
 * Déclenche les récompenses de parrainage uniquement après le premier achat confirmé du filleul.
 * Garantit aucune perte sur de fausses inscriptions et respecte le plafond de 5 parrainages par parrain.
 */
export async function settleReferralOnFirstPurchase(ctx: AppContext, referredUserId: string, paymentId: string): Promise<void> {
  const [referral] = await ctx.db
    .select()
    .from(referrals)
    .where(and(eq(referrals.referredUserId, referredUserId), eq(referrals.status, 'pending')))
    .limit(1);
  if (!referral) return;

  const [rewardedRow] = await ctx.db
    .select({ count: sql<number>`count(*)::int` })
    .from(referrals)
    .where(and(eq(referrals.referrerUserId, referral.referrerUserId), eq(referrals.status, 'rewarded')));

  if ((rewardedRow?.count ?? 0) >= MAX_REWARDED_REFERRALS_PER_USER) {
    await ctx.db
      .update(referrals)
      .set({ status: 'blocked', blockReason: 'referrer_cap_reached' })
      .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'pending')));
    return;
  }

  const [updated] = await ctx.db
    .update(referrals)
    .set({ status: 'rewarded', rewardedAt: new Date() })
    .where(and(eq(referrals.id, referral.id), eq(referrals.status, 'pending')))
    .returning();

  if (!updated) return;

  await ctx.ledger.grant(referral.referrerUserId, referral.referrerCredits, 'referral', `referral:${referral.id}:referrer`, {
    description: 'Bonus parrainage (1er achat du filleul)',
    referenceType: 'payment',
    referenceId: paymentId,
  });
  await ctx.ledger.grant(referral.referredUserId, referral.refereeCredits, 'referral', `referral:${referral.id}:referee`, {
    description: 'Bonus de bienvenue parrainage (1er achat)',
    referenceType: 'payment',
    referenceId: paymentId,
  });
  await ctx.audit({
    actorUserId: referredUserId,
    action: 'referral.rewarded',
    targetType: 'referral',
    targetId: referral.id,
    metadata: {
      referrerUserId: referral.referrerUserId,
      referrerCredits: referral.referrerCredits,
      refereeCredits: referral.refereeCredits,
    },
  });
}

export async function getReferralSummary(ctx: AppContext, userId: string) {
  const code = await ensureUserReferralCode(ctx, userId);
  const rows = await ctx.db
    .select({
      id: referrals.id,
      status: referrals.status,
      referrerCredits: referrals.referrerCredits,
      rewardedAt: referrals.rewardedAt,
      createdAt: referrals.createdAt,
      referredName: users.displayName,
    })
    .from(referrals)
    .leftJoin(users, eq(users.id, referrals.referredUserId))
    .where(eq(referrals.referrerUserId, userId))
    .orderBy(desc(referrals.createdAt));

  const [claimedByMe] = await ctx.db.select().from(referrals).where(eq(referrals.referredUserId, userId)).limit(1);

  const rewardedCount = rows.filter((r) => r.status === 'rewarded').length;
  const pendingCount = rows.filter((r) => r.status === 'pending').length;
  const totalEarnedCredits = rows
    .filter((r) => r.status === 'rewarded')
    .reduce((sum, r) => sum + r.referrerCredits, 0);

  return {
    code,
    rewardedCount,
    pendingCount,
    maxRewards: MAX_REWARDED_REFERRALS_PER_USER,
    remainingRewards: Math.max(0, MAX_REWARDED_REFERRALS_PER_USER - rewardedCount),
    referrerBonusCredits: REFERRER_BONUS_CREDITS,
    refereeBonusCredits: REFEREE_BONUS_CREDITS,
    totalEarnedCredits,
    hasClaimedReferrer: !!claimedByMe,
    claimedStatus: claimedByMe?.status ?? null,
    referrals: rows.map((r) => ({
      id: r.id,
      name: r.referredName || 'Membre DRESSIA',
      status: r.status,
      credits: r.status === 'rewarded' ? r.referrerCredits : 0,
      createdAt: r.createdAt,
      rewardedAt: r.rewardedAt,
    })),
  };
}
