/** Convertit un prix saisi (ex. « 19,90 ») en centimes ; renvoie null si le champ est vide ou invalide. */
export function priceToCents(value: string): number | null {
  const normalized = value.trim().replace(/\s/g, '').replace(',', '.');
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.round(parsed * 100);
}

/** Libellé français d'une périodicité d'offre. */
export function intervalLabel(interval: string | null | undefined): string {
  if (!interval) return '';
  return { month: 'mois', year: 'an', week: 'semaine', day: 'jour' }[interval] ?? interval;
}
