import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import { buildApp } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';
import { createContext } from '../src/context';
import { createDatabase, runMigrations, type DatabaseHandle } from '../src/db/client';
import { seedDatabase } from '../src/db/seed';
import { appSettings, featureFlags, plans, providerConfigs, shoppingSources, users } from '../src/db/schema';
import { ConsoleMailer } from '../src/lib/mailer';
import { LocalStorage } from '../src/modules/files/storage';
import { registerUser, type TestServer } from './helpers';

/** Message complet d'une erreur, chaîne des causes comprise (Drizzle enveloppe l'erreur du pilote). */
function messageOf(err: unknown): string {
  const parts: string[] = [];
  let current: unknown = err;
  for (let depth = 0; depth < 5 && current; depth += 1) {
    if (current instanceof Error) {
      parts.push(current.message);
      current = (current as Error & { cause?: unknown }).cause;
    } else {
      parts.push(String(current));
      break;
    }
  }
  return parts.join(' | ');
}

/** Un démarrage de l'API sur une base déjà ouverte : seed, puis contexte et application. */
async function startServer(handle: DatabaseHandle, config: AppConfig): Promise<TestServer> {
  await seedDatabase(handle.db);
  const storage = new LocalStorage(config.storageDir);
  const mailer = new ConsoleMailer();
  const ctx = createContext({ config, db: handle.db, storage, mailer, classifier: null });
  ctx.fetchImpl = undefined;
  await ctx.settings.load();
  const app = await buildApp(ctx);
  await app.ready();
  return {
    app,
    ctx,
    handle,
    mailer,
    config,
    // La base reste ouverte entre deux démarrages ; seule l'application est fermée.
    close: async () => {
      await app.close();
    },
  };
}

const countRows = async (handle: DatabaseHandle, table: PgTable): Promise<number> => {
  const rows = await handle.db.select({ n: count() }).from(table);
  return rows[0]!.n;
};

describe('démarrages répétés : le seed ne crée aucun doublon', () => {
  let handle: DatabaseHandle;
  let config: AppConfig;

  beforeAll(async () => {
    handle = await createDatabase({ pgliteDataDir: 'memory://', inMemory: true });
    await runMigrations(handle);
    config = loadConfig(
      { storageDir: mkdtempSync(join(tmpdir(), 'ourlet-test-')), publicBaseUrl: 'http://localhost:4000' },
      { NODE_ENV: 'test', ADMIN_EMAILS: '' }
    );
  });
  afterAll(async () => handle.close());

  it('n’ajoute aucune source eBay aux démarrages suivants', async () => {
    // Premier démarrage.
    const first = await startServer(handle, config);
    const { token, userId } = await registerUser(first, 'seed@exemple.fr');
    await handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, userId));
    const auth = { authorization: `Bearer ${token}` };

    const userSources = await first.app.inject({ method: 'GET', url: '/api/v1/shopping/sources', headers: auth });
    expect(userSources.statusCode).toBe(200);
    expect(userSources.json().sources).toHaveLength(1);
    expect(userSources.json().sources[0]).toMatchObject({ name: 'eBay Browse API', kind: 'ebay', isEnabled: false });
    const adminSources = await first.app.inject({ method: 'GET', url: '/api/v1/admin/sources', headers: auth });
    expect(adminSources.statusCode).toBe(200);
    expect(adminSources.json().sources).toHaveLength(1);
    const sourceId = adminSources.json().sources[0].id as string;
    await first.close();

    // Deuxième démarrage sur la même base.
    const second = await startServer(handle, config);
    const userSources2 = await second.app.inject({ method: 'GET', url: '/api/v1/shopping/sources', headers: auth });
    expect(userSources2.statusCode).toBe(200);
    expect(userSources2.json().sources).toHaveLength(1);
    const adminSources2 = await second.app.inject({ method: 'GET', url: '/api/v1/admin/sources', headers: auth });
    expect(adminSources2.statusCode).toBe(200);
    expect(adminSources2.json().sources).toHaveLength(1);
    // La source conservée est bien la même, pas une nouvelle ligne.
    expect(adminSources2.json().sources[0].id).toBe(sourceId);
    await second.close();

    // Troisième démarrage (seed seul) : toujours une seule source, et les autres données de référence sont stables.
    await seedDatabase(handle.db);
    const rows = await handle.db.select().from(shoppingSources);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(sourceId);
    expect(await countRows(handle, plans)).toBe(5);
    expect(await countRows(handle, featureFlags)).toBe(8);
    expect(await countRows(handle, appSettings)).toBe(7);
    expect(await countRows(handle, providerConfigs)).toBe(9);
  });

  it('applique la contrainte d’unicité sur (kind, name) sans bloquer les autres sources', async () => {
    const fresh = await createDatabase({ pgliteDataDir: 'memory://', inMemory: true });
    try {
      await runMigrations(fresh);
      await seedDatabase(fresh.db);

      const constraints = (
        await fresh.db.execute(
          sql`select constraint_name from information_schema.table_constraints where table_name = 'shopping_sources' and constraint_type = 'UNIQUE'`
        )
      ).rows as Array<{ constraint_name: string }>;
      expect(constraints.map((c) => c.constraint_name)).toContain('shopping_sources_kind_name_unique');

      // Même couple (kind, name) que la source du seed : refusé par la base.
      let error: unknown = null;
      try {
        await fresh.db.insert(shoppingSources).values({ name: 'eBay Browse API', kind: 'ebay', config: { marketplace: 'EBAY_FR' } });
      } catch (err) {
        error = err;
      }
      expect(error).not.toBeNull();
      expect(messageOf(error)).toContain('shopping_sources_kind_name_unique');
      expect(await countRows(fresh, shoppingSources)).toBe(1);

      // Un autre couple reste accepté : la contrainte ne vise que les doublons.
      await fresh.db.insert(shoppingSources).values({ name: 'Catalogue partenaire', kind: 'feed' });
      await fresh.db.insert(shoppingSources).values({ name: 'eBay Browse API', kind: 'feed' });
      expect(await countRows(fresh, shoppingSources)).toBe(3);
    } finally {
      await fresh.close();
    }
  });
});
