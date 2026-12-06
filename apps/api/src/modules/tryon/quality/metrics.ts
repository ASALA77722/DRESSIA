import sharp from 'sharp';
import { deltaE2000, rgbToLab } from '../../wardrobe/color';

/**
 * Mesures objectives de qualité d'un essayage, calculées hors ligne (aucun appel à un fournisseur).
 *
 * Ces mesures sont des repères : elles complètent la notation humaine (voir tools/quality/README.md)
 * et ne la remplacent pas. En particulier, un gain de couleur nul ne prouve pas un échec lorsque le
 * vêtement est de la même couleur que celui déjà porté sur la photo.
 */

type Lab = [number, number, number];

export interface GrayImage {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface RgbImage extends GrayImage {
  channels: 3;
}

/** Mesures calculées pour un essayage. */
export interface QualityMetrics {
  width: number;
  height: number;
  /** Netteté de l'image générée (variance du laplacien). */
  sharpness: number;
  /** Netteté de l'image générée rapportée à celle de la photo (1 = même netteté). */
  sharpnessRatio: number;
  /** Ressemblance de la tête entre la photo et le résultat (SSIM, 1 = identique). */
  headSsim: number;
  /** Ressemblance du décor (bandes latérales) entre la photo et le résultat (SSIM, 1 = identique). */
  backgroundSsim: number;
  /** Gain de présence de la couleur de chaque vêtement entre la photo et le résultat. */
  garmentColorGain: number[];
  garmentColorGainMax: number;
}

/** Format commun de comparaison : 384 × 512, recadrage centré en largeur et calé sur le haut (la tête). */
export const COMPARE_WIDTH = 384;
export const COMPARE_HEIGHT = 512;

export async function toGray(buffer: Buffer, width = COMPARE_WIDTH, height = COMPARE_HEIGHT): Promise<GrayImage> {
  const { data, info } = await sharp(buffer)
    .rotate()
    .resize(width, height, { fit: 'cover', position: 'top' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

export async function toRgb(buffer: Buffer, width: number, height: number, fit: 'cover' | 'inside' = 'cover'): Promise<RgbImage> {
  const { data, info } = await sharp(buffer)
    .rotate()
    .resize(width, height, { fit, position: 'top' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8Array(data.buffer, data.byteOffset, data.length),
    width: info.width,
    height: info.height,
    channels: 3,
  };
}

/** Découpe une région rectangulaire exprimée en fractions (0 à 1) de l'image. */
export function crop(img: GrayImage, x0: number, y0: number, x1: number, y1: number): GrayImage {
  const left = Math.max(0, Math.floor(x0 * img.width));
  const top = Math.max(0, Math.floor(y0 * img.height));
  const right = Math.min(img.width, Math.max(left + 1, Math.ceil(x1 * img.width)));
  const bottom = Math.min(img.height, Math.max(top + 1, Math.ceil(y1 * img.height)));
  const width = right - left;
  const height = bottom - top;
  const data = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const start = (top + y) * img.width + left;
    data.set(img.data.subarray(start, start + width), y * width);
  }
  return { data, width, height };
}

/** Découpe une région rectangulaire d'une image en couleur (trois octets par pixel). */
export function cropRgb(img: RgbImage, x0: number, y0: number, x1: number, y1: number): RgbImage {
  const left = Math.max(0, Math.floor(x0 * img.width));
  const top = Math.max(0, Math.floor(y0 * img.height));
  const right = Math.min(img.width, Math.max(left + 1, Math.ceil(x1 * img.width)));
  const bottom = Math.min(img.height, Math.max(top + 1, Math.ceil(y1 * img.height)));
  const width = right - left;
  const height = bottom - top;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = ((top + y) * img.width + left + x) * 3;
      const to = (y * width + x) * 3;
      data[to] = img.data[from]!;
      data[to + 1] = img.data[from + 1]!;
      data[to + 2] = img.data[from + 2]!;
    }
  }
  return { data, width, height, channels: 3 };
}

/** Région de la tête dans le format commun (384 × 512) : x 25–75 %, y 2–22 %. */
export function headRegion(img: GrayImage): GrayImage {
  return crop(img, 0.25, 0.02, 0.75, 0.22);
}

/** Décor : bandes latérales gauche et droite (x 0–10 % et 90–100 %, y 25–90 %), réunies en une seule image. */
export function backgroundRegion(img: GrayImage): GrayImage {
  const left = crop(img, 0, 0.25, 0.1, 0.9);
  const right = crop(img, 0.9, 0.25, 1, 0.9);
  const data = new Uint8Array(left.data.length + right.data.length);
  data.set(left.data, 0);
  data.set(right.data, left.data.length);
  return { data, width: left.width + right.width, height: left.height };
}

/** Variante du laplacien : mesure de netteté (plus la valeur est élevée, plus l'image est nette). */
export function laplacianVariance(img: GrayImage): number {
  const { data, width, height } = img;
  if (width < 3 || height < 3) return 0;
  const w = width - 2;
  const h = height - 2;
  const lap = new Float32Array(w * h);
  let sum = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const v = 4 * data[i]! - data[i - 1]! - data[i + 1]! - data[i - width]! - data[i + width]!;
      lap[(y - 1) * w + (x - 1)] = v;
      sum += v;
    }
  }
  const mean = sum / lap.length;
  let variance = 0;
  for (const v of lap) variance += (v - mean) ** 2;
  return variance / lap.length;
}

