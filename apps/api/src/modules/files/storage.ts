import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';

/**
 * Stockage privé des photographies. Les fichiers ne sont JAMAIS exposés publiquement :
 * ils sont servis uniquement par l'API après contrôle du propriétaire (ou via une URL signée courte).
 */
export interface StorageProvider {
  put(key: string, data: Buffer, mimeType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
  exists(key: string): Promise<boolean>;
}

const KEY_PATTERN = /^[a-zA-Z0-9/_.-]+$/;

/**
 * Adaptateur Supabase Storage (seau privé, clé côté serveur uniquement).
 * Les fichiers ne sont jamais rendus publics : l'API les relaye après contrôle du propriétaire.
 */
export class SupabaseStorage implements StorageProvider {
  private readonly bucket: string;
  private storage: { upload(path: string, data: Buffer, opts?: { contentType?: string; upsert?: boolean }): Promise<{ error: unknown }>; download(path: string): Promise<{ data: Uint8Array | null; error: unknown }>; remove(paths: string[]): Promise<{ error: unknown }> } | null = null;

  constructor(bucket: string) {
    this.bucket = bucket;
  }

  private async getStorage() {
    if (!this.storage) {
      // @supabase/supabase-js est chargé dynamiquement pour ne pas alourdir le bundle local.
      const { createClient } = (await import('@supabase/supabase-js')) as {
        createClient(url: string, key: string): { storage: { from(bucket: string): { upload(path: string, data: Buffer, opts?: { contentType?: string; upsert?: boolean }): Promise<{ error: unknown }>; download(path: string): Promise<{ data: Uint8Array | null; error: unknown }>; remove(paths: string[]): Promise<{ error: unknown }> } } };
      };
      const url = process.env.SUPABASE_URL;
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!url || !key) throw new Error('SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis.');
      const client = createClient(url, key);
      this.storage = client.storage.from(this.bucket);
    }
    return this.storage;
  }

  async put(key: string, data: Buffer, mimeType: string): Promise<void> {
    const storage = await this.getStorage();
    const { error } = await storage.upload(key, data, { contentType: mimeType, upsert: true });
    if (error) throw new Error(`Échec d'upload Supabase : ${error instanceof Error ? error.message : String(error)}`);
  }

  async get(key: string): Promise<Buffer> {
    const storage = await this.getStorage();
    const { data, error } = await storage.download(key);
    if (error || !data) throw new Error(`Échec de lecture Supabase : ${error instanceof Error ? error.message : 'fichier introuvable'}`);
    return Buffer.from(data as Uint8Array);
  }

  async delete(key: string): Promise<void> {
    const storage = await this.getStorage();
    const { error } = await storage.remove([key]);
    if (error) throw new Error(`Échec de suppression Supabase : ${error instanceof Error ? error.message : String(error)}`);
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.get(key);
      return true;
    } catch {
      return false;
    }
  }
}

export class LocalStorage implements StorageProvider {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  private pathFor(key: string): string {
    if (!KEY_PATTERN.test(key) || key.includes('..') || key.startsWith('/')) {
      throw new Error('Clé de stockage invalide.');
    }
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) {
      throw new Error('Clé de stockage invalide.');
    }
    return full;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const full = this.pathFor(key);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, data, { mode: 0o600 });
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.pathFor(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.pathFor(key), { force: true });
  }

  async exists(key: string): Promise<boolean> {
    try {
      await stat(this.pathFor(key));
      return true;
    } catch {
      return false;
    }
  }
}
