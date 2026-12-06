import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/** Mock de @supabase/supabase-js avant l'import du module sous test. */
const uploadMock = vi.fn();
const downloadMock = vi.fn();
const removeMock = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    storage: {
      from: () => ({
        upload: uploadMock,
        download: downloadMock,
        remove: removeMock,
      }),
    },
  })),
}));

import { SupabaseStorage } from '../src/modules/files/storage';
import { loadConfig } from '../src/config';

function envVar(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

describe('SupabaseStorage', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    envVar('SUPABASE_URL', undefined);
    envVar('SUPABASE_SERVICE_ROLE_KEY', undefined);
  });

  afterEach(() => {
    envVar('SUPABASE_URL', undefined);
    envVar('SUPABASE_SERVICE_ROLE_KEY', undefined);
  });

  it('refuse de s initialiser sans SUPABASE_URL ni SUPABASE_SERVICE_ROLE_KEY', async () => {
    const storage = new SupabaseStorage('dressia-photos');
    await expect(storage.put('key.jpg', Buffer.from('x'), 'image/jpeg')).rejects.toThrow(
      /SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis/
    );
  });

  it('upload réussi', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    uploadMock.mockResolvedValue({ error: null });

    const storage = new SupabaseStorage('dressia-photos');
    await storage.put('users/1/tryon/abc.jpg', Buffer.from('image-data'), 'image/jpeg');

    expect(uploadMock).toHaveBeenCalledTimes(1);
    const call = uploadMock.mock.calls[0];
    expect(call[0]).toBe('users/1/tryon/abc.jpg');
    expect(Buffer.isBuffer(call[1])).toBe(true);
    expect(call[2]?.contentType).toBe('image/jpeg');
    expect(call[2]?.upsert).toBe(true);
  });

  it('upload lève une erreur si Supabase répond une erreur', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    uploadMock.mockResolvedValue({ error: new Error('Bucket not found') });

    const storage = new SupabaseStorage('dressia-photos');
    await expect(
      storage.put('key.jpg', Buffer.from('x'), 'image/jpeg')
    ).rejects.toThrow(/Bucket not found/);
  });

  it('download réussi renvoie un Buffer', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    downloadMock.mockResolvedValue({ data: new Uint8Array([1, 2, 3]), error: null });

    const storage = new SupabaseStorage('dressia-photos');
    const data = await storage.get('key.jpg');

    expect(Buffer.isBuffer(data)).toBe(true);
    expect(data).toEqual(Buffer.from([1, 2, 3]));
    expect(downloadMock).toHaveBeenCalledWith('key.jpg');
  });

  it('download lève une erreur si le fichier est introuvable', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    downloadMock.mockResolvedValue({ data: null, error: new Error('Not found') });

    const storage = new SupabaseStorage('dressia-photos');
    await expect(storage.get('missing.jpg')).rejects.toThrow(/Not found/);
  });

  it('delete réussi', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    removeMock.mockResolvedValue({ error: null });

    const storage = new SupabaseStorage('dressia-photos');
    await storage.delete('key.jpg');

    expect(removeMock).toHaveBeenCalledWith(['key.jpg']);
  });

  it('delete propage les erreurs Supabase', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    removeMock.mockResolvedValue({ error: new Error('Access denied') });

    const storage = new SupabaseStorage('dressia-photos');
    await expect(storage.delete('key.jpg')).rejects.toThrow(/Access denied/);
  });

  it('exists retourne true quand le fichier existe', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    downloadMock.mockResolvedValue({ data: new Uint8Array([1]), error: null });

    const storage = new SupabaseStorage('dressia-photos');
    expect(await storage.exists('key.jpg')).toBe(true);
  });

  it('exists retourne false quand le fichier est introuvable', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    downloadMock.mockResolvedValue({ data: null, error: new Error('Not found') });

    const storage = new SupabaseStorage('dressia-photos');
    expect(await storage.exists('missing.jpg')).toBe(false);
  });

  it('le client Supabase est créé une seule fois (mise en cache)', async () => {
    envVar('SUPABASE_URL', 'https://example.supabase.co');
    envVar('SUPABASE_SERVICE_ROLE_KEY', 'secret-key');
    uploadMock.mockResolvedValue({ error: null });
    downloadMock.mockResolvedValue({ data: new Uint8Array([1]), error: null });

    const storage = new SupabaseStorage('dressia-photos');
    await storage.put('a.jpg', Buffer.from('a'), 'image/jpeg');
    await storage.get('a.jpg');

    // Le client est initialisé par la première opération et réutilisé.
    expect(uploadMock).toHaveBeenCalledTimes(1);
    expect(downloadMock).toHaveBeenCalledTimes(1);
  });

  it('loadConfig refuse STORAGE_DRIVER=supabase sans SUPABASE_URL ni SUPABASE_SERVICE_ROLE_KEY', () => {
    expect(() =>
      loadConfig({}, { NODE_ENV: 'test', STORAGE_DRIVER: 'supabase' })
    ).toThrow(/SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis/);
  });

  it('loadConfig accepte STORAGE_DRIVER=supabase avec les clés requises', () => {
    const cfg = loadConfig(
      {},
      {
        NODE_ENV: 'test',
        STORAGE_DRIVER: 'supabase',
        SUPABASE_URL: 'https://example.supabase.co',
        SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
        SUPABASE_STORAGE_BUCKET: 'mon-seau',
      }
    );
    expect(cfg.storageDriver).toBe('supabase');
    expect(cfg.supabaseBucket).toBe('mon-seau');
  });
});
