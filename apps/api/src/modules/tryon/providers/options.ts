import { ProviderError } from '../../../lib/errors';

/** Réglages communs aux adaptateurs : validation d'une valeur parmi une liste, et graine déterministe. */

/** Renvoie `value` si elle fait partie des valeurs autorisées, sinon `fallback` ; une valeur invalide est une erreur de configuration. */
export function oneOf(value: unknown, allowed: string[], fallback: string, name: string, label: string): string {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'string' || !allowed.includes(value)) {
    throw new ProviderError('PROVIDER_CONFIG', `Réglage ${label} invalide : ${name} doit valoir ${allowed.join(', ')}.`);
  }
  return value;
}

/** Graine entière entre 0 et 2³² − 1 (plage acceptée par FASHN et fal.ai), ou `undefined` si aucune graine n'est configurée. */
export function seedOf(config: Record<string, unknown>, label: string): number | undefined {
  if (config.seed === undefined || config.seed === null) return undefined;
  const seed = Number(config.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new ProviderError('PROVIDER_CONFIG', `Réglage ${label} invalide : seed doit être un entier entre 0 et 4294967295.`);
  }
  return seed;
}
