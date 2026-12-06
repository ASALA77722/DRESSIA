import { eq } from 'drizzle-orm';
import type { Db } from '../../db/client';
import { appSettings, featureFlags } from '../../db/schema';

/**
 * Réglages et drapeaux de fonctionnalités stockés en base (modifiables par l'administration).
 * Un cache en mémoire évite de relire la base à chaque requête ; il est rafraîchi à chaque écriture.
 */
export class SettingsService {
  private settings = new Map<string, unknown>();
  private flags = new Map<string, boolean>();

  constructor(private readonly db: Db) {}

  async load(): Promise<void> {
    const [rows, flagRows] = await Promise.all([this.db.select().from(appSettings), this.db.select().from(featureFlags)]);
    this.settings = new Map(rows.map((r) => [r.key, r.value]));
    this.flags = new Map(flagRows.map((f) => [f.key, f.enabled]));
  }

  async getNumber(key: string, fallback: number): Promise<number> {
    const v = this.settings.get(key);
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  }

  async getValue<T>(key: string, fallback: T): Promise<T> {
    const v = this.settings.get(key);
    return v === undefined ? fallback : (v as T);
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.db
      .insert(appSettings)
      .values({ key, value })
      .onConflictDoUpdate({ target: appSettings.key, set: { value, updatedAt: new Date() } });
    this.settings.set(key, value);
  }

  async all(): Promise<Array<{ key: string; value: unknown }>> {
    return [...this.settings.entries()].map(([key, value]) => ({ key, value }));
  }

  async isEnabled(key: string): Promise<boolean> {
    return this.flags.get(key) ?? false;
  }

  async allFlags(): Promise<Array<{ key: string; enabled: boolean; description: string }>> {
    const rows = await this.db.select().from(featureFlags);
    return rows.map((r) => ({ key: r.key, enabled: r.enabled, description: r.description }));
  }

  async setFlag(key: string, enabled: boolean): Promise<void> {
    await this.db
      .insert(featureFlags)
      .values({ key, enabled })
      .onConflictDoUpdate({ target: featureFlags.key, set: { enabled, updatedAt: new Date() } });
    this.flags.set(key, enabled);
  }

  async flag(key: string): Promise<{ key: string; enabled: boolean; description: string } | null> {
    const [row] = await this.db.select().from(featureFlags).where(eq(featureFlags.key, key));
    return row ? { key: row.key, enabled: row.enabled, description: row.description } : null;
  }
}
