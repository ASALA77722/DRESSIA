import { and, eq, gte, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { freeTrialClaims } from '../../db/schema';
import { sha256Hex } from '../../lib/crypto';

/** Domaines jetables courants : exclus des 3 essayages gratuits pour éviter les créations en masse. */
const DISPOSABLE_DOMAINS = new Set([
  '10minutemail.com',
  'getnada.com',
  'guerrillamail.com',
  'maildrop.cc',
  'mailinator.com',
  'mohmal.com',
  'sharklasers.com',
  'temp-mail.org',
  'tempmail.com',
  'trashmail.com',
  'yopmail.com',
  'yopmail.fr',
]);

/**
 * Normalise une adresse e-mail pour détecter les variantes d'un même compte :
 * - suppression des sous-adresses `+tag` ;
 * - suppression des points dans la partie locale pour Gmail / Googlemail.
 */
export function canonicalEmail(rawEmail: string): string {
  const clean = rawEmail.trim().toLowerCase();
  const at = clean.lastIndexOf('@');
  if (at <= 0) return clean;
  let local = clean.slice(0, at);
  let domain = clean.slice(at + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plus = local.indexOf('+');
  if (plus >= 0) local = local.slice(0, plus);
  if (domain === 'gmail.com') local = local.replace(/\./g, '');
  return `${local}@${domain}`;
}

export function isDisposableEmail(rawEmail: string): boolean {
  const clean = rawEmail.trim().toLowerCase();
  const at = clean.lastIndexOf('@');
  if (at <= 0) return false;
  const domain = clean.slice(at + 1);
  return DISPOSABLE_DOMAINS.has(domain);
}

function isLoopbackIp(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1' || ip === 'localhost';
}

export interface TrialEligibilityResult {
  eligible: boolean;
  reason: 'eligible' | 'duplicate_email' | 'disposable_email' | 'ip_rate_limit';
}

/**
 * Enregistre la demande de bienvenue (3 essayages gratuits, une seule fois) et vérifie qu'il ne s'agit
 * pas d'un double compte (même e-mail canonique après suppression, alias `+tag`, domaine jetable, rafale IP).
 */
export async function claimFreeTrialEligibility(
  db: Db,
  opts: { userId: string; email: string; ip: string; maxPerIp24h?: number; skipIpLimit?: boolean }
): Promise<TrialEligibilityResult> {
  const canonical = canonicalEmail(opts.email);
  const canonicalEmailHash = sha256Hex(`dressia:trial:email:${canonical}`);
  const ipHash = sha256Hex(`dressia:trial:ip:${opts.ip || 'unknown'}`);

  if (isDisposableEmail(opts.email)) {
    await db
      .insert(freeTrialClaims)
      .values({
        canonicalEmailHash,
        ipHash,
        userId: opts.userId,
        eligible: false,
        reason: 'disposable_email',
      })
      .onConflictDoNothing();
    return { eligible: false, reason: 'disposable_email' };
  }

  const [existing] = await db
    .select({ id: freeTrialClaims.id })
    .from(freeTrialClaims)
    .where(eq(freeTrialClaims.canonicalEmailHash, canonicalEmailHash))
    .limit(1);

  if (existing) {
    await db
      .insert(freeTrialClaims)
      .values({
        canonicalEmailHash,
        ipHash,
        userId: opts.userId,
        eligible: false,
        reason: 'duplicate_email',
      })
      .onConflictDoNothing();
    return { eligible: false, reason: 'duplicate_email' };
  }

  const maxPerIp = opts.maxPerIp24h ?? 3;
  if (!opts.skipIpLimit && !isLoopbackIp(opts.ip)) {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(freeTrialClaims)
      .where(and(eq(freeTrialClaims.ipHash, ipHash), eq(freeTrialClaims.eligible, true), gte(freeTrialClaims.createdAt, since)));
    if ((row?.count ?? 0) >= maxPerIp) {
      await db
        .insert(freeTrialClaims)
        .values({
          canonicalEmailHash,
          ipHash,
          userId: opts.userId,
          eligible: false,
          reason: 'ip_rate_limit',
        })
        .onConflictDoNothing();
      return { eligible: false, reason: 'ip_rate_limit' };
    }
  }

  await db
    .insert(freeTrialClaims)
    .values({
      canonicalEmailHash,
      ipHash,
      userId: opts.userId,
      eligible: true,
      reason: 'eligible',
    })
    .onConflictDoNothing();

  return { eligible: true, reason: 'eligible' };
}

/** Vérifie si un utilisateur est éligible aux 3 essayages gratuits (vrai par défaut pour les comptes antérieurs à la règle). */
export async function isUserFreeTrialEligible(db: Db, userId: string): Promise<boolean> {
  try {
    const [claim] = await db
      .select({ eligible: freeTrialClaims.eligible })
      .from(freeTrialClaims)
      .where(eq(freeTrialClaims.userId, userId))
      .limit(1);
    return claim ? claim.eligible : true;
  } catch {
    return true;
  }
}
