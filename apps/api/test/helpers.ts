import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app';
import { loadConfig, type AppConfig } from '../src/config';
import { createContext, type AppContext } from '../src/context';
import { createDatabase, runMigrations, type DatabaseHandle } from '../src/db/client';
import { seedDatabase } from '../src/db/seed';
import { ConsoleMailer } from '../src/lib/mailer';
import { LocalStorage } from '../src/modules/files/storage';
import { eq } from 'drizzle-orm';
import { invitationCodes } from '../src/db/schema';

export interface TestServer {
  app: FastifyInstance;
  ctx: AppContext;
  handle: DatabaseHandle;
  mailer: ConsoleMailer;
  config: AppConfig;
  close: () => Promise<void>;
}

export async function createTestServer(
  overrides: Partial<AppConfig> = {},
  rawEnv: NodeJS.ProcessEnv = { NODE_ENV: 'test', ADMIN_EMAILS: '' }
): Promise<TestServer> {
  const storageDir = mkdtempSync(join(tmpdir(), 'ourlet-test-'));
  const config = loadConfig({ storageDir, publicBaseUrl: 'http://localhost:4000', ...overrides }, rawEnv);
  const handle = await createDatabase({ pgliteDataDir: 'memory://', inMemory: true });
  await runMigrations(handle);
  await seedDatabase(handle.db);
  const storage = new LocalStorage(storageDir);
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
    close: async () => {
      await app.close();
      await handle.close();
    },
  };
}

export async function solidImage(hex: string, width = 240, height = 320): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: hex } }).jpeg({ quality: 90 }).toBuffer();
}

export function multipart(fields: Record<string, string>, file: { fieldname: string; filename: string; contentType: string; content: Buffer }): {
  body: Buffer;
  contentType: string;
} {
  const boundary = `----ourlet${Math.random().toString(36).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  chunks.push(
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`
    ),
    file.content,
    Buffer.from(`\r\n--${boundary}--\r\n`)
  );
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
}

export async function registerUser(server: TestServer, email: string, password = 'MotDePasse!Solide1'): Promise<{ token: string; userId: string }> {
  // Créer un code d'invitation à usage unique pour ce test.
  const code = `TEST-${randomUUID().slice(0, 8)}`;
  await server.ctx.db.insert(invitationCodes).values({ code });
  const res = await server.app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password, displayName: 'Test', acceptTerms: true, invitationCode: code },
  });
  if (res.statusCode !== 201) throw new Error(`Inscription impossible : ${res.statusCode} ${res.body}`);
  const body = res.json() as { token: string; user: { id: string } };
  return { token: body.token, userId: body.user.id };
}

export async function uploadFile(
  server: TestServer,
  token: string,
  kind: 'garment' | 'person',
  image: Buffer
): Promise<{ id: string; signedUrl: string }> {
  const { body, contentType } = multipart({ kind }, { fieldname: 'file', filename: 'photo.jpg', contentType: 'image/jpeg', content: image });
  const res = await server.app.inject({
    method: 'POST',
    url: '/api/v1/files',
    headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
    payload: body,
  });
  if (res.statusCode !== 201) throw new Error(`Envoi impossible : ${res.statusCode} ${res.body}`);
  return (res.json() as { file: { id: string; signedUrl: string } }).file;
}
