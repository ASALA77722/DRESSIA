import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { providerConfigs, users } from '../src/db/schema';
import { ProviderError } from '../src/lib/errors';
import { LocalFakeProvider } from '../src/modules/tryon/providers/fake';
import { TryOnService } from '../src/modules/tryon/service';
import { createTestServer, registerUser, solidImage, uploadFile, type TestServer } from './helpers';

/**
 * Configuration de production : `NODE_ENV=production` et, malgré tout, `TRYON_FAKE_PROVIDER=1`.
 * Le faux fournisseur local doit rester impossible à activer, à sélectionner et à exécuter.
 */
describe('production : le faux fournisseur local est impossible à activer', () => {
  let server: TestServer;
  let token: string;
  let personFileId: string;
  let topId: string;
  const auth = () => ({ authorization: `Bearer ${token}` });

  beforeAll(async () => {
    server = await createTestServer(
      {},
      {
        NODE_ENV: 'production',
        TRYON_FAKE_PROVIDER: '1',
        JWT_SECRET: 'secret-de-test-production-0123456789abcdefghij',
        APP_ENCRYPTION_KEY: 'ab'.repeat(32),
        ADMIN_EMAILS: '',
      }
    );
    const registered = await registerUser(server, 'production@exemple.fr');
    token = registered.token;
    await server.handle.db.update(users).set({ role: 'admin' }).where(eq(users.id, registered.userId));
    personFileId = (await uploadFile(server, token, 'person', await solidImage('#D9B99B', 300, 600))).id;
    const file = await uploadFile(server, token, 'garment', await solidImage('#2F6FB5'));
    const garment = await server.app.inject({
      method: 'POST',
      url: '/api/v1/wardrobe/garments',
      headers: auth(),
      payload: { fileId: file.id, category: 't-shirts', color: 'bleu', name: 'T-shirt bleu' },
    });
    topId = garment.json().garment.id as string;
  });
  afterAll(async () => server.close());

  it('la variable TRYON_FAKE_PROVIDER est sans effet en production', () => {
    expect(server.config.isProduction).toBe(true);
    expect(server.config.allowFakeTryOn).toBe(false);
  });

  it('l’activation par l’administration est refusée', async () => {
    await expect(server.ctx.providers.save('tryon', 'fake', { isEnabled: true }, null)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    const res = await server.app.inject({ method: 'PUT', url: '/api/v1/admin/providers/tryon/fake', headers: auth(), payload: { isEnabled: true } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('PROVIDER_UNAVAILABLE');
  });

  it('activé directement en base (base de développement promue), il n’est jamais opérationnel', async () => {
    await server.handle.db.update(providerConfigs).set({ isEnabled: true }).where(eq(providerConfigs.provider, 'fake'));

    const providers = await server.app.inject({ method: 'GET', url: '/api/v1/admin/providers', headers: auth() });
    const fake = (providers.json().providers as Array<{ provider: string; isEnabled: boolean; ready: boolean; localOnly: boolean }>).find((p) => p.provider === 'fake');
    expect(fake).toMatchObject({ isEnabled: true, ready: false, localOnly: true });
    expect((await server.ctx.providers.ready('tryon')).map((p) => p.provider)).not.toContain('fake');

    const health = await server.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.json()).toMatchObject({ tryonReady: false, tryonSimulated: false });

    const status = await server.app.inject({ method: 'GET', url: '/api/v1/tryon/status', headers: auth() });
    expect(status.json()).toMatchObject({ available: false, simulated: false });

    // Même imposé par un administrateur, il n'est pas selectable : aucun travail n'est créé.
    const forced = await server.app.inject({
      method: 'POST',
      url: '/api/v1/tryon',
      headers: auth(),
      payload: { personFileId, garmentIds: [topId], provider: 'fake', confirm: true },
    });
    expect(forced.statusCode).toBe(503);
    expect(forced.json().error.code).toBe('TRYON_UNAVAILABLE');
    expect(await server.handle.db.select().from((await import('../src/db/schema')).tryonJobs)).toHaveLength(0);
  });

  it('appelé directement, il refuse de tourner', async () => {
    const image = await solidImage('#7A4B2A');
    const req = { personImage: image, personMimeType: 'image/jpeg', garments: [{ image, mimeType: 'image/jpeg', slot: 'top' as const, name: 'T-shirt' }] };
    await expect(new LocalFakeProvider().generate(req, { secret: '', config: {}, allowLocal: server.config.allowFakeTryOn })).rejects.toBeInstanceOf(ProviderError);
    await expect(new LocalFakeProvider().generate(req, { secret: '', config: {} })).rejects.toMatchObject({ code: 'PROVIDER_CONFIG' });
  });

  it('le verrou de dépense est actif par défaut et le plafond vaut 50 USD', async () => {
    const service = new TryOnService(server.ctx);
    expect(await service.spendLocked()).toBe(true);
    expect(await service.spendCapCents()).toBe(5000);
    const cap = await server.app.inject({ method: 'GET', url: '/api/v1/admin/tryon/spend-cap', headers: auth() });
    expect(cap.json()).toMatchObject({ capCents: 5000, totalCents: 0, remainingCents: 5000, currency: 'USD' });
  });
});
