/**
 * Nettoyage avant journalisation : aucune clé API, aucun jeton et aucune photo (data URI) ne doit
 * se retrouver dans les journaux, l'audit, les messages d'erreur stockés ou renvoyés au client.
 */

const SENSITIVE_KEY = /(secret|api[_-]?key|token|password|passwd|authorization|credential|private[_-]?key|client[_-]?secret|signature)/i;

/**
 * Retire d'un texte les secrets et les images qu'un fournisseur pourrait avoir renvoyés dans un message d'erreur.
 * `extraSecrets` permet de masquer une valeur connue (la clé du fournisseur appelant).
 */
export function redactText(input: string, extraSecrets: Array<string | undefined | null> = []): string {
  let out = input;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 8) out = out.split(secret).join('***');
  }
  // Photos envoyées en base64 (une erreur fournisseur peut citer l'URL qu'elle n'a pas pu lire).
  out = out.replace(/data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+/gi, 'data:<image>;base64,***');
  // En-têtes d'authentification, chaînes de connexion et paramètres d'URL.
  out = out.replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+(@)/gi, '$1***$2');
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***');
  out = out.replace(/\b(x-goog-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|key)=([^\s&"'<>]{8,})/gi, '$1=***');
  // Clé privée d'un compte de service Google.
  out = out.replace(/"private_key"\s*:\s*"[^"]*"/g, '"private_key":"***"');
  // Jetons opaques longs (clé FASHN, JWT, URL signée…).
  out = out.replace(/\b[A-Za-z0-9_-]{40,}\b/g, '***');
  return out;
}

/**
 * Copie d'un objet dans laquelle les valeurs des clés sensibles sont remplacées par « *** ».
 * Les chaînes restent intactes, à l'exception des data URI et des jetons manifestes.
 */
export function sanitizeObject(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value
      .replace(/data:[a-z0-9.+/-]+;base64,[A-Za-z0-9+/=]+/gi, 'data:<image>;base64,***')
      .replace(/\b[A-Za-z0-9_-]{40,}\b/g, '***');
  }
  if (Array.isArray(value)) return depth >= 6 ? '[…]' : value.map((v) => sanitizeObject(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth >= 6) return '[…]';
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) ? '***' : sanitizeObject(v, depth + 1);
    }
    return out;
  }
  return value;
}

/** Vrai si une clé de configuration ressemble à un secret (interdit dans `provider_configs.config`). */
export function looksLikeSecretKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/** Paramètres d'URL qui ne doivent jamais être journalisés (signature et expiration d'une URL de photo privée). */
const SENSITIVE_QUERY = /([?&](?:sig|exp|signature|token|access_token)=)[^&\s]*/gi;

/**
 * Masque les paramètres sensibles d'une URL avant journalisation. La signature d'une URL de fichier privé
 * est un justificatif d'accès : la consigner dans les journaux permettrait de relire une photo pendant
 * l'heure de validité de l'URL.
 */
export function redactUrl(url: string): string {
  return url.replace(SENSITIVE_QUERY, '$1***');
}