/** SSIM moyen par blocs de 8 × 8 pixels (1 = images identiques, 0 = sans rapport). */
export function ssim(a: GrayImage, b: GrayImage): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error('Les deux images doivent avoir les mêmes dimensions.');
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;
  const win = 8;
  let total = 0;
  let count = 0;
  for (let y = 0; y + win <= a.height; y += win) {
    for (let x = 0; x + win <= a.width; x += win) {
      let sa = 0;
      let sb = 0;
      let saa = 0;
      let sbb = 0;
      let sab = 0;
      for (let j = 0; j < win; j++) {
        for (let i = 0; i < win; i++) {
          const va = a.data[(y + j) * a.width + x + i]!;
          const vb = b.data[(y + j) * b.width + x + i]!;
          sa += va;
          sb += vb;
          saa += va * va;
          sbb += vb * vb;
          sab += va * vb;
        }
      }
      const n = win * win;
      const ma = sa / n;
      const mb = sb / n;
      const va = saa / n - ma * ma;
      const vb = sbb / n - mb * mb;
      const cov = sab / n - ma * mb;
      total += ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      count += 1;
    }
  }
  return count ? total / count : 0;
}

function labPixels(img: RgbImage): Lab[] {
  const pixels: Lab[] = [];
  for (let i = 0; i + 2 < img.data.length; i += img.channels) {
    pixels.push(rgbToLab(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!));
  }
  return pixels;
}

/**
 * Regroupement k-means déterministe dans l'espace Lab, trié par part de pixels.
 * L'initialisation est fixe (pixels répartis selon la luminosité) : deux exécutions donnent le même résultat.
 */
export function kmeansLab(pixels: Lab[], k: number): Array<{ lab: Lab; share: number }> {
  if (!pixels.length) return [];
  const sorted = [...pixels].sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2]);
  const centers: Lab[] = [];
  for (let i = 0; i < k; i++) centers.push([...sorted[Math.min(sorted.length - 1, Math.floor(((i + 0.5) * sorted.length) / k))]!] as Lab);

  const assign = new Uint8Array(pixels.length);
  for (let iteration = 0; iteration < 10; iteration++) {
    const sums = Array.from({ length: k }, () => [0, 0, 0, 0]);
    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i]!;
      let best = 0;
      let bestDistance = Infinity;
      for (let c = 0; c < k; c++) {
        const q = centers[c]!;
        const d = (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;
        if (d < bestDistance) {
          bestDistance = d;
          best = c;
        }
      }
      assign[i] = best;
      const s = sums[best]!;
      s[0]! += p[0];
      s[1]! += p[1];
      s[2]! += p[2];
      s[3]! += 1;
    }
    for (let c = 0; c < k; c++) {
      const s = sums[c]!;
      if (s[3]! > 0) centers[c] = [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!];
    }
  }
  const counts = new Array<number>(k).fill(0);
  for (const a of assign) counts[a]! += 1;
  return centers
    .map((lab, c) => ({ lab, share: counts[c]! / pixels.length }))
    .filter((c) => c.share > 0)
    .sort((a, b) => b.share - a.share);
}

/** Couleurs dominantes d'une image, triées par part de pixels. */
export function dominantLabColors(img: RgbImage, k = 4): Array<{ lab: Lab; share: number }> {
  return kmeansLab(labPixels(img), k);
}

/** Part des pixels dont la couleur est proche (ΔE CIEDE2000 ≤ 12) d'au moins une des couleurs données. */
export function colorPresence(img: RgbImage, colors: Lab[], tolerance = 12): number {
  if (!colors.length) return 0;
  let count = 0;
  let total = 0;
  for (let i = 0; i + 2 < img.data.length; i += 3) {
    const lab = rgbToLab(img.data[i]!, img.data[i + 1]!, img.data[i + 2]!);
    total += 1;
    if (colors.some((c) => deltaE2000(lab, c) <= tolerance)) count += 1;
  }
  return total ? count / total : 0;
}

/** Pixels du cadre extérieur de l'image (8 % de chaque côté), là où se trouve en général le fond. */
function borderPixels(img: RgbImage): Lab[] {
  const band = Math.max(1, Math.round(Math.min(img.width, img.height) * 0.08));
  const bx = band / img.width;
  const by = band / img.height;
  return [
    ...labPixels(cropRgb(img, 0, 0, 1, by)),
    ...labPixels(cropRgb(img, 0, 1 - by, 1, 1)),
    ...labPixels(cropRgb(img, 0, 0, bx, 1)),
    ...labPixels(cropRgb(img, 1 - bx, 0, 1, 1)),
  ];
}

