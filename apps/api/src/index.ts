import 'dotenv/config';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from './config';
import { loadConfig } from './config';
import { createContext } from './context';
import { createDatabase } from './db/client';
import { ConsoleMailer, SmtpMailer } from './lib/mailer';
import { LocalStorage } from './modules/files/storage';
import { GarmentClassifier } from './modules/wardrobe/classifier';
import { buildApp } from './app';

function resolveModelsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [resolve(here, '../models'), resolve(here, '../../models'), resolve(process.cwd(), 'models')];
  return candidates.find((c) => process.env.MODELS_DIR === c) ?? candidates[0]!;
}

/**
 * Crée le contexte d'exécution (sans migrations ni seed : ces opérations appartiennent au script
 * `db:migrate`, lancé avant le déploiement, et non au démarrage de chaque instance serverless).
 */
async function createRuntime(): Promise<{ config: AppConfig; ctx: Awaited<ReturnType<typeof createContext>>; close: () => Promise<void> }> {
  const config = loadConfig();
  const handle = await createDatabase({ databaseUrl: config.databaseUrl, pgliteDataDir: config.pgliteDataDir });

  const storage = new LocalStorage(config.storageDir);
  const mailer = config.secrets.smtpUrl
    ? new SmtpMailer(config.secrets.smtpUrl, `${config.brandName} <no-reply@${new URL(config.publicBaseUrl).hostname}>`)
    : new ConsoleMailer();
  const classifier = await GarmentClassifier.tryLoad(process.env.MODELS_DIR ? resolve(process.env.MODELS_DIR) : resolveModelsDir());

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

/** Point d'entrée serverless (Vercel) : aucun démarrage de serveur, le handler est appelé par la plateforme. */
let serverlessApp: Awaited<ReturnType<typeof buildApp>> | null = null;
let serverlessReady: Promise<void> | null = null;

export default async (req: Request): Promise<Response> => {
  if (!serverlessReady) {
    serverlessReady = (async () => {
      const { ctx } = await createRuntime();
      serverlessApp = await buildApp(ctx);
    })();
  }
  await serverlessReady;
  if (!serverlessApp) throw new Error('Application serverless non initialisée.');

  // Fastify ne gère pas nativement Request/Response : on adapte vers son inject interface.
  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headers[key] = value;
  });
  const body = req.body ? await req.arrayBuffer() : undefined;

  const resp = await serverlessApp.inject({
    method: req.method as any,
    url: url.pathname + url.search,
    headers,
    payload: body ? Buffer.from(body) : undefined,
  });

  const responseHeaders: Record<string, string> = {};
  const rawHeaders = resp.headers as Record<string, string | string[] | undefined>;
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value !== undefined) responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
  }
  return new Response(resp.body, { status: resp.statusCode, headers: responseHeaders });
};

if (process.env.VERCEL !== '1') {
  main().catch((err) => {
    console.error('Démarrage impossible :', err);
    process.exit(1);
  });
}
