import { categoryBySlug, colorBySlug, OCCASIONS, SEASONS, slotForCategory, type Slot } from '../wardrobe/catalog';

/**
 * Moteur de composition de tenues par règles (déterministe, explicable, sans IA).
 * Il est utilisé pour les suggestions de l'accueil et comme repli du styliste lorsque
 * aucun modèle de langage n'est configuré. Il ne prétend pas être une IA.
 */

export interface GarmentLite {
  id: string;
  name: string;
  category: string;
  color: string | null;
  brand: string | null;
  season: string | null;
  occasions: string[];
  isFavorite: boolean;
  wearCount: number;
  createdAt?: Date;
}

export interface OutfitContext {
  occasion?: string | null;
  season?: string | null;
  temperatureC?: number | null;
  preferredColors?: string[];
  favoriteBrands?: string[];
  mustInclude?: string[];
  exclude?: string[];
  seed?: number;
}

export interface OutfitProposal {
  title: string;
  garmentIds: string[];
  slots: Record<string, string>;
  explanation: string;
  score: number;
  occasion: string | null;
  season: string | null;
}

const FORMALITY: Record<string, number> = {
  't-shirts': 1.5,
  chemises: 3,
  pulls: 2,
  vestes: 3,
  manteaux: 2.5,
  pantalons: 3,
  jeans: 1.5,
  shorts: 1,
  robes: 3,
  jupes: 2.5,
  chaussures: 2,
  accessoires: 2,
};

const OCCASION_FORMALITY: Record<string, number> = {
  quotidien: 1.5,
  travail: 3,
  sortie: 2.5,
  soiree: 3.5,
  sport: 1,
  mariage: 4,
  vacances: 1.5,
  'rendez-vous': 2.5,
};

interface ColorInfo {
  neutral: boolean;
  hue: number;
}

const COLOR_INFO: Record<string, ColorInfo> = {
  noir: { neutral: true, hue: 0 },
  blanc: { neutral: true, hue: 0 },
  'gris-clair': { neutral: true, hue: 0 },
  gris: { neutral: true, hue: 0 },
  'gris-fonce': { neutral: true, hue: 0 },
  beige: { neutral: true, hue: 0 },
  camel: { neutral: true, hue: 0 },
  brun: { neutral: true, hue: 0 },
  chocolat: { neutral: true, hue: 0 },
  kaki: { neutral: true, hue: 0 },
  argente: { neutral: true, hue: 0 },
  dore: { neutral: true, hue: 0 },
  rouge: { neutral: false, hue: 5 },
  bordeaux: { neutral: false, hue: 350 },
  rose: { neutral: false, hue: 345 },
  'rose-vif': { neutral: false, hue: 340 },
  orange: { neutral: false, hue: 30 },
  jaune: { neutral: false, hue: 50 },
  vert: { neutral: false, hue: 125 },
  'vert-fonce': { neutral: false, hue: 135 },
  bleu: { neutral: false, hue: 210 },
  'bleu-marine': { neutral: false, hue: 220 },
  'bleu-ciel': { neutral: false, hue: 200 },
  turquoise: { neutral: false, hue: 175 },
  violet: { neutral: false, hue: 265 },
  prune: { neutral: false, hue: 295 },
  multicolore: { neutral: false, hue: -1 },
};

function colorInfo(slug: string | null): ColorInfo {
  if (!slug) return { neutral: true, hue: 0 };
  return COLOR_INFO[slug] ?? { neutral: true, hue: 0 };
}

