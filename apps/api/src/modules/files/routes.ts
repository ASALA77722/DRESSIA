import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { signedFileUrl, verifyFileSignature, type AppContext } from '../../context';
import { files, type FileKind } from '../../db/schema';
import { badRequest, forbidden, notFound, payloadTooLarge } from '../../lib/errors';
import { parse } from '../../lib/validation';
import { authOf, type createAuthGuards } from '../../plugins/auth';
import { processUpload } from './image';

const MAX_DIMENSION: Record<string, number> = { garment: 1600, person: 2048 };
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

export function fileDto(ctx: AppContext, file: typeof files.$inferSelect, userId: string) {
  return {
    id: file.id,
    kind: file.kind,
    mimeType: file.mimeType,
    width: file.width,
    height: file.height,
    sizeBytes: file.sizeBytes,
    createdAt: file.createdAt,
    url: `/api/v1/files/${file.id}`,
    signedUrl: signedFileUrl(ctx.config.jwtSecret, file.id, userId),
  };
}

export function registerFileRoutes(app: FastifyInstance, ctx: AppContext, guards: ReturnType<typeof createAuthGuards>): void {
  app.post('/files', { preHandler: guards.requireAuth }, async (req, reply) => {
    const { userId } = authOf(req);
    if (!req.isMultipart()) throw badRequest('MULTIPART_REQUIRED', 'Envoyez la photo en multipart/form-data.');

    let kind: FileKind = 'garment';
    let upload: Buffer | null = null;
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        upload = await part.toBuffer();
      } else if (part.fieldname === 'kind' && typeof part.value === 'string') {
        if (part.value !== 'garment' && part.value !== 'person') {
          throw badRequest('INVALID_KIND', 'Type de photo invalide (garment ou person).');
        }
        kind = part.value;
      }
    }
    if (!upload) throw badRequest('FILE_REQUIRED', 'Aucune photo reçue.');
    if (upload.length > MAX_UPLOAD_BYTES) {
      throw payloadTooLarge('FILE_TOO_LARGE', 'La photo dépasse la taille maximale autorisée (15 Mo).');
    }

    const processed = await processUpload(upload, { maxDimension: MAX_DIMENSION[kind] ?? 1600 });
    const storageKey = `users/${userId}/${kind}/${randomUUID()}.jpg`;
    await ctx.storage.put(storageKey, processed.buffer, processed.mimeType);
    const [file] = await ctx.db
      .insert(files)
      .values({
        ownerId: userId,
        kind,
        storageKey,
        mimeType: processed.mimeType,
        width: processed.width,
        height: processed.height,
        sizeBytes: processed.buffer.length,
        sha256: (await import('../../lib/crypto')).sha256Hex(processed.buffer),
      })
      .returning();
    return reply.code(201).send({ file: fileDto(ctx, file!, userId) });
  });

  app.get('/files/:id', async (req, reply) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const [file] = await ctx.db.select().from(files).where(eq(files.id, id));
    if (!file) throw notFound('FILE_NOT_FOUND', 'Fichier introuvable.');

    let allowed = false;
    const query = (req.query ?? {}) as { exp?: string; sig?: string };
    if (query.exp && query.sig) {
      allowed = verifyFileSignature(ctx.config.jwtSecret, file.id, file.ownerId, Number(query.exp), query.sig);
    } else if (req.headers.authorization?.startsWith('Bearer ')) {
      const { verifyAccessToken } = await import('../../lib/jwt');
      try {
        const payload = await verifyAccessToken(req.headers.authorization.slice(7).trim(), ctx.config.jwtSecret);
        allowed = payload.sub === file.ownerId;
      } catch {
        allowed = false;
      }
    }
    if (!allowed) throw forbidden('FORBIDDEN', 'Vous n’avez pas accès à ce fichier.');

    const etag = `"${file.sha256}"`;
    reply.header('ETag', etag);
    // La mise en cache ne doit pas survivre à la validité de l'URL signée (une heure) : au-delà, une image
    // privée ne doit plus pouvoir être relue depuis le cache d'un navigateur partagé.
    reply.header('Cache-Control', 'private, max-age=3600');
    reply.header('X-Content-Type-Options', 'nosniff');
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();
    const data = await ctx.storage.get(file.storageKey);
    return reply.type(file.mimeType).send(data);
  });
}
