import { and, desc, eq, sql } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { creditLedger, creditReservations, users, type LedgerReason } from '../../db/schema';
import { AppError, badRequest } from '../../lib/errors';

export interface LedgerEntry {
  id: string;
  delta: number;
  balanceAfter: number;
  reason: LedgerReason;
  description: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdAt: Date;
}

export interface CreditBalance {
  balance: number;
  held: number;
  available: number;
}

/**
 * Registre des crédits : chaque mouvement est une écriture immuable, idempotente (clé unique)
 * et le solde est la somme des écritures. Les réservations « held » garantissent qu'aucun crédit
 * n'est débité tant que la génération n'a pas réussi.
 */
export class CreditLedger {
  constructor(private readonly db: Db) {}

  async balance(userId: string): Promise<CreditBalance> {
    const [b] = await this.db
      .select({ v: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId));
    const [h] = await this.db
      .select({ v: sql<number>`coalesce(sum(${creditReservations.amount}), 0)::int` })
      .from(creditReservations)
      .where(and(eq(creditReservations.userId, userId), eq(creditReservations.status, 'held')));
    const balance = b?.v ?? 0;
    const held = h?.v ?? 0;
    return { balance, held, available: balance - held };
  }

  private async sumBalance(
    tx: Parameters<Parameters<Db['transaction']>[0]>[0],
    userId: string
  ): Promise<number> {
    const [row] = await tx
      .select({ v: sql<number>`coalesce(sum(${creditLedger.delta}), 0)::int` })
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId));
    return row?.v ?? 0;
  }

  private async lockUser(tx: Parameters<Parameters<Db['transaction']>[0]>[0], userId: string): Promise<void> {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update');
  }

  /** Crédite le compte (achat, abonnement, remboursement, geste commercial). Idempotent. */
  async grant(
    userId: string,
    amount: number,
    reason: LedgerReason,
    idempotencyKey: string,
    opts: { description?: string; referenceType?: string; referenceId?: string } = {}
  ): Promise<LedgerEntry> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw badRequest('INVALID_AMOUNT', 'Le nombre de crédits doit être un entier positif.');
    }
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const [existing] = await tx.select().from(creditLedger).where(eq(creditLedger.idempotencyKey, idempotencyKey));
      if (existing) return existing;
      const balanceAfter = (await this.sumBalance(tx, userId)) + amount;
      const [row] = await tx
        .insert(creditLedger)
        .values({
          userId,
          delta: amount,
          balanceAfter,
          reason,
          idempotencyKey,
          description: opts.description ?? null,
          referenceType: opts.referenceType ?? null,
          referenceId: opts.referenceId ?? null,
        })
        .returning();
      return row!;
    });
  }

  /** Débite le compte (opération administrative ou remboursement d'achat). Échoue si le solde est insuffisant. */
  async debit(
    userId: string,
    amount: number,
    reason: LedgerReason,
    idempotencyKey: string,
    opts: { description?: string; referenceType?: string; referenceId?: string } = {}
  ): Promise<LedgerEntry> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw badRequest('INVALID_AMOUNT', 'Le nombre de crédits doit être un entier positif.');
    }
    return this.db.transaction(async (tx) => {
      await this.lockUser(tx, userId);
      const [existing] = await tx.select().from(creditLedger).where(eq(creditLedger.idempotencyKey, idempotencyKey));
      if (existing) return existing;
      const [heldRow] = await tx
        .select({ v: sql<number>`coalesce(sum(${creditReservations.amount}), 0)::int` })
        .from(creditReservations)
        .where(and(eq(creditReservations.userId, userId), eq(creditReservations.status, 'held')));
      const available = (await this.sumBalance(tx, userId)) - (heldRow?.v ?? 0);
      if (available < amount) {
        throw new AppError(409, 'INSUFFICIENT_CREDITS', 'Solde de crédits insuffisant pour cette opération.');
      }
      const balanceAfter = (await this.sumBalance(tx, userId)) - amount;
      const [row] = await tx
        .insert(creditLedger)
        .values({
          userId,
          delta: -amount,
          balanceAfter,
          reason,
          idempotencyKey,
          description: opts.description ?? null,
          referenceType: opts.referenceType ?? null,
          referenceId: opts.referenceId ?? null,
        })
        .returning();
      return row!;
    });
  }

  /** Réserve des crédits pour un essayage. Échoue si le solde disponible est insuffisant. */
  async reserve(
    userId: string,
    amount: number,
    jobId?: string,
    outerTx?: Parameters<Parameters<Db['transaction']>[0]>[0]
  ): Promise<{ reservationId: string }> {
    if (!Number.isInteger(amount) || amount <= 0) {
      throw badRequest('INVALID_AMOUNT', 'Le nombre de crédits doit être un entier positif.');
    }
    const run = async (tx: Parameters<Parameters<Db['transaction']>[0]>[0]) => {
      if (!outerTx) await this.lockUser(tx, userId);
      const [heldRow] = await tx
        .select({ v: sql<number>`coalesce(sum(${creditReservations.amount}), 0)::int` })
        .from(creditReservations)
        .where(and(eq(creditReservations.userId, userId), eq(creditReservations.status, 'held')));
      const available = (await this.sumBalance(tx, userId)) - (heldRow?.v ?? 0);
      if (available < amount) {
        throw new AppError(402, 'INSUFFICIENT_CREDITS', 'Crédits insuffisants pour cet essayage.');
      }
      const [row] = await tx
        .insert(creditReservations)
        .values({ userId, jobId: jobId ?? null, amount, status: 'held' })
        .returning();
      return { reservationId: row!.id };
    };
    return outerTx ? run(outerTx) : this.db.transaction(run);
  }

  /** Débite définitivement les crédits réservés (uniquement après une génération réussie). */
  async capture(reservationId: string, idempotencyKey: string, description: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [res] = await tx.select().from(creditReservations).where(eq(creditReservations.id, reservationId)).for('update');
      if (!res) throw badRequest('RESERVATION_NOT_FOUND', 'Réservation de crédits introuvable.');
      if (res.status === 'captured') return;
      if (res.status === 'released') throw badRequest('RESERVATION_RELEASED', 'Cette réservation a déjà été libérée.');
      await this.lockUser(tx, res.userId);
      const [existing] = await tx.select().from(creditLedger).where(eq(creditLedger.idempotencyKey, idempotencyKey));
      if (!existing) {
        const balanceAfter = (await this.sumBalance(tx, res.userId)) - res.amount;
        await tx.insert(creditLedger).values({
          userId: res.userId,
          delta: -res.amount,
          balanceAfter,
          reason: 'tryon',
          idempotencyKey,
          description,
          referenceType: 'tryon_job',
          referenceId: res.jobId,
        });
      }
      await tx
        .update(creditReservations)
        .set({ status: 'captured', updatedAt: new Date() })
        .where(eq(creditReservations.id, reservationId));
    });
  }

  /** Libère les crédits réservés (génération échouée ou annulée) : aucun débit n'est effectué. */
  async release(reservationId: string): Promise<void> {
    await this.db
      .update(creditReservations)
      .set({ status: 'released', updatedAt: new Date() })
      .where(and(eq(creditReservations.id, reservationId), eq(creditReservations.status, 'held')));
  }

  async history(userId: string, limit = 50): Promise<LedgerEntry[]> {
    return this.db
      .select()
      .from(creditLedger)
      .where(eq(creditLedger.userId, userId))
      .orderBy(desc(creditLedger.createdAt))
      .limit(Math.min(Math.max(limit, 1), 200));
  }
}
