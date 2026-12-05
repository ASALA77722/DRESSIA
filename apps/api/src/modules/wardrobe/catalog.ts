/**
 * Catalogue de référence du dressing : catégories, emplacements, couleurs, saisons, occasions.
 * Source de vérité côté serveur, exposée par GET /api/v1/catalog.
 */

export type Slot = 'top' | 'bottom' | 'dress' | 'outerwear' | 'shoes' | 'accessory';

export interface CategoryDef {
  slug: string;
  label: string;
  slot: Slot;
}

export const SYSTEM_CATEGORIES: CategoryDef[] = [
  { slug: 't-shirts', label: 'T-shirts', slot: 'top' },
  { slug: 'chemises', label: 'Chemises', slot: 'top' },
  { slug: 'pulls', label: 'Pulls', slot: 'top' },
  { slug: 'vestes', label: 'Vestes', slot: 'outerwear' },
  { slug: 'manteaux', label: 'Manteaux', slot: 'outerwear' },
  { slug: 'pantalons', label: 'Pantalons', slot: 'bottom' },
  { slug: 'jeans', label: 'Jeans', slot: 'bottom' },
  { slug: 'shorts', label: 'Shorts', slot: 'bottom' },
  { slug: 'robes', label: 'Robes', slot: 'dress' },
  { slug: 'jupes', label: 'Jupes', slot: 'bottom' },
  { slug: 'chaussures', label: 'Chaussures', slot: 'shoes' },
  { slug: 'accessoires', label: 'Accessoires', slot: 'accessory' },
];

export const SLOTS: Array<{ slug: Slot; label: string }> = [
  { slug: 'top', label: 'Haut' },
  { slug: 'bottom', label: 'Bas' },
  { slug: 'dress', label: 'Robe / pièce unique' },
  { slug: 'outerwear', label: 'Veste / manteau' },
  { slug: 'shoes', label: 'Chaussures' },
  { slug: 'accessory', label: 'Accessoire' },
];

export interface ColorDef {
  slug: string;
  label: string;
  hex: string;
}

/** Palette de référence (les couleurs détectées sont ramenées à la plus proche). */
export const COLORS: ColorDef[] = [
  { slug: 'noir', label: 'Noir', hex: '#161616' },
  { slug: 'blanc', label: 'Blanc', hex: '#F5F4F0' },
  { slug: 'gris-clair', label: 'Gris clair', hex: '#C8C8C8' },
  { slug: 'gris', label: 'Gris', hex: '#8A8A8A' },
  { slug: 'gris-fonce', label: 'Gris foncé', hex: '#4A4A4C' },
  { slug: 'beige', label: 'Beige', hex: '#D9C8AA' },
  { slug: 'camel', label: 'Camel', hex: '#C19A6B' },
  { slug: 'brun', label: 'Brun', hex: '#6E4A2E' },
  { slug: 'chocolat', label: 'Chocolat', hex: '#452B1D' },
  { slug: 'rouge', label: 'Rouge', hex: '#C0392B' },
  { slug: 'bordeaux', label: 'Bordeaux', hex: '#6D1F2A' },
  { slug: 'rose', label: 'Rose', hex: '#E8A6B8' },
  { slug: 'rose-vif', label: 'Rose vif', hex: '#DE4A7A' },
  { slug: 'orange', label: 'Orange', hex: '#E67E22' },
  { slug: 'jaune', label: 'Jaune', hex: '#F0C419' },
  { slug: 'vert', label: 'Vert', hex: '#3F8F45' },
  { slug: 'vert-fonce', label: 'Vert foncé', hex: '#1F4D2B' },
  { slug: 'kaki', label: 'Kaki', hex: '#7C7A4C' },
  { slug: 'bleu', label: 'Bleu', hex: '#2F6FB5' },
  { slug: 'bleu-marine', label: 'Bleu marine', hex: '#1B2A4A' },
  { slug: 'bleu-ciel', label: 'Bleu ciel', hex: '#8FC4E8' },
  { slug: 'turquoise', label: 'Turquoise', hex: '#1FA5A0' },
  { slug: 'violet', label: 'Violet', hex: '#7D5BA6' },
  { slug: 'prune', label: 'Prune', hex: '#4B2A52' },
  { slug: 'dore', label: 'Doré', hex: '#C9A227' },
  { slug: 'argente', label: 'Argenté', hex: '#B9B9BC' },
];

export const SPECIAL_COLORS: ColorDef[] = [{ slug: 'multicolore', label: 'Multicolore', hex: '#8C7AE6' }];

export const SEASONS = [
  { slug: 'toutes', label: 'Toutes saisons' },
  { slug: 'printemps', label: 'Printemps' },
  { slug: 'ete', label: 'Été' },
  { slug: 'automne', label: 'Automne' },
  { slug: 'hiver', label: 'Hiver' },
];

export const OCCASIONS = [
  { slug: 'quotidien', label: 'Quotidien' },
  { slug: 'travail', label: 'Travail' },
  { slug: 'sortie', label: 'Sortie' },
  { slug: 'soiree', label: 'Soirée' },
  { slug: 'sport', label: 'Sport' },
  { slug: 'mariage', label: 'Mariage' },
  { slug: 'vacances', label: 'Vacances' },
  { slug: 'rendez-vous', label: 'Rendez-vous' },
];

/** Libellés français des types fins renvoyés par le classifieur local (noms de classes en anglais). */
export const GARMENT_TYPE_LABELS: Record<string, string> = {
  Blazer: 'Blazer',
  Dress: 'Robe',
  Hat: 'Chapeau',
  Hoodie: 'Sweat à capuche',
  Longsleeve: 'T-shirt à manches longues',
  Outwear: 'Manteau',
  Pants: 'Pantalon',
  Polo: 'Polo',
  Shirt: 'Chemise',
  Shoes: 'Chaussures',
  Shorts: 'Short',
  Skirt: 'Jupe',
  'T-Shirt': 'T-shirt',
  Top: 'Haut',
};

export function categoryBySlug(slug: string): CategoryDef | undefined {
  return SYSTEM_CATEGORIES.find((c) => c.slug === slug);
}

export function slotForCategory(slug: string): Slot {
  return categoryBySlug(slug)?.slot ?? 'accessory';
}

export function colorBySlug(slug: string): ColorDef | undefined {
  return [...COLORS, ...SPECIAL_COLORS].find((c) => c.slug === slug);
}

/** Couleurs d'accentuation personnalisables dans l'application (mode clair et sombre). */
export const ACCENTS = [
  { slug: 'safran', label: 'Safran', hex: '#D99B26' },
  { slug: 'terracotta', label: 'Terracotta', hex: '#C0603A' },
  { slug: 'sauge', label: 'Sauge', hex: '#6F8F72' },
  { slug: 'encre', label: 'Encre', hex: '#2B3A67' },
  { slug: 'prune', label: 'Prune', hex: '#6A3D6E' },
  { slug: 'rose', label: 'Rose poudré', hex: '#D98FA3' },
];

export function slugify(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}