function hueDiff(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function harmonyScore(colors: Array<string | null>): { score: number; label: string } {
  const infos = colors.map(colorInfo);
  const chromatic = infos.filter((i) => !i.neutral);
  const multi = chromatic.some((i) => i.hue < 0);
  const hues = [...new Set(chromatic.map((i) => i.hue).filter((h) => h >= 0))];
  if (chromatic.length === 0) return { score: 0.9, label: 'un ensemble ton sur ton, facile à porter' };
  if (chromatic.length === 1) return { score: 0.95, label: 'une touche de couleur sur une base neutre' };
  if (multi) return { score: 0.5, label: 'une association de motifs et de couleurs' };
  if (hues.length === 1) return { score: 0.88, label: 'deux pièces de la même famille de couleurs' };
  if (hues.length === 2) {
    const diff = hueDiff(hues[0]!, hues[1]!);
    if (diff <= 45) return { score: 0.82, label: 'des couleurs analogues, douces à l’œil' };
    if (diff >= 140 && diff <= 220) return { score: 0.76, label: 'un contraste complémentaire qui dynamise la tenue' };
    return { score: 0.55, label: 'un contraste marqué' };
  }
  return { score: 0.4, label: 'un mélange de plusieurs couleurs vives' };
}

function seasonMatch(garment: GarmentLite, season: string | null | undefined): number {
  if (!season || season === 'toutes') return 0.8;
  if (!garment.season || garment.season === 'toutes') return 0.8;
  return garment.season === season ? 1 : 0.2;
}

function occasionMatch(garment: GarmentLite, occasion: string | null | undefined): number {
  if (!occasion) return 0.7;
  return garment.occasions.includes(occasion) ? 1 : 0.55;
}

export function individualScore(g: GarmentLite, ctx: OutfitContext): number {
  let s = 0;
  s += 0.4 * occasionMatch(g, ctx.occasion);
  s += 0.3 * seasonMatch(g, ctx.season);
  if (g.isFavorite) s += 0.25;
  if (ctx.preferredColors?.includes(g.color ?? '')) s += 0.2;
  if (g.brand && ctx.favoriteBrands?.some((b) => b.toLowerCase() === g.brand!.toLowerCase())) s += 0.15;
  if (g.wearCount === 0) s += 0.15;
  return s;
}

export interface ScoredOutfit {
  items: GarmentLite[];
  score: number;
  harmony: number;
  harmonyLabel: string;
  formality: number;
  season: number;
  preference: number;
}

export function scoreOutfit(items: GarmentLite[], ctx: OutfitContext): ScoredOutfit {
  const harmony = harmonyScore(items.map((g) => g.color));
  const avgFormality = items.reduce((acc, g) => acc + (FORMALITY[g.category] ?? 2), 0) / Math.max(items.length, 1);
  const target = ctx.occasion ? (OCCASION_FORMALITY[ctx.occasion] ?? 2) : null;
  const formality = target === null ? 0.7 : Math.max(0, 1 - Math.abs(avgFormality - target) / 2.5);
  const season = items.reduce((acc, g) => acc + seasonMatch(g, ctx.season), 0) / Math.max(items.length, 1);
  const preference = Math.min(1, items.reduce((acc, g) => acc + individualScore(g, ctx), 0) / (items.length * 0.9));
  const score = 0.4 * harmony.score + 0.25 * formality + 0.15 * season + 0.2 * preference;
  return { items, score, harmony: harmony.score, harmonyLabel: harmony.label, formality, season, preference };
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function labelOf(list: Array<{ slug: string; label: string }>, slug: string | null | undefined): string | null {
  if (!slug) return null;
  return list.find((i) => i.slug === slug)?.label ?? null;
}

export function pieceLabel(g: GarmentLite): string {
  const color = colorBySlug(g.color ?? '')?.label.toLowerCase();
  const cat = categoryBySlug(g.category)?.label.toLowerCase() ?? g.category;
  return color ? `${cat} ${color}` : cat;
}

function buildTitle(items: GarmentLite[]): string {
  const main = items.filter((g) => ['top', 'bottom', 'dress'].includes(slotForCategory(g.category)));
  const names = (main.length ? main : items).map((g) => g.name);
  const title = names.join(' + ');
  return title.length > 70 ? `${title.slice(0, 67)}…` : title;
}

function buildExplanation(scored: ScoredOutfit, ctx: OutfitContext): string {
  const { items } = scored;
  const parts: string[] = [];
  const top = items.find((g) => slotForCategory(g.category) === 'top');
  const bottom = items.find((g) => slotForCategory(g.category) === 'bottom');
  const dress = items.find((g) => slotForCategory(g.category) === 'dress');
  const shoes = items.find((g) => slotForCategory(g.category) === 'shoes');
  const outer = items.find((g) => slotForCategory(g.category) === 'outerwear');
  const accessory = items.find((g) => slotForCategory(g.category) === 'accessory');

  if (dress) parts.push(`La pièce centrale est ${dress.name.toLowerCase()}`);
  else if (top && bottom) parts.push(`${top.name} associé à ${bottom.name.toLowerCase()}`);
  else parts.push(items.map((g) => g.name.toLowerCase()).join(', '));
  if (outer) parts.push(`avec ${outer.name.toLowerCase()} pour la couche extérieure`);
  if (shoes) parts.push(`et ${shoes.name.toLowerCase()} aux pieds`);
  if (accessory) parts.push(`rehaussé par ${accessory.name.toLowerCase()}`);

  let text = `${parts.join(', ')}. Vous obtenez ${scored.harmonyLabel}.`;
  const occasionLabel = labelOf(OCCASIONS, ctx.occasion);
  if (occasionLabel) text += ` Cette tenue convient pour : ${occasionLabel.toLowerCase()}.`;
  const seasonLabel = labelOf(SEASONS, ctx.season);
  if (seasonLabel && ctx.season !== 'toutes') text += ` Elle est adaptée à la saison : ${seasonLabel.toLowerCase()}.`;
  const favorite = items.find((g) => g.isFavorite);
  if (favorite) text += ` Vous avez marqué « ${favorite.name} » comme favori.`;
  const unworn = items.find((g) => g.wearCount === 0 && g !== favorite);
  if (unworn) text += ` « ${unworn.name} » n’a pas encore été porté : l’occasion de le remettre.`;
  return text;
}

export function toProposal(scored: ScoredOutfit, ctx: OutfitContext): OutfitProposal {
  const slots: Record<string, string> = {};
  for (const g of scored.items) slots[slotForCategory(g.category)] = g.id;
  return {
    title: buildTitle(scored.items),
    garmentIds: scored.items.map((g) => g.id),
    slots,
    explanation: buildExplanation(scored, ctx),
    score: Math.round(scored.score * 1000) / 1000,
    occasion: ctx.occasion ?? null,
    season: ctx.season ?? null,
  };
}

/** Génère jusqu'à `count` tenues distinctes à partir du dressing. */
export function generateOutfits(garments: GarmentLite[], ctx: OutfitContext, count = 3): OutfitProposal[] {
  const rng = mulberry32(ctx.seed ?? 1);
  const pool = garments.filter((g) => !ctx.exclude?.includes(g.id));
  const must = ctx.mustInclude ?? [];

  const bySlot = new Map<Slot, GarmentLite[]>();
  for (const g of pool) {
    const s = slotForCategory(g.category);
    const list = bySlot.get(s);
    if (list) list.push(g);
    else bySlot.set(s, [g]);
  }

  const indiv = new Map<string, number>();
  for (const g of pool) indiv.set(g.id, individualScore(g, ctx) + rng() * 0.05);

  const pick = (slot: Slot, n: number): GarmentLite[] =>
    (bySlot.get(slot) ?? [])
      .slice()
      .sort((a, b) => indiv.get(b.id)! - indiv.get(a.id)! || a.id.localeCompare(b.id))
      .slice(0, n);

  // Les vêtements imposés (mustInclude) sont toujours inclus dans les listes candidates.
  const withForced = (list: GarmentLite[], slot: Slot) => {
    const ids = new Set(list.map((g) => g.id));
    const extra = pool.filter((g) => must.includes(g.id) && slotForCategory(g.category) === slot && !ids.has(g.id));
    return [...extra, ...list];
  };
  const tops = withForced(pick('top', 14), 'top');
  const bottoms = withForced(pick('bottom', 14), 'bottom');
  const dresses = withForced(pick('dress', 8), 'dress');
  const shoes = withForced(pick('shoes', 8), 'shoes');
  const outers = withForced(pick('outerwear', 4), 'outerwear');
  const accessories = withForced(pick('accessory', 4), 'accessory');
  const needsOuter = ctx.season === 'hiver' || ctx.season === 'automne' || (ctx.temperatureC != null && ctx.temperatureC < 14);

  // Une tenue complète = robe OU (haut + bas), puis chaussures si le dressing en contient.
  const forced = pool.filter((g) => must.includes(g.id));
  const forcedSlot = (slot: Slot) => forced.filter((g) => slotForCategory(g.category) === slot);
  const forcedShoes = forcedSlot('shoes');
  const forcedOuter = forcedSlot('outerwear');
  const forcedAcc = forcedSlot('accessory');

  const bases: GarmentLite[][] = [];
  for (const d of dresses) {
    if (!forced.some((g) => slotForCategory(g.category) === 'dress' && g.id !== d.id)) bases.push([d]);
  }
  for (const t of tops) {
    for (const b of bottoms) {
      if (!forced.some((g) => slotForCategory(g.category) === 'top' && g.id !== t.id) && !forced.some((g) => slotForCategory(g.category) === 'bottom' && g.id !== b.id)) {
        bases.push([t, b]);
      }
    }
  }
  if (forced.some((g) => ['top', 'bottom', 'dress'].includes(slotForCategory(g.category)))) {
    // Les vêtements imposés doivent être dans la base : on ne garde que les bases qui les contiennent.
    const required = forced.filter((g) => ['top', 'bottom', 'dress'].includes(slotForCategory(g.category)));
    for (let i = bases.length - 1; i >= 0; i--) {
      if (!required.every((r) => bases[i]!.some((g) => g.id === r.id))) bases.splice(i, 1);
    }
  }

  const scored: ScoredOutfit[] = [];
  for (const base of bases) {
    let best: ScoredOutfit | null = null;
    const consider = (items: GarmentLite[]) => {
      const candidate = scoreOutfit(items, ctx);
      if (!best || candidate.score > best.score) best = candidate;
    };
    // Les chaussures sont ajoutées dès qu'il y en a : une tenue se porte avec des chaussures.
    const shoeChoices = forcedShoes.length ? forcedShoes : shoes;
    if (shoeChoices.length) for (const s of shoeChoices) consider([...base, s]);
    else consider(base);

    const current = () => best!.items;
    if ((needsOuter || forcedOuter.length) && !current().some((g) => slotForCategory(g.category) === 'outerwear')) {
      for (const o of forcedOuter.length ? forcedOuter : outers) consider([...current(), o]);
    }
    if (forcedAcc.length) {
      for (const a of forcedAcc) consider([...current(), a]);
    } else if (accessories.length && rng() < 0.5) {
      for (const a of accessories) consider([...current(), a]);
    }
    scored.push(best!);
  }

  scored.sort((a, b) => b.score - a.score || a.items[0]!.id.localeCompare(b.items[0]!.id));

  const selected: OutfitProposal[] = [];
  for (const s of scored) {
    if (selected.length >= count) break;
    const ids = s.items.map((g) => g.id);
    const tooSimilar =
      must.length === 0 &&
      selected.some((p) => p.garmentIds.filter((id) => ids.includes(id)).length > Math.floor(ids.length / 2));
    if (tooSimilar) continue;
    selected.push(toProposal(s, ctx));
  }
  return selected;
}

export interface ShoeSuggestion {
  garmentId: string;
  name: string;
  score: number;
  explanation: string;
}

/** Classe les chaussures compatibles avec un vêtement donné (question « quelles chaussures avec ce pantalon ? »). */
export function suggestShoesFor(target: GarmentLite, shoes: GarmentLite[], ctx: OutfitContext): ShoeSuggestion[] {
  return shoes
    .map((shoe) => {
      const harmony = harmonyScore([target.color, shoe.color]);
      const targetFormality = FORMALITY[target.category] ?? 2;
      const shoeFormality = FORMALITY[shoe.category] ?? 2;
      const formality = Math.max(0, 1 - Math.abs(targetFormality - shoeFormality) / 2.5);
      const season = seasonMatch(shoe, ctx.season);
      const pref = Math.min(1, individualScore(shoe, ctx) / 0.9);
      const score = 0.45 * harmony.score + 0.25 * formality + 0.15 * season + 0.15 * pref;
      const occasionLabel = labelOf(OCCASIONS, ctx.occasion);
      let explanation = `${shoe.name} : ${harmony.label} avec « ${target.name} ».`;
      if (occasionLabel) explanation += ` Adapté pour : ${occasionLabel.toLowerCase()}.`;
      if (shoe.isFavorite) explanation += ' Vous l’avez marqué comme favori.';
      return { garmentId: shoe.id, name: shoe.name, score: Math.round(score * 1000) / 1000, explanation };
    })
    .sort((a, b) => b.score - a.score || a.garmentId.localeCompare(b.garmentId));
}
