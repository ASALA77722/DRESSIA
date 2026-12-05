import { COLORS, SPECIAL_COLORS, type ColorDef } from './catalog';

/**
 * Détection de couleur par vision classique (aucune IA, aucun coût) :
 * 1. estimation du fond à partir des bordures de l'image ;
 * 2. regroupement (k-means) des pixels du vêtement dans l'espace Lab ;
 * 3. rattachement de la couleur dominante à la palette de référence (ΔE CIEDE2000).
 */

export interface ColorDetection {
  color: string;
  label: string;
  hex: string;
  confidence: number;
  palette: Array<{ color: string; hex: string; share: number }>;
  uniformBackground: boolean;
}

type Lab = [number, number, number];

// ------------------------------------------------------------------ conversions
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  return Math.max(0, Math.min(255, Math.round(c * 255)));
}

export function rgbToLab(r: number, g: number, b: number): Lab {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb(lab: Lab): [number, number, number] {
  const [L, a, b] = lab;
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const finv = (t: number) => {
    const t3 = t * t * t;
    return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
  };
  const x = finv(fx) * 0.95047;
  const y = finv(fy);
  const z = finv(fz) * 1.08883;
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  return [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)];
}

/** Distance colorimétrique CIEDE2000. */
export function deltaE2000(l1: Lab, l2: Lab): number {
  const [L1, a1, b1] = l1;
  const [L2, a2, b2] = l2;
  const avgL = (L1 + L2) / 2;
  const C1 = Math.hypot(a1, b1);
  const C2 = Math.hypot(a2, b2);
  const avgC = (C1 + C2) / 2;
  const g = 0.5 * (1 - Math.sqrt(Math.pow(avgC, 7) / (Math.pow(avgC, 7) + Math.pow(25, 7))));
  const a1p = (1 + g) * a1;
  const a2p = (1 + g) * a2;
  const C1p = Math.hypot(a1p, b1);
  const C2p = Math.hypot(a2p, b2);
  const avgCp = (C1p + C2p) / 2;
  const h1p = C1p === 0 ? 0 : ((Math.atan2(b1, a1p) * 180) / Math.PI + 360) % 360;
  const h2p = C2p === 0 ? 0 : ((Math.atan2(b2, a2p) * 180) / Math.PI + 360) % 360;
  const dLp = L2 - L1;
  const dCp = C2p - C1p;
  let dhp = 0;
  if (C1p * C2p !== 0) {
    if (Math.abs(h2p - h1p) <= 180) dhp = h2p - h1p;
    else if (h2p - h1p > 180) dhp = h2p - h1p - 360;
    else dhp = h2p - h1p + 360;
  }
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin(((dhp / 2) * Math.PI) / 180);
  let avgHp = h1p + h2p;
  if (C1p * C2p !== 0) {
    if (Math.abs(h1p - h2p) <= 180) avgHp = (h1p + h2p) / 2;
    else if (h1p + h2p < 360) avgHp = (h1p + h2p + 360) / 2;
    else avgHp = (h1p + h2p - 360) / 2;
  }
  const T =
    1 -
    0.17 * Math.cos(((avgHp - 30) * Math.PI) / 180) +
    0.24 * Math.cos(((2 * avgHp) * Math.PI) / 180) +
    0.32 * Math.cos(((3 * avgHp + 6) * Math.PI) / 180) -
    0.2 * Math.cos(((4 * avgHp - 63) * Math.PI) / 180);
  const dTheta = 30 * Math.exp(-Math.pow((avgHp - 275) / 25, 2));
  const Rc = 2 * Math.sqrt(Math.pow(avgCp, 7) / (Math.pow(avgCp, 7) + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(avgL - 50, 2)) / Math.sqrt(20 + Math.pow(avgL - 50, 2));
  const Sc = 1 + 0.045 * avgCp;
  const Sh = 1 + 0.015 * avgCp * T;
  const Rt = -Math.sin(((2 * dTheta) * Math.PI) / 180) * Rc;
  return Math.sqrt(
    Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2) + Rt * (dCp / Sc) * (dHp / Sh)
  );
}

const PALETTE_LAB = new Map<string, Lab>();
for (const c of COLORS) {
  PALETTE_LAB.set(c.slug, rgbToLab(...hexToRgb(c.hex)));
}

export function nearestColor(lab: Lab): { def: ColorDef; distance: number } {
  let best = COLORS[0]!;
  let bestD = Number.POSITIVE_INFINITY;
  for (const c of COLORS) {
    const d = deltaE2000(lab, PALETTE_LAB.get(c.slug)!);
    if (d < bestD) {
      bestD = d;
      best = c;
    }
  }
  return { def: best, distance: bestD };
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

// ------------------------------------------------------------------ détection
interface Cluster {
  lab: Lab;
  count: number;
}

function kmeans(pixels: Float32Array, k: number, iterations = 12): Cluster[] {
  const n = pixels.length / 3;
  if (n === 0) return [];
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => pixels[a * 3]! - pixels[b * 3]!);
  const centers: Lab[] = [];
  for (let i = 0; i < k; i++) {
    const idx = order[Math.min(n - 1, Math.floor(((i + 0.5) / k) * n))]!;
    centers.push([pixels[idx * 3]!, pixels[idx * 3 + 1]!, pixels[idx * 3 + 2]!]);
  }
  const assign = new Uint8Array(n);
  for (let it = 0; it < iterations; it++) {
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c++) {
        const dl = pixels[i * 3]! - centers[c]![0];
        const da = pixels[i * 3 + 1]! - centers[c]![1];
        const db = pixels[i * 3 + 2]! - centers[c]![2];
        const d = dl * dl + da * da + db * db;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
    }
    const sums = new Float64Array(k * 3);
    const counts = new Uint32Array(k);
    for (let i = 0; i < n; i++) {
      const c = assign[i]!;
      sums[c * 3]! += pixels[i * 3]!;
      sums[c * 3 + 1]! += pixels[i * 3 + 1]!;
      sums[c * 3 + 2]! += pixels[i * 3 + 2]!;
      counts[c]!++;
    }
    for (let c = 0; c < k; c++) {
      if (counts[c]! > 0) {
        centers[c] = [sums[c * 3]! / counts[c]!, sums[c * 3 + 1]! / counts[c]!, sums[c * 3 + 2]! / counts[c]!];
      }
    }
  }
  const counts = new Uint32Array(k);
  for (let i = 0; i < n; i++) counts[assign[i]!]!++;
  return centers
    .map((lab, c) => ({ lab, count: counts[c]! }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);
}

