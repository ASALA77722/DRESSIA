import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestServer, type TestServer } from './helpers';

describe('limite de débit', () => {
  let server: TestServer;
  beforeAll(async () => {
    server = await createTestServer();
  });
  afterAll(async () => server.close());

  it('répond 429 avec un corps JSON lisible, jamais 500 (connexion : 10 par 15 minutes)', async () => {
    const payload = { email: 'inconnu@exemple.fr', password: 'MotDePasse!Solide1' };
    for (let i = 0; i < 10; i++) {
      const res = await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload });
      expect(res.statusCode).toBe(401);
    }

    const limited = await server.app.inject({ method: 'POST', url: '/api/v1/auth/login', payload });
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['content-type']).toContain('application/json');
    expect(limited.headers['retry-after']).toBeDefined();
    const body = limited.json();
    expect(body.error.code).toBe('RATE_LIMIT');
    expect(body.error.message).toMatch(/^Trop de requêtes\. Réessayez dans \d+ s\.$/);
    expect(JSON.stringify(body)).not.toContain('[object Object]');
  });

  it('applique la limite de lancement des essayages (20 par 10 minutes)', async () => {
    // La limite est évaluée avant l'authentification : les 20 premières requêtes sont refusées pour absence de jeton.
    for (let i = 0; i < 20; i++) {
      const res = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', payload: { confirm: true } });
      expect(res.statusCode).toBe(401);
    }
    const limited = await server.app.inject({ method: 'POST', url: '/api/v1/tryon', payload: { confirm: true } });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('RATE_LIMIT');
  });
});
