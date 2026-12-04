/**
 * Politique de routage des essayages, stockée dans les réglages (`app_settings`) et modifiable
 * par l'administration sans redéploiement. Le fournisseur principal reste celui marqué « par défaut »
 * dans `provider_configs` ; cette politique n'ajoute que deux règles.
 */
export interface TryOnRoutingPolicy {
  /**
   * Fournisseur à utiliser pour les tenues de plusieurs pièces, en un seul appel.
   * `null` : le fournisseur principal enchaîne un appel par vêtement.
   */
  multiGarment: string | null;
  /** Ordre de repli lorsque le fournisseur choisi est indisponible (panne, quota, clé invalide). */
  fallbacks: string[];
}

export const ROUTING_SETTING_KEY = 'tryon_routing';
/** Verrou de dépense : tant qu'il est actif, aucun appel n'est envoyé à un fournisseur d'essayage. */
export const SPEND_LOCK_KEY = 'tryon_spend_lock';
/**
 * Plafond de dépense mensuel de tous les essayages, toutes offres et tous utilisateurs confondus
 * (centimes USD). Un essai qui le ferait dépasser est refusé, à la création comme à l'exécution.
 */
export const SPEND_CAP_KEY = 'tryon_monthly_spend_cap_cents';
/** Valeur par défaut : 50 USD par mois. */
export const DEFAULT_SPEND_CAP_CENTS = 5000;

export const DEFAULT_ROUTING: TryOnRoutingPolicy = { multiGarment: null, fallbacks: [] };

const id = (v: unknown): string | null => (typeof v === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(v) ? v : null);

/** Lit une politique stockée en base en ignorant les valeurs invalides (réglages modifiables à la main). */
export function parseRouting(value: unknown): TryOnRoutingPolicy {
  if (!value || typeof value !== 'object') return { ...DEFAULT_ROUTING };
  const raw = value as { multiGarment?: unknown; fallbacks?: unknown };
  const fallbacks = Array.isArray(raw.fallbacks) ? raw.fallbacks.map(id).filter((v): v is string => v !== null) : [];
  return { multiGarment: id(raw.multiGarment), fallbacks: [...new Set(fallbacks)].slice(0, 5) };
}

/**
 * Lit le plafond de dépense. Une valeur absente ou invalide retombe sur le plafond par défaut :
 * une erreur de saisie ne doit jamais lever la protection. Le plafond ne peut pas être désactivé.
 */
export function parseSpendCap(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : DEFAULT_SPEND_CAP_CENTS;
}