/**
 * @param rgb pixels RGB bruts (3 octets par pixel), par exemple 96×96
 */
export function detectColor(rgb: Uint8Array, width: number, height: number): ColorDetection {
  const total = width * height;
  const labs = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    const [L, a, b] = rgbToLab(rgb[i * 3]!, rgb[i * 3 + 1]!, rgb[i * 3 + 2]!);
    labs[i * 3] = L;
    labs[i * 3 + 1] = a;
    labs[i * 3 + 2] = b;
  }

  // 1. Fond estimé sur les bordures
  const bw = Math.max(2, Math.round(width * 0.06));
  const bh = Math.max(2, Math.round(height * 0.06));
  const border: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x < bw || x >= width - bw || y < bh || y >= height - bh) border.push(y * width + x);
    }
  }
  let mL = 0;
  let mA = 0;
  let mB = 0;
  for (const i of border) {
    mL += labs[i * 3]!;
    mA += labs[i * 3 + 1]!;
    mB += labs[i * 3 + 2]!;
  }
  mL /= border.length;
  mA /= border.length;
  mB /= border.length;
  const bg: Lab = [mL, mA, mB];
  const borderDist = border.map((i) => deltaE2000([labs[i * 3]!, labs[i * 3 + 1]!, labs[i * 3 + 2]!], bg)).sort((a, b) => a - b);
  const p80 = borderDist[Math.floor(borderDist.length * 0.8)] ?? 0;
  const uniformBackground = p80 < 14;
  const threshold = Math.max(16, p80 * 2.5);

  // 2. Pixels du vêtement
  const fg: number[] = [];
  if (uniformBackground) {
    for (let i = 0; i < total; i++) {
      const d = deltaE2000([labs[i * 3]!, labs[i * 3 + 1]!, labs[i * 3 + 2]!], bg);
      if (d > threshold) fg.push(i);
    }
  }
  let useCenterFallback = !uniformBackground || fg.length < total * 0.1;
  if (!useCenterFallback && fg.length > total * 0.96) useCenterFallback = true;
  if (useCenterFallback) {
    fg.length = 0;
    const cx = (width - 1) / 2;
    const cy = (height - 1) / 2;
    const rx = width * 0.42;
    const ry = height * 0.46;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const dx = (x - cx) / rx;
        const dy = (y - cy) / ry;
        if (dx * dx + dy * dy <= 1) fg.push(y * width + x);
      }
    }
  }

  const pixels = new Float32Array(fg.length * 3);
  fg.forEach((idx, j) => {
    pixels[j * 3] = labs[idx * 3]!;
    pixels[j * 3 + 1] = labs[idx * 3 + 1]!;
    pixels[j * 3 + 2] = labs[idx * 3 + 2]!;
  });

  // 3. Regroupement puis fusion des couleurs proches
  let clusters = kmeans(pixels, 4);
  const merged: Cluster[] = [];
  for (const c of clusters) {
    const near = merged.find((m) => deltaE2000(m.lab, c.lab) < 12);
    if (near) {
      const totalCount = near.count + c.count;
      near.lab = [
        (near.lab[0] * near.count + c.lab[0] * c.count) / totalCount,
        (near.lab[1] * near.count + c.lab[1] * c.count) / totalCount,
        (near.lab[2] * near.count + c.lab[2] * c.count) / totalCount,
      ];
      near.count = totalCount;
    } else {
      merged.push({ ...c });
    }
  }
  clusters = merged.sort((a, b) => b.count - a.count);
  const sum = clusters.reduce((acc, c) => acc + c.count, 0) || 1;

  const palette = clusters.slice(0, 3).map((c) => {
    const near = nearestColor(c.lab);
    const [r, g, b] = labToRgb(c.lab);
    return { color: near.def.slug, hex: rgbToHex(r, g, b), share: c.count / sum };
  });

  const top = clusters[0];
  if (!top) {
    const def = COLORS[1]!;
    return { color: def.slug, label: def.label, hex: def.hex, confidence: 0, palette: [], uniformBackground };
  }
  const second = clusters[1];
  const topShare = top.count / sum;
  const multi =
    !!second && second.count / sum >= 0.22 && deltaE2000(top.lab, second.lab) >= 28 && topShare < 0.62;

  if (multi) {
    const special = SPECIAL_COLORS[0]!;
    const confidence = Math.min(0.95, 0.55 + 0.4 * (topShare + (second!.count / sum)));
    return { color: special.slug, label: special.label, hex: palette[0]?.hex ?? special.hex, confidence, palette, uniformBackground };
  }

  const near = nearestColor(top.lab);
  const [r, g, b] = labToRgb(top.lab);
  const closeness = Math.max(0.35, 1 - near.distance / 45);
  const confidence = Math.max(0.2, Math.min(0.99, (0.35 + 0.65 * topShare) * closeness));
  return { color: near.def.slug, label: near.def.label, hex: rgbToHex(r, g, b), confidence, palette, uniformBackground };
}
