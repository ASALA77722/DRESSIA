import { createDatabase, runMigrations } from '../db/client';
import { seedDatabase } from '../db/seed';
import { loadConfig } from '../config';

/**
 * Script de migration contrôlé, lancé une fois avant l'ouverture du lien public.
 * - Applique les migrations (transactionnelles, idempotentes)
 * - Insère les données de référence (plans, fournisseurs désactivés, verrou de dépense)
 * - Ne crée aucun compte, ne transfert aucune donnée locale
 *
 * Usage : DATABASE_URL=... npm run db:migrate
 */
async function main(): Promise<void> {
  const config = loadConfig();
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL requise (PostgreSQL). Utilisez PGlite en développement.');
  }

  const handle = await createDatabase({ databaseUrl: config.databaseUrl, pgliteDataDir: config.pgliteDataDir });

  console.info('[migrate] Application des migrations…');
  await runMigrations(handle);
  console.info('[migrate] Migrations appliquées.');

  console.info('[migrate] Insertion des données de référence…');
  await seedDatabase(handle.db);
  console.info('[migrate] Données de référence insérées.');

  await handle.close();
  console.info('[migrate] Terminé.');
}

main().catch((err) => {
  console.error('[migrate] Échec :', err);
  process.exit(1);
});
