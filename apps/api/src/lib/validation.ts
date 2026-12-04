import type { ZodType } from 'zod';
import { badRequest } from './errors';

/** Valide un corps de requête avec Zod et renvoie une erreur 400 homogène en cas d'échec. */
export function parse<T>(schema: ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest(
      'VALIDATION_ERROR',
      'Certaines informations sont invalides.',
      result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))
    );
  }
  return result.data;
}

export function pagination(query: Record<string, unknown>, defaultLimit = 30, maxLimit = 100): { limit: number; offset: number } {
  const limitRaw = Number(query.limit ?? defaultLimit);
  const offsetRaw = Number(query.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), maxLimit) : defaultLimit;
  const offset = Number.isFinite(offsetRaw) ? Math.max(Math.trunc(offsetRaw), 0) : 0;
  return { limit, offset };
}
