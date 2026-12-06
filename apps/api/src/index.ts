import 'dotenv/config';
import { existsSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from './config';
import { loadConfig } from './config';
import { createContext } from './context';
import { createDatabase } from './db/client';
import { ConsoleMailer, SmtpMailer } from './lib/mailer';
import { LocalStorage, SupabaseStorage } from './modules/files/storage';
import { GarmentClassifier } from './modules/wardrobe/classifier';
import { buildApp } from './app';

function getHereDir(): string {
  if (typeof __dirname === 'string') return __dirname;
  try {
    if (import.meta.url) return dirname(fileURLToPath(import.meta.url));
  } catch {
    // Repli vers process.cwd() si import.meta.url est indisponible (ex: compilation CJS).
  }
  return process.cwd();
}

function resolveModelsDir(): string {
  const here = getHereDir();
  const candidates = [
    ...(process.env.MODELS_DIR ? [resolve(process.env.MODELS_DIR)] : []),
    resolve(here, '../models'),
    resolve(here, '../../models'),
    resolve(process.cwd(), 'models'),
    resolve(process.cwd(), 'apps/api/models'),
  ];
  return candidates.find((c) => existsSync(join(c, 'garment_classifier.onnx'))) ?? candidates[0]!;
}

/**
 * Crée le contexte d'exécution (sans migrations ni seed : ces opérations appartiennent au script
 * `db:migrate`, lancé avant le déploiement, et non au démarrage de chaque instance serverless).
 */
async function createRuntime(): Promise<{ config: AppConfig; ctx: Awaited<ReturnType<typeof createContext>>; close: () => Promise<void> }> {
  const config = loadConfig();
  const handle = await createDatabase({ databaseUrl: config.databaseUrl, pgliteDataDir: config.pgliteDataDir });

  const storage =
    config.storageDriver === 'supabase' ? new SupabaseStorage(config.supabaseBucket) : new LocalStorage(config.storageDir);
  const mailer = config.secrets.smtpUrl
    ? new SmtpMailer(config.secrets.smtpUrl, `${config.brandName} <no-reply@${new URL(config.publicBaseUrl).hostname}>`)
    : new ConsoleMailer();
  const classifier = await GarmentClassifier.tryLoad(resolveModelsDir());

  const ctx = createContext({ config, db: handle.db, storage, mailer, classifier });
  await ctx.settings.load();
  await ctx.providers.applyEnvironmentSecrets();

  const close = async () => {
    await handle.close();
  };

  return { config, ctx, close };
}

async function main(): Promise<void> {
  const { config, ctx, close } = await createRuntime();

  const app = await buildApp(ctx);
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    { classifier: !!ctx.classifier, mailer: ctx.mailer.delivers ? 'smtp' : 'console', db: config.databaseUrl ? 'postgres' : 'pglite' },
    `${config.brandName} API démarrée sur http://${config.host}:${config.port}${config.env === 'production' ? '' : '/api/v1/health'}`
  );

  const shutdown = async () => {
    await app.close();
    await close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

/** Point d'entrée serverless (Vercel) : aucun démarrage de serveur, le handler relaye la requête HTTP à Fastify. */
let serverlessApp: Awaited<ReturnType<typeof buildApp>> | null = null;
let serverlessReady: Promise<void> | null = null;

async function getServerlessApp(): Promise<Awaited<ReturnType<typeof buildApp>>> {
  if (!serverlessReady) {
    serverlessReady = (async () => {
      const { ctx } = await createRuntime();
      serverlessApp = await buildApp(ctx);
      await serverlessApp.ready();
    })().catch((err) => {
      serverlessReady = null;
      throw err;
    });
  }
  await serverlessReady;
  if (!serverlessApp) throw new Error('Application serverless non initialisée.');
  return serverlessApp;
}

export { redactText } from './lib/redact';

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getServerlessApp();
  app.server.emit('request', req, res);
}

if (process.env.VERCEL !== '1') {
  main().catch((err) => {
    console.error('Démarrage impossible :', err);
    process.exit(1);
  });
}
