import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { files, invitationCodes, users } from '../src/db/schema';
import { createTestServer, registerUser, uploadFile, solidImage, type TestServer } from './helpers';

describe('comptes, sessions et RGPD', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer();
  });
  afterAll(async () => server.close());

  it('expose la santé et le catalogue public', async () => {
    const health = await server.app.inject({ method: 'GET', url: '/api/v1/health' });
    expect(health.statusCode).toBe(200);
    const body = health.json();
    expect(body.status).toBe('ok');
    expect(body.tryonReady).toBe(false);
    expect(body.classifier).toBeNull();

    const catalog = await server.app.inject({ method: 'GET', url: '/api/v1/catalog' });
    expect(catalog.statusCode).toBe(200);
    expect(catalog.json().categories.length).toBe(12);
    expect(catalog.json().accents.length).toBeGreaterThanOrEqual(5);
  });

  it('inscrit, connecte, renvoie le profil et déconnecte', async () => {
    const { token, userId } = await registerUser(server, 'alice@exemple.fr');
    expect(token.length).toBeGreaterThan(20);

    const me = await server.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${token}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe('alice@exemple.fr');
    expect(me.json().credits.balance).toBe(0);
    expect(me.json().flags.tryon).toBe(true);

    const [stored] = await server.handle.db.select().from(users).where(eq(users.id, userId));
    expect(stored!.passwordHash).not.toContain('MotDePasse');
    expect(stored!.passwordHash.startsWith('scrypt$')).toBe(true);

    const bad = await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'alice@exemple.fr', password: 'mauvais' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.json().error.code).toBe('INVALID_CREDENTIALS');

    const login = await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'Alice@Exemple.fr', password: 'MotDePasse!Solide1' } });
    expect(login.statusCode).toBe(200);

    const logout = await server.app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers: { authorization: `Bearer ${token}` } });
    expect(logout.statusCode).toBe(200);
    const after = await server.app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { authorization: `Bearer ${token}` } });
    expect(after.statusCode).toBe(401);
  });

  it('refuse les mots de passe faibles et les doublons', async () => {
    // Insérer un code d'invitation valide pour ce test.
    const code = `TEST-${randomUUID().slice(0, 8)}`;
    await server.ctx.db.insert(invitationCodes).values({ code });

    const weak = await server.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'faible@exemple.fr', password: '1234', acceptTerms: true, invitationCode: code },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('WEAK_PASSWORD');

    // Réinsérer un code car le précédent a été consommé (même si l'inscription a échoué, le code n'est pas marqué utilisé car la création lève avant).
    const code2 = `TEST-${randomUUID().slice(0, 8)}`;
    await server.ctx.db.insert(invitationCodes).values({ code: code2 });

    const dup = await server.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'alice@exemple.fr', password: 'MotDePasse!Solide1', acceptTerms: true, invitationCode: code2 },
    });
    expect(dup.statusCode).toBe(409);

    const noTerms = await server.app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'sans@exemple.fr', password: 'MotDePasse!Solide1', acceptTerms: false },
    });
    expect(noTerms.statusCode).toBe(400);
  });

  it('réinitialise le mot de passe via un jeton à usage unique', async () => {
    await registerUser(server, 'bob@exemple.fr');
    const before = server.mailer.outbox.length;
    const forgot = await server.app.inject({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email: 'bob@exemple.fr' } });
    expect(forgot.statusCode).toBe(200);
    expect(forgot.json().emailDelivered).toBe(false);
    expect(server.mailer.outbox.length).toBe(before + 1);
    const link = /ourlet:\/\/reset-password\?token=([^\s]+)/.exec(server.mailer.outbox.at(-1)!.text);
    expect(link).not.toBeNull();
    const token = decodeURIComponent(link![1]!);

    const reset = await server.app.inject({ method: 'POST', url: '/api/v1/auth/reset-password', payload: { token, password: 'NouveauMotDePasse!9' } });
    expect(reset.statusCode).toBe(200);
    const again = await server.app.inject({ method: 'POST', url: '/api/v1/auth/reset-password', payload: { token, password: 'EncoreUnAutre!9' } });
    expect(again.statusCode).toBe(400);

    const login = await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: 'bob@exemple.fr', password: 'NouveauMotDePasse!9' } });
    expect(login.statusCode).toBe(200);

    const unknown = await server.app.inject({ method: 'POST', url: '/api/v1/auth/forgot-password', payload: { email: 'inconnu@exemple.fr' } });
    expect(unknown.statusCode).toBe(200);
    expect(unknown.json().message).toBe(forgot.json().message);
  });

  it('enregistre les préférences et les consentements', async () => {
    const { token } = await registerUser(server, 'claire@exemple.fr');
    const prefs = await server.app.inject({
      method: 'PUT',
      url: '/api/v1/profile/preferences',
      headers: { authorization: `Bearer ${token}` },
      payload: { theme: 'dark', accent: 'sauge', personalizationEnabled: false, recommendationPrefs: { unworn: false }, favoriteColors: ['bleu'] },
    });
    expect(prefs.statusCode).toBe(200);
    expect(prefs.json().preferences.theme).toBe('dark');
    expect(prefs.json().preferences.recommendationPrefs.unworn).toBe(false);

    const consent = await server.app.inject({
      method: 'POST',
      url: '/api/v1/profile/consents',
      headers: { authorization: `Bearer ${token}` },
      payload: { type: 'ai_training', granted: true },
    });
    expect(consent.statusCode).toBe(200);
    const list = await server.app.inject({ method: 'GET', url: '/api/v1/profile/consents', headers: { authorization: `Bearer ${token}` } });
    expect(list.json().current.ai_training.granted).toBe(true);
    expect(list.json().current.terms.granted).toBe(true);
  });

  it('exporte puis supprime le compte et ses fichiers', async () => {
    const { token, userId } = await registerUser(server, 'diane@exemple.fr');
    const file = await uploadFile(server, token, 'garment', await solidImage('#336699'));
    const stored = await server.handle.db.select().from(files).where(eq(files.id, file.id));
    expect(await server.ctx.storage.exists(stored[0]!.storageKey)).toBe(true);

    const exported = await server.app.inject({ method: 'GET', url: '/api/v1/profile/export', headers: { authorization: `Bearer ${token}` } });
    expect(exported.statusCode).toBe(200);
    expect(exported.json().account.email).toBe('diane@exemple.fr');
    expect(exported.json().account.passwordHash).toBeUndefined();
    expect(exported.json().files).toHaveLength(1);

    const wrong = await server.app.inject({
      method: 'DELETE',
      url: '/api/v1/profile',
      headers: { authorization: `Bearer ${token}` },
      payload: { password: 'faux', confirm: 'SUPPRIMER' },
    });
    expect(wrong.statusCode).toBe(403);

    const deleted = await server.app.inject({
      method: 'DELETE',
      url: '/api/v1/profile',
      headers: { authorization: `Bearer ${token}` },
      payload: { password: 'MotDePasse!Solide1', confirm: 'SUPPRIMER' },
    });
    expect(deleted.statusCode).toBe(200);
    expect(await server.ctx.storage.exists(stored[0]!.storageKey)).toBe(false);
    const remaining = await server.handle.db.select().from(users).where(eq(users.id, userId));
    expect(remaining).toHaveLength(0);
  });

  it('protège les photos privées', async () => {
    const alice = await registerUser(server, 'eve@exemple.fr');
    const mallory = await registerUser(server, 'mallory@exemple.fr');
    const file = await uploadFile(server, alice.token, 'person', await solidImage('#aa5533'));

    const anonymous = await server.app.inject({ method: 'GET', url: `/api/v1/files/${file.id}` });
    expect(anonymous.statusCode).toBe(403);

    const other = await server.app.inject({ method: 'GET', url: `/api/v1/files/${file.id}`, headers: { authorization: `Bearer ${mallory.token}` } });
    expect(other.statusCode).toBe(403);

    const owner = await server.app.inject({ method: 'GET', url: `/api/v1/files/${file.id}`, headers: { authorization: `Bearer ${alice.token}` } });
    expect(owner.statusCode).toBe(200);
    expect(owner.headers['content-type']).toContain('image/jpeg');
    expect(owner.headers['cache-control']).toContain('private');

    const signed = await server.app.inject({ method: 'GET', url: file.signedUrl });
    expect(signed.statusCode).toBe(200);
    const tampered = await server.app.inject({ method: 'GET', url: `${file.signedUrl}0` });
    expect(tampered.statusCode).toBe(403);
  });

  it('rejette les fichiers qui ne sont pas des images', async () => {
    const { token } = await registerUser(server, 'frank@exemple.fr');
    const { body, contentType } = await import('./helpers').then((h) =>
      h.multipart({ kind: 'garment' }, { fieldname: 'file', filename: 'faux.jpg', contentType: 'image/jpeg', content: Buffer.from('ceci nest pas une image') })
    );
    const res = await server.app.inject({
      method: 'POST',
      url: '/api/v1/files',
      headers: { authorization: `Bearer ${token}`, 'content-type': contentType },
      payload: body,
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().error.code).toBe('UNSUPPORTED_IMAGE');
  });
});
