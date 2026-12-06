import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { loadConfig } from '../config';
import { createDatabase, runMigrations } from '../db/client';
import { users } from '../db/schema';

/**
 * Donne le rôle administrateur à un compte existant.
 * Usage : npm run admin:grant -- email@exemple.fr
 */
async function main(): Promise<void> {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error('Usage : npm run admin:grant -- email@exemple.fr');
    process.exit(1);
  }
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
  await runMigrations(handle);
  const [user] = await handle.db.update(users).set({ role: 'admin' }).where(eq(users.email, email)).returning();
  await handle.close();
  if (!user) {
    console.error(`Aucun compte trouvé pour ${email}. Créez d'abord le compte dans l'application.`);
    process.exit(1);
  }
  console.info(`${email} est désormais administrateur.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
