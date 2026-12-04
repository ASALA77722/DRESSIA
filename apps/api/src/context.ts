import { createHmac, timingSafeEqual } from 'node:crypto';
import type { AppConfig } from './config';
import type { Db } from './db/client';
import { auditLogs, errorLogs, aiUsageLogs } from './db/schema';
import type { Mailer } from './lib/mailer';
import { redactText, sanitizeObject } from './lib/redact';
import { CreditLedger } from './modules/credits/ledger';
import type { StorageProvider } from './modules/files/storage';
import { ProviderRegistry } from './modules/providers/registry';
import { SettingsService } from './modules/settings/service';
import type { GarmentClassifier } from './modules/wardrobe/classifier';
import type { FetchLike } from './modules/tryon/providers/types';

export interface AppContext {
  config: AppConfig;
  db: Db;
  storage: StorageProvider;
  mailer: Mailer;
  classifier: GarmentClassifier | null;
  /** Client HTTP injectable (tests) utilisé pour les appels aux fournisseurs externes. */
  fetchImpl?: FetchLike;
  settings: SettingsService;
  ledger: CreditLedger;
  providers: ProviderRegistry;
  audit: (entry: {
    actorUserId?: string | null;
    action: string;
    targetType?: string;
    targetId?: string;
    metadata?: unknown;
    ip?: string | null;
  }) => Promise<void>;
  logError: (entry: {
    level: 'error' | 'warn';
    code?: string;
    message: string;
    route?: string;
    userId?: string | null;
    context?: unknown;
  }) => Promise<void>;
  logAiUsage: (entry: {
    userId?: string | null;
    kind: string;
    provider: string;
    model?: string | null;
    jobId?: string | null;
    status: 'succeeded' | 'failed';
    durationMs?: number;
    costCents?: number;
    costCertain?: boolean;
    costBasis?: string | null;
    currency?: string;
    tokensIn?: number;
    tokensOut?: number;
    errorCode?: string;
  }) => Promise<void>;
}

export function createContext(deps: {
  config: AppConfig;
  db: Db;
  storage: StorageProvider;
  mailer: Mailer;
  classifier: GarmentClassifier | null;
  fetchImpl?: FetchLike;
}): AppContext {
  const { db } = deps;
  return {
    ...deps,
    settings: new SettingsService(db),
    ledger: new CreditLedger(db),
    providers: new ProviderRegistry(db, deps.config, deps.fetchImpl),
    audit: async (entry) => {
      try {
        await db.insert(auditLogs).values({
          actorUserId: entry.actorUserId ?? null,
          action: entry.action,
          targetType: entry.targetType ?? null,
          targetId: entry.targetId ?? null,
          metadata: entry.metadata === undefined || entry.metadata === null ? null : sanitizeObject(entry.metadata),
          ip: entry.ip ?? null,
        });
      } catch (err) {
        console.error('[audit] écriture impossible', err);
      }
    },
    logError: async (entry) => {
      try {
        await db.insert(errorLogs).values({
          level: entry.level,
          code: entry.code ?? null,
          message: redactText(entry.message).slice(0, 2000),
          route: entry.route ?? null,
          userId: entry.userId ?? null,
          context: entry.context === undefined || entry.context === null ? null : sanitizeObject(entry.context),
        });
      } catch (err) {
        console.error('[error-log] écriture impossible', err);
      }
    },
    logAiUsage: async (entry) => {
      try {
        await db.insert(aiUsageLogs).values({
          userId: entry.userId ?? null,
          kind: entry.kind,
          provider: entry.provider,
          model: entry.model ?? null,
          jobId: entry.jobId ?? null,
          status: entry.status,
          durationMs: entry.durationMs ?? null,
          costCents: entry.costCents ?? 0,
          costCertain: entry.costCertain ?? true,
          costBasis: entry.costBasis ?? null,
          currency: entry.currency ?? 'USD',
          tokensIn: entry.tokensIn ?? null,
          tokensOut: entry.tokensOut ?? null,
          errorCode: entry.errorCode ?? null,
        });
      } catch (err) {
        console.error('[ai-usage] écriture impossible', err);
      }
    },
  };
}

/**
 * URL signée de courte durée pour afficher une photo privée (balise <img> sur le Web).
 * La signature lie le fichier, son propriétaire et l'expiration : le lien n'est pas partageable durablement.
 */
export function signedFileUrl(secret: string, fileId: string, userId: string, ttlSeconds = 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const sig = createHmac('sha256', secret).update(`${fileId}:${userId}:${exp}`).digest('base64url');
  return `/api/v1/files/${fileId}?exp=${exp}&sig=${sig}`;
}

export function verifyFileSignature(secret: string, fileId: string, userId: string, exp: number, sig: string): boolean {
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return false;
  const expected = createHmac('sha256', secret).update(`${fileId}:${userId}:${exp}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
