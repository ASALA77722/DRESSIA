import { ApiError, apiRequest, errorMessage, setUnauthorizedHandler } from './client';
import { tokenStorage } from './storage';

const originalFetch = globalThis.fetch;

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

describe('client API', () => {
  beforeEach(async () => {
    await tokenStorage.clear();
    setUnauthorizedHandler(null);
  });

  afterAll(() => {
    globalThis.fetch = originalFetch;
  });

  it('envoie le jeton et le corps JSON', async () => {
    await tokenStorage.set('jeton-test');
    const fetchMock = jest.fn(async () => jsonResponse(200, { ok: true }));
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const data = await apiRequest<{ ok: boolean }>('/profil', { method: 'POST', body: { nom: 'Camille' } });

    expect(data).toEqual({ ok: true });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('/api/v1/profil');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer jeton-test');
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ nom: 'Camille' }));
  });

  it('transforme une erreur serveur en ApiError et déclenche la purge de session sur 401', async () => {
    await tokenStorage.set('jeton-test');
    globalThis.fetch = jest.fn(async () => jsonResponse(401, { error: { code: 'SESSION_EXPIRED', message: 'Session expirée.' } })) as unknown as typeof fetch;
    const onUnauthorized = jest.fn();
    setUnauthorizedHandler(onUnauthorized);

    await expect(apiRequest('/home')).rejects.toMatchObject({ status: 401, code: 'SESSION_EXPIRED', message: 'Session expirée.' });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('signale une panne réseau sans exposer de détail technique', async () => {
    globalThis.fetch = jest.fn(async () => {
      throw new TypeError('Network request failed');
    }) as unknown as typeof fetch;

    await expect(apiRequest('/home')).rejects.toMatchObject({ status: 0, code: 'NETWORK_ERROR' });
  });

  it('formate les messages d’erreur', () => {
    expect(errorMessage(new ApiError(400, 'CODE', 'Message serveur'))).toBe('Message serveur');
    expect(errorMessage(new Error('Erreur locale'))).toBe('Erreur locale');
    expect(errorMessage('inconnu')).toBe('Une erreur inattendue est survenue.');
  });
});
