import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  colorPresence,
  crop,
  cropRgb,
  dominantLabColors,
  evaluateTryOn,
  garmentColors,
  laplacianVariance,
  ssim,
  toGray,
  toRgb,
} from '../src/modules/tryon/quality/metrics';
import { deltaE2000, rgbToLab } from '../src/modules/wardrobe/color';

const rect = (x: number, y: number, width: number, height: number, color: string) =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()
    .then((input) => ({ input, left: x, top: y }));

/** Personne de synthèse : fond gris, tête, torse, jambes. `torso` permet de simuler un vêtement. */
async function person(torso = '#F5F4F0'): Promise<Buffer> {
  return sharp({ create: { width: 384, height: 512, channels: 3, background: '#D0D0D0' } })
    .composite([await rect(150, 20, 84, 90, '#C68E6E'), await rect(120, 120, 144, 210, torso), await rect(130, 330, 124, 150, '#8A8A8A')])
    .jpeg({ quality: 95 })
    .toBuffer();
}

const solid = (color: string, width = 200, height = 200) =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .jpeg({ quality: 95 })
    .toBuffer();

describe('mesures de qualité d’un essayage', () => {
  it('compare deux images identiques et deux images différentes', async () => {
    const a = await toGray(await person());
    const b = await toGray(await person('#B0202A'));
    expect(ssim(a, a)).toBe(1);
    expect(ssim(a, b)).toBeLessThan(0.95);
    expect(ssim(a, b)).toBeGreaterThan(0.5);
    expect(() => ssim(a, crop(b, 0, 0, 0.5, 0.5))).toThrow();
  });

  it('reconnaît un changement de couleur du torse sans toucher à la tête ni au décor', async () => {
    const before = await person();
    const after = await person('#B0202A');
    const metrics = await evaluateTryOn({ person: before, result: after, garments: [await solid('#B0202A')] });
    expect(metrics.width).toBe(384);
    expect(metrics.height).toBe(512);
    expect(metrics.headSsim).toBeGreaterThan(0.97);
    expect(metrics.backgroundSsim).toBeGreaterThan(0.97);
    // Le rouge du vêtement apparaît dans le résultat alors qu'il était absent de la photo.
    expect(metrics.garmentColorGain[0]).toBeGreaterThan(0.1);
    expect(metrics.garmentColorGainMax).toBe(metrics.garmentColorGain[0]);
  });

  it('ne compte aucun gain lorsque le résultat est identique à la photo', async () => {
    const photo = await person();
    const metrics = await evaluateTryOn({ person: photo, result: photo, garments: [await solid('#B0202A')] });
    expect(metrics.garmentColorGain[0]).toBe(0);
    expect(metrics.headSsim).toBe(1);
  });

  it('détecte une image floue', async () => {
    const photo = await person();
    const blurred = await sharp(photo).blur(6).jpeg({ quality: 95 }).toBuffer();
    const metrics = await evaluateTryOn({ person: photo, result: blurred, garments: [] });
    expect(metrics.sharpnessRatio).toBeLessThan(0.3);
    expect(metrics.sharpness).toBeLessThan(laplacianVariance(await toGray(photo)));
  });

  it('extrait les couleurs dominantes d’un vêtement', async () => {
    const half = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#B0202A' } })
      .composite([await rect(50, 0, 50, 100, '#1B2A4A')])
      .jpeg({ quality: 95 })
      .toBuffer();
    const colors = dominantLabColors(await toRgb(half, 100, 100), 2);
    expect(colors).toHaveLength(2);
    expect(colors.map((c) => c.share)).toEqual([0.5, 0.5]);
    expect(colors.every((c) => c.lab.length === 3)).toBe(true);
    // Le rouge est plus lumineux que le bleu marine : les deux centres sont bien distincts.
    expect(Math.abs(colors[0]!.lab[0] - colors[1]!.lab[0])).toBeGreaterThan(20);
    const red = rgbToLab(0xb0, 0x20, 0x2a);
    const navy = rgbToLab(0x1b, 0x2a, 0x4a);
    expect(red[0]).toBeGreaterThan(navy[0]);
    const redImage = await toRgb(await solid('#B0202A'), 50, 50);
    const navyImage = await toRgb(await solid('#1B2A4A'), 50, 50);
    expect(colors.some((c) => colorPresence(redImage, [c.lab]) === 1)).toBe(true);
    expect(colors.some((c) => colorPresence(navyImage, [c.lab]) === 1)).toBe(true);

    const garment = await garmentColors(await solid('#1B2A4A', 300, 400));
    expect(garment.length).toBeGreaterThan(0);
    const presence = colorPresence(await toRgb(await solid('#1B2A4A'), 60, 60), garment);
    expect(presence).toBe(1);
    expect(colorPresence(await toRgb(await solid('#F0C419'), 60, 60), garment)).toBe(0);
  });

  it('extrait les couleurs d’un vêtement sans celles du fond', async () => {
    // Vêtement posé sur un fond beige : le beige du cadre extérieur ne doit pas être pris pour une couleur de la pièce.
    const onBackground = async (colors: string[]): Promise<Buffer> =>
      sharp({ create: { width: 300, height: 400, channels: 3, background: '#E8DCC8' } })
        .composite(await Promise.all(colors.map((color, i) => rect(75 + i * 75, 60, 75, 280, color))))
        .jpeg({ quality: 95 })
        .toBuffer();
    const beige = rgbToLab(0xe8, 0xdc, 0xc8);

    const single = await garmentColors(await onBackground(['#1B2A4A']));
    expect(single.length).toBeGreaterThan(0);
    expect(single.every((c) => deltaE2000(c, beige) > 20)).toBe(true);
    expect(colorPresence(await toRgb(await solid('#1B2A4A'), 60, 60), single)).toBe(1);

    const two = await garmentColors(await onBackground(['#1B2A4A', '#B0202A']));
    expect(two).toHaveLength(2);
    expect(two.every((c) => deltaE2000(c, beige) > 20)).toBe(true);
  });

  it('découpe une région sans mélanger les canaux', async () => {
    const img = await toRgb(await person('#B0202A'), 384, 512);
    const torso = cropRgb(img, 0.35, 0.3, 0.65, 0.5);
    expect(torso.width).toBeGreaterThan(0);
    expect(torso.height).toBeGreaterThan(0);
    // Le centre du torse est rouge : le canal rouge domine nettement le bleu.
    const i = Math.floor(torso.data.length / 2 / 3) * 3;
    expect(torso.data[i]!).toBeGreaterThan(torso.data[i + 2]! + 60);
    const gray = await toGray(await person());
    expect(crop(gray, 0, 0, 1, 1).data.length).toBe(gray.width * gray.height);
    expect(crop(gray, 0, 0, 0.5, 0.5).data.length).toBe(Math.floor(gray.width / 2) * Math.floor(gray.height / 2));
  });
});
