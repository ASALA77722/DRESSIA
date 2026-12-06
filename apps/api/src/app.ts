import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import type { AppContext } from './context';
import { AppError, badRequest, ProviderError } from './lib/errors';
import { redactText, redactUrl } from './lib/redact';
import { registerAdminRoutes } from './modules/admin/routes';
import { registerAuthRoutes } from './modules/auth/routes';
import { registerBillingRoutes } from './modules/billing/routes';
import { MAX_UPLOAD_BYTES, registerFileRoutes } from './modules/files/routes';
import { registerHomeRoutes } from './modules/home/routes';
import { registerProfileRoutes } from './modules/profile/routes';
import { registerShoppingRoutes } from './modules/shopping/routes';
import { registerStylistRoutes } from './modules/stylist/routes';
import { registerTryOnRoutes } from './modules/tryon/routes';
import { ACCENTS, COLORS, OCCASIONS, SEASONS, SLOTS, SPECIAL_COLORS, SYSTEM_CATEGORIES } from './modules/wardrobe/catalog';
import { registerWardrobeRoutes } from './modules/wardrobe/routes';
import { createAuthGuards } from './plugins/auth';

const API_PREFIX = '/api/v1';

function isDevOrigin(origin: string): boolean {
  return (
    /^https:\/\/[a-z0-9-]+-[a-z0-9-]+\.e2b\.app$/i.test(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin) ||
    /^https?:\/\/(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(origin)
  );
}

export async function buildApp(ctx: AppContext): Promise<FastifyInstance> {
  const { config } = ctx;
  const app = Fastify({
    logger:
      config.env === 'test'
        ? false
        : {
            level: config.isProduction ? 'info' : 'debug',
            // Journalisation des requêtes : la signature d'une URL de photo privée n'est jamais consignée.
            serializers: {
              req: (req: FastifyRequest) => ({
                method: req.method,
                url: redactUrl(req.url),
                version: typeof req.headers?.['accept-version'] === 'string' ? req.headers['accept-version'] : undefined,
                host: req.host,
                remoteAddress: req.ip,
                remotePort: req.socket ? req.socket.remotePort : undefined,
              }),
            },
          },
    trustProxy: true,
    bodyLimit: 1_048_576,
    disableRequestLogging: config.env === 'test',
  });

  app.decorateRequest('auth', null);
  app.decorateRequest('rawBody', undefined);

  // Corps JSON conservé en mémoire : indispensable pour vérifier la signature des webhooks de paiement.
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'buffer' }, (req, body, done) => {
    const buffer = body as Buffer;
    req.rawBody = buffer;
    if (buffer.length === 0) return done(null, undefined);
    try {
      done(null, JSON.parse(buffer.toString('utf8')));
    } catch {
      done(badRequest('INVALID_JSON', 'Le corps de la requête n’est pas un JSON valide.'));
    }
  });

  await app.register(helmet, {
    contentSecurityPolicy: config.webDist
      ? {
          directives: {
            defaultSrc: ["'self'"],
            imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
            styleSrc: ["'self'", "'unsafe-inline'"],
            scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
            connectSrc: ["'self'", 'https:'],
            fontSrc: ["'self'", 'data:'],
            objectSrc: ["'none'"],
            frameAncestors: ["'self'"],
          },
        }
      : undefined,
    crossOriginResourcePolicy: { policy: 'same-site' },
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || config.corsOrigins.includes(origin)) return cb(null, true);
      if (!config.isProduction && isDevOrigin(origin)) return cb(null, true);
      cb(null, false);
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    maxAge: 86_400,
  });

  await app.register(rateLimit, {
    max: config.env === 'test' ? 1_000_000 : 300,
    timeWindow: '1 minute',
    errorResponseBuilder: (_req, context) => {
      // Le plugin lève la valeur renvoyée : ce doit être une Error, sinon Fastify la traite comme
      // une panne interne (500 « [object Object] ») au lieu d'un 429.
      const err = new Error(`Trop de requêtes. Réessayez dans ${Math.ceil(context.ttl / 1000)} s.`) as Error & {
        statusCode: number;
        code: string;
      };
      err.statusCode = context.statusCode;
      err.code = 'RATE_LIMIT';
      return err;
    },
  });

  await app.register(multipart, {
    limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 10, fieldSize: 100_000 },
  });

  app.setErrorHandler(async (err, req, reply) => {
    const requestId = req.id;
    const known = err as { statusCode?: number; code?: string; validation?: unknown; message?: string };
    let status = 500;
    let code = 'INTERNAL_ERROR';
    let message = 'Une erreur interne est survenue.';
    let details: unknown;

    if (err instanceof AppError) {
      status = err.statusCode;
      code = err.code;
      message = err.message;
      details = err.details;
    } else if (err instanceof ProviderError) {
      status = err.retryable ? 503 : 502;
      code = err.code;
      // Un message de fournisseur peut citer une clé, un jeton ou une image : ils sont retirés.
      message = redactText(err.message);
    } else if (err instanceof ZodError) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Certaines informations sont invalides.';
      details = err.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
    } else if (known.code === 'FST_REQ_FILE_TOO_LARGE') {
      status = 413;
      code = 'FILE_TOO_LARGE';
      message = 'La photo dépasse la taille maximale autorisée (15 Mo).';
    } else if (known.statusCode === 429) {
      status = 429;
      code = 'RATE_LIMIT';
      message = known.message ?? 'Trop de requêtes.';
    } else if (known.validation) {
      status = 400;
      code = 'VALIDATION_ERROR';
      message = 'Requête invalide.';
      details = known.validation;
    } else if (known.statusCode && known.statusCode >= 400 && known.statusCode < 500) {
      status = known.statusCode;
      code = known.code ?? 'BAD_REQUEST';
      message = known.message ?? 'Requête invalide.';
    }

    if (status >= 500) {
      // Seuls le nom, le message expurgé et la pile sont journalisés : jamais l'objet d'erreur complet.
      const error = err instanceof Error ? err : new Error(String(err));
      req.log.error(
        { err: { name: error.name, message: redactText(error.message), stack: error.stack }, requestId },
        'erreur serveur'
      );
      await ctx.logError({
        level: 'error',
        code,
        message: err instanceof Error ? err.message : String(err),
        route: `${req.method} ${redactUrl(req.url)}`,
        userId: req.auth?.userId ?? null,
      });
    }
    return reply.code(status).send({ error: { code, message, ...(details !== undefined ? { details } : {}), requestId } });
  });

  const guards = createAuthGuards(ctx);

  await app.register(
    async (api) => {
      api.get('/health', async () => {
        const [tryon, llm, sources] = await Promise.all([ctx.providers.list('tryon'), ctx.providers.list('llm'), ctx.db.select().from((await import('./db/schema')).shoppingSources)]);
        const tryonReady = tryon.filter((p) => p.ready);
        return {
          status: 'ok',
          service: `${config.brandName} API`,
          time: new Date().toISOString(),
          classifier: ctx.classifier ? `${ctx.classifier.meta.name}@${ctx.classifier.meta.version}` : null,
          tryonReady: tryonReady.length > 0,
          /** Vrai si tous les fournisseurs d'essayage opérationnels sont des outils de test locaux (jamais en production). */
          tryonSimulated: tryonReady.length > 0 && tryonReady.every((p) => p.localOnly),
          stylistLlmReady: llm.some((p) => p.ready),
          shoppingReady: sources.some((s) => s.isEnabled),
          mailDelivered: ctx.mailer.delivers,
          billingReady: !!config.secrets.stripeSecretKey || !!config.secrets.revenueCatWebhookSecret,
        };
      });

      api.get('/catalog', async () => ({
        categories: SYSTEM_CATEGORIES,
        slots: SLOTS,
        colors: [...COLORS, ...SPECIAL_COLORS],
        seasons: SEASONS,
        occasions: OCCASIONS,
        accents: ACCENTS,
      }));

      registerAuthRoutes(api, ctx, guards);
      registerProfileRoutes(api, ctx, guards);
      registerFileRoutes(api, ctx, guards);
      registerWardrobeRoutes(api, ctx, guards);
      registerTryOnRoutes(api, ctx, guards);
      registerStylistRoutes(api, ctx, guards);
      registerShoppingRoutes(api, ctx, guards);
      registerBillingRoutes(api, ctx, guards);
      registerHomeRoutes(api, ctx, guards);
      registerAdminRoutes(api, ctx, guards);
    },
    { prefix: API_PREFIX }
  );

  const serveWeb = config.webDist && existsSync(join(config.webDist, 'index.html'));
  if (serveWeb && config.webDist) {
    const { default: fastifyStatic } = await import('@fastify/static');
    await app.register(fastifyStatic, { root: config.webDist, prefix: '/', wildcard: false, index: ['index.html'] });
  }

  app.setNotFoundHandler((req, reply) => {
    if (serveWeb && !req.url.startsWith('/api/')) {
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route introuvable.', requestId: req.id } });
  });

  return app;
}
