import { ProviderError } from '../../../lib/errors';
import type { ProviderContext } from './types';

export function dataUri(buffer: Buffer, mimeType: string): string {
  return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

export function parseDataUri(uri: string): { buffer: Buffer; mimeType: string } | null {
  const match = /^data:([a-zA-Z0-9.+/-]+);base64,(.+)$/s.exec(uri);
  if (!match) return null;
  return { mimeType: match[1]!, buffer: Buffer.from(match[2]!, 'base64') };
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Requête HTTP avec délai maximal ; les erreurs réseau sont converties en ProviderError. */
export async function request(url: string, init: RequestInit, ctx: ProviderContext): Promise<Response> {
  const fetchImpl = ctx.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ctx.timeoutMs ?? 60_000);
  const onAbort = () => controller.abort();
  ctx.signal?.addEventListener('abort', onAbort);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) {
      throw new ProviderError('TIMEOUT', 'Le fournisseur IA n’a pas répondu à temps.', { retryable: true });
    }
    throw new ProviderError('NETWORK_ERROR', 'Impossible de joindre le fournisseur IA.', { retryable: true });
  } finally {
    clearTimeout(timeout);
    ctx.signal?.removeEventListener('abort', onAbort);
  }
}

function extractMessage(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  if (typeof b.message === 'string') return b.message;
  if (typeof b.error === 'string') return b.error;
  if (b.error && typeof b.error === 'object') {
    const e = b.error as Record<string, unknown>;
    if (typeof e.message === 'string') return e.message;
    if (typeof e.status === 'string') return e.status;
  }
  if (typeof b.detail === 'string') return b.detail;
  return null;
}

/**
 * Lit la réponse JSON ; lève une ProviderError typée si le statut n'est pas 2xx.
 * `classify` permet à un fournisseur de préciser le code d'erreur (ex. 429 « OutOfCredits » = facturation, pas quota).
 */
export async function jsonOrThrow(
  provider: string,
  res: Response,
  opts: { classify?: (status: number, body: unknown) => { code: string; retryable: boolean } | null } = {}
): Promise<unknown> {
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const message = extractMessage(body) ?? `Le fournisseur ${provider} a renvoyé une erreur (${res.status}).`;
    const custom = opts.classify?.(res.status, body);
    const code =
      custom?.code ??
      (res.status === 401 || res.status === 403
        ? 'PROVIDER_AUTH'
        : res.status === 402
          ? 'PROVIDER_BILLING'
          : res.status === 429
            ? 'PROVIDER_RATE_LIMIT'
            : 'PROVIDER_ERROR');
    const retryable = custom?.retryable ?? (res.status === 429 || res.status >= 500);
    throw new ProviderError(code, message, { retryable, providerStatus: res.status });
  }
  return body;
}

/**
 * Requalifie une erreur réseau ou de délai en erreur « à coût incertain » : la requête a pu aboutir
 * et être facturée par le fournisseur, sans que l'on puisse le vérifier.
 */
export function uncertainCost(err: unknown, usd: number): unknown {
  if (err instanceof ProviderError) {
    return new ProviderError(err.code, err.message, {
      retryable: err.retryable || err.code === 'TIMEOUT' || err.code === 'NETWORK_ERROR',
      providerStatus: err.providerStatus,
      cost: { usd, certain: false },
    });
  }
  return err;
}

export async function downloadImage(url: string, ctx: ProviderContext): Promise<{ buffer: Buffer; mimeType: string }> {
  const res = await request(url, { method: 'GET' }, ctx);
  if (!res.ok) {
    throw new ProviderError('DOWNLOAD_FAILED', 'Impossible de récupérer l’image générée.', {
      retryable: true,
      providerStatus: res.status,
    });
  }
  const mimeType = res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg';
  return { buffer: Buffer.from(await res.arrayBuffer()), mimeType };
}

export async function resolveOutputImage(value: unknown, ctx: ProviderContext): Promise<{ buffer: Buffer; mimeType: string }> {
  if (typeof value !== 'string' || !value) {
    throw new ProviderError('NO_OUTPUT', 'Le fournisseur n’a renvoyé aucune image.');
  }
  if (value.startsWith('data:')) {
    const parsed = parseDataUri(value);
    if (!parsed) throw new ProviderError('BAD_OUTPUT', 'Le format de l’image renvoyée est invalide.');
    return parsed;
  }
  if (!/^https:\/\//i.test(value)) {
    throw new ProviderError('BAD_OUTPUT', 'Le fournisseur a renvoyé une URL d’image non sécurisée.');
  }
  return downloadImage(value, ctx);
}
