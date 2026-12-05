import 'dotenv/config';
import { ne } from 'drizzle-orm';
import { loadConfig } from '../config';
import { createDatabase } from '../db/client';
import { plans } from '../db/schema';

/**
 * Outil ponctuel : désactive les offres payantes (hypothèses de tarifs) dans une base déjà initialisée.
 * Usage : npx tsx src/scripts/deactivate-paid-plans.ts
 */
async function main(): Promise<void> {
  const config = loadConfig();
  let handle: Awaited<ReturnType<typeof createDatabase>>;
  try {
    handle = await createDatabase({ databaseUrl: config.databaseUrl, pgliteDataDir: config.pgliteDataDir });
  } catch (err) {
    console.error(
      "Impossible d'ouvrir la base de données. Si vous utilisez PGlite, le serveur est probablement en cours d'exécution : " +
        "PGlite n'accepte qu'un seul processus à la fois. Arrêtez le serveur, puis relancez cette commande."
    );
    throw err;
  }
  const rows = await handle.db.update(plans).set({ isActive: false }).where(ne(plans.kind, 'free')).returning();
  console.info(`Offres payantes désactivées : ${rows.map((r) => r.id).join(', ') || 'aucune'}`);
  await handle.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
