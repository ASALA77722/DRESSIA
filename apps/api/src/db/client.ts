import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PgliteDatabase } from 'drizzle-orm/pglite';
import { drizzle as drizzlePg } from 'drizzle-orm/node-postgres';
import { migrate as migratePg } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';
import * as schema from './schema';

/**
 * Type unique exposé aux modules. En production, l'instance PostgreSQL (node-postgres)
 * est castée vers ce type : les API utilisées (select/insert/update/transaction) sont identiques.
 */
export type Db = PgliteDatabase<typeof schema>;

export interface DatabaseHandle {
  db: Db;
  driver: 'pglite' | 'postgres';
  close: () => Promise<void>;
}

export async function createDatabase(opts: {
  databaseUrl?: string;
  pgliteDataDir: string;
  inMemory?: boolean;
}): Promise<DatabaseHandle> {
  if (opts.databaseUrl) {
    const isSupabaseOrSsl =
      /supabase\.(co|com)/i.test(opts.databaseUrl) || /[?&]sslmode=(require|verify-ca|verify-full)/i.test(opts.databaseUrl);
    let connectionString = opts.databaseUrl;
    if (isSupabaseOrSsl) {
      try {
        const parsed = new URL(opts.databaseUrl);
        parsed.searchParams.delete('sslmode');
        connectionString = parsed.toString();
      } catch {
        // conserver la chaîne brute si l'URL n'est pas analysable par URL()
      }
    }
    const pool = new pg.Pool({
      connectionString,
      max: process.env.VERCEL === '1' ? 3 : 10,
      ...(isSupabaseOrSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });
    const db = drizzlePg(pool, { schema }) as unknown as Db;
    return { db, driver: 'postgres', close: () => pool.end() };
  }
  // Prototype : PostgreSQL embarqué (PGlite), chargé dynamiquement pour ne pas alourdir le bundle serverless.
  const [{ PGlite }, { drizzle: drizzlePglite }] = await Promise.all([
    import('@electric-sql/pglite'),
    import('drizzle-orm/pglite'),
  ]);
  const client = opts.inMemory ? new PGlite() : new PGlite(opts.pgliteDataDir);
  const db = drizzlePglite(client, { schema });
  return { db, driver: 'pglite', close: () => client.close() };
}

function getHereDir(): string {
  if (typeof __dirname === 'string') return __dirname;
  try {
    if (import.meta.url) return dirname(fileURLToPath(import.meta.url));
  } catch {
    // Repli vers process.cwd() en compilation CJS.
  }
  return process.cwd();
}

export function resolveMigrationsFolder(): string {
  const here = getHereDir();
  const candidates = [
    resolve(here, 'migrations'),
    resolve(here, '../src/db/migrations'),
    resolve(process.cwd(), 'src/db/migrations'),
    resolve(process.cwd(), 'apps/api/src/db/migrations'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  throw new Error('Dossier de migrations introuvable.');
}

export async function runMigrations(handle: DatabaseHandle): Promise<void> {
  const migrationsFolder = resolveMigrationsFolder();
  if (handle.driver === 'pglite') {
    const { migrate: migratePglite } = await import('drizzle-orm/pglite/migrator');
    await migratePglite(handle.db, { migrationsFolder });
  } else {
    await migratePg(handle.db as never, { migrationsFolder });
  }
}