/**
 * Marque les pixels du fond (1) : ceux qui sont reliés au cadre extérieur et dont la couleur est proche
 * d'une des couleurs principales du cadre. Une pièce qui remplit toute l'image a la même couleur que
 * le cadre : tout est alors marqué, et l'appelant conserve les couleurs du centre.
 */
function backgroundMask(img: RgbImage, labs: Lab[], seeds: Lab[], tolerance = 10): Uint8Array {
  const { width, height } = img;
  const mask = new Uint8Array(width * height);
  if (!seeds.length) return mask;
  const colored = new Uint8Array(width * height);
  for (let i = 0; i < labs.length; i++) colored[i] = seeds.some((seed) => deltaE2000(labs[i]!, seed) <= tolerance) ? 1 : 0;

  const queue: number[] = [];
  const mark = (i: number): void => {
    if (colored[i] && !mask[i]) {
      mask[i] = 1;
      queue.push(i);
    }
  };
  // Départ : tous les pixels du cadre qui ont la couleur du fond.
  for (let x = 0; x < width; x++) {
    mark(x);
    mark((height - 1) * width + x);
  }
  for (let y = 1; y < height - 1; y++) {
    mark(y * width);
    mark(y * width + width - 1);
  }
  // Propagation de proche en proche : un pixel du fond n'est marqué que s'il touche un pixel déjà marqué.
  while (queue.length) {
    const i = queue.pop()!;
    const x = i % width;
    const y = (i - x) / width;
    if (x > 0) mark(i - 1);
    if (x < width - 1) mark(i + 1);
    if (y > 0) mark(i - width);
    if (y < height - 1) mark(i + width);
  }
  return mask;
}

/** Fusionne les centres de couleur trop proches (ΔE ≤ 8) : deux centres voisins désignent la même couleur. */
function mergeSimilar(colors: Array<{ lab: Lab; share: number }>): Array<{ lab: Lab; share: number }> {
  const merged: Array<{ lab: Lab; share: number }> = [];
  for (const color of colors) {
    const same = merged.find((m) => deltaE2000(m.lab, color.lab) <= 8);
    if (same) same.share += color.share;
    else merged.push({ ...color });
  }
  return merged;
}

/**
 * Couleurs principales d'un vêtement : centre de l'image (la pièce occupe en général le centre du cliché),
 * sans les pixels du fond, c'est-à-dire ceux qui sont reliés au cadre extérieur et de la même couleur
 * que lui. Si la pièce remplit toute l'image, ou si elle est de la même couleur que le fond, il ne reste
 * plus assez de pixels : les couleurs du centre sont alors conservées telles quelles.
 */
export async function garmentColors(buffer: Buffer, k = 4): Promise<Lab[]> {
  const img = await toRgb(buffer, 96, 96, 'inside');
  const labs = labPixels(img);
  const seeds = kmeansLab(borderPixels(img), 3)
    .filter((c) => c.share >= 0.3)
    .map((c) => c.lab);
  const mask = backgroundMask(img, labs, seeds);

  const center: Lab[] = [];
  const foreground: Lab[] = [];
  for (let y = Math.floor(img.height * 0.2); y < Math.ceil(img.height * 0.8); y++) {
    for (let x = Math.floor(img.width * 0.2); x < Math.ceil(img.width * 0.8); x++) {
      const i = y * img.width + x;
      center.push(labs[i]!);
      if (!mask[i]) foreground.push(labs[i]!);
    }
  }
  const pixels = foreground.length >= center.length * 0.3 ? foreground : center;
  return mergeSimilar(kmeansLab(pixels, k)).filter((c) => c.share >= 0.1).map((c) => c.lab);
}

/** Calcule les mesures d'un essayage : photo de personne, image générée, photos des vêtements. */
export async function evaluateTryOn(input: { person: Buffer; result: Buffer; garments: Buffer[] }): Promise<QualityMetrics> {
  const meta = await sharp(input.result).rotate().metadata();
  const personGray = await toGray(input.person);
  const resultGray = await toGray(input.result);
  const personRgb = await toRgb(input.person, 192, 256);
  const resultRgb = await toRgb(input.result, 192, 256);
  const sharpness = laplacianVariance(resultGray);
  const personSharpness = laplacianVariance(personGray);

  const gains: number[] = [];
  for (const garment of input.garments) {
    const colors = await garmentColors(garment);
    let gain = 0;
    for (const color of colors) {
      const after = colorPresence(resultRgb, [color]);
      const before = colorPresence(personRgb, [color]);
      gain += Math.max(0, after - before);
    }
    gains.push(Math.round(gain * 1000) / 1000);
  }

  const round = (v: number): number => Math.round(v * 1000) / 1000;
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    sharpness: round(sharpness),
    sharpnessRatio: personSharpness > 0 ? round(sharpness / personSharpness) : 0,
    headSsim: round(ssim(headRegion(personGray), headRegion(resultGray))),
    backgroundSsim: round(ssim(backgroundRegion(personGray), backgroundRegion(resultGray))),
    garmentColorGain: gains,
    garmentColorGainMax: gains.length ? Math.max(...gains) : 0,
  };
}
