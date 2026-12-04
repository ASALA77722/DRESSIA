/**
 * Erreurs applicatives typées. Le gestionnaire d'erreurs global (app.ts) les convertit
 * en réponses JSON homogènes : { error: { code, message, details?, requestId } }.
 */
export class AppError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(statusCode: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code: string, message: string, details?: unknown) =>
  new AppError(400, code, message, details);
export const unauthorized = (code: string, message: string, details?: unknown) =>
  new AppError(401, code, message, details);
export const forbidden = (code: string, message: string, details?: unknown) =>
  new AppError(403, code, message, details);
export const notFound = (code: string, message: string, details?: unknown) =>
  new AppError(404, code, message, details);
export const conflict = (code: string, message: string, details?: unknown) =>
  new AppError(409, code, message, details);
export const payloadTooLarge = (code: string, message: string, details?: unknown) =>
  new AppError(413, code, message, details);
export const tooManyRequests = (code: string, message: string, details?: unknown) =>
  new AppError(429, code, message, details);
export const serviceUnavailable = (code: string, message: string, details?: unknown) =>
  new AppError(503, code, message, details);

/** Erreur renvoyée par un fournisseur IA externe (réseau, quota, contenu refusé…). */
export class ProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly providerStatus?: number;

  constructor(code: string, message: string, opts: { retryable?: boolean; providerStatus?: number } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.code = code;
    this.retryable = opts.retryable ?? false;
    this.providerStatus = opts.providerStatus;
  }
}
