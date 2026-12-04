import 'dotenv/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config';
import { createContext } from './context';
import { createDatabase, runMigrations } from './db/client';
import { seedDatabase } from './db/seed';
import { users } from './db/schema';
import { ConsoleMailer, SmtpMailer } from './lib/mailer';
import { LocalStorage } from './modules/files/storage';
import { TryOnService } from './modules/tryon/service';
import { GarmentClassifier } from './modules/wardrobe/classifier';
import { buildApp } from './app';
import { eq } from 'drizzle-orm';

function resolveModelsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [resolve(here, '../models'), resolve(here, '../../models'), resolve(process.cwd(), 'models')];
  return candidates.find((c) => process.env.MODELS_DIR === c) ?? candidates[0]!;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const handle = await createDatabase({ databaseUrl: config.databaseUrl, pgliteDataDir: config.pgliteDataDir });
  await runMigrations(handle);
  await seedDatabase(handle.db);

  const storage = new LocalStorage(config.storageDir);
  const mailer = config.secrets.smtpUrl
    ? new SmtpMailer(config.secrets.smtpUrl, `${config.brandName} <no-reply@${new URL(config.publicBaseUrl).hostname}>`)
    : new ConsoleMailer();
  const classifier = await GarmentClassifier.tryLoad(process.env.MODELS_DIR ? resolve(process.env.MODELS_DIR) : resolveModelsDir());

  const ctx = createContext({ config, db: handle.db, storage, mailer, classifier });
  await ctx.settings.load();
  await ctx.providers.applyEnvironmentSecrets();

  for (const email of config.adminEmails) {
    await ctx.db.update(users).set({ role: 'admin' }).where(eq(users.email, email));
  }

  const stale = await new TryOnService(ctx).recoverStaleJobs();
  if (stale) console.info(`[startup] ${stale} génération(s) interrompue(s) marquée(s) en échec.`);

  const app = await buildApp(ctx);
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    { classifier: !!classifier, mailer: mailer.delivers ? 'smtp' : 'console', db: handle.driver },
    `${config.brandName} API démarrée sur http://${config.host}:${config.port}${config.env === 'production' ? '' : '/api/v1/health'}`
  );

  const shutdown = async () => {
    await app.close();
    await handle.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Démarrage impossible :', err);
  process.exit(1);
});
