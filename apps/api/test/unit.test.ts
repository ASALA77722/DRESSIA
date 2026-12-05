import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { signedFileUrl, verifyFileSignature } from '../src/context';
import { decryptSecret, encryptSecret, hashPassword, verifyPassword } from '../src/lib/crypto';
import { validatePassword } from '../src/lib/password';
import { redactUrl } from '../src/lib/redact';
import { generateOutfits, harmonyScore, suggestShoesFor, type GarmentLite } from '../src/modules/outfits/rules';
import { detectColor, deltaE2000, hexToRgb, nearestColor, rgbToLab } from '../src/modules/wardrobe/color';

describe('couleurs', () => {
  it('convertit les couleurs et calcule ΔE', () => {
    expect(hexToRgb('#ffffff')).toEqual([255, 255, 255]);
    const black = rgbToLab(0, 0, 0);
    const white = rgbToLab(255, 255, 255);
    expect(deltaE2000(black, white)).toBeGreaterThan(80);
    expect(deltaE2000(black, black)).toBeCloseTo(0, 5);
    expect(nearestColor(rgbToLab(22, 22, 22)).def.slug).toBe('noir');
    expect(nearestColor(rgbToLab(27, 42, 74)).def.slug).toBe('bleu-marine');
  });

  it('détecte la couleur dominante d’un vêtement sur fond blanc', async () => {
    const garment = await sharp({
      create: { width: 80, height: 120, channels: 3, background: '#1B2A4A' },
    })
      .png()
      .toBuffer();
    const image = await sharp({ create: { width: 240, height: 320, channels: 3, background: '#ffffff' } })
      .composite([{ input: garment, left: 80, top: 100 }])
      .raw()
      .toBuffer({ resolveWithObject: true });
    const result = detectColor(new Uint8Array(image.data), image.info.width, image.info.height);
    expect(['bleu-marine', 'bleu', 'bleu-ciel']).toContain(result.color);
    expect(result.uniformBackground).toBe(true);
    expect(result.confidence).toBeGreaterThan(0.5);
  });
});

describe('composition de tenues (règles)', () => {
  const g = (id: string, name: string, category: string, color: string | null, extra: Partial<GarmentLite> = {}): GarmentLite => ({
    id,
    name,
    category,
    color,
    brand: null,
    season: null,
    occasions: [],
    isFavorite: false,
    wearCount: 0,
    ...extra,
  });
  const wardrobe = [
    g('1', 'T-shirt blanc', 't-shirts', 'blanc', { occasions: ['quotidien'] }),
    g('2', 'Chemise bleue', 'chemises', 'bleu', { occasions: ['travail'], isFavorite: true }),
    g('3', 'Pantalon noir', 'pantalons', 'noir', { occasions: ['travail', 'quotidien'] }),
    g('4', 'Jean brut', 'jeans', 'bleu-marine', { occasions: ['quotidien'] }),
    g('5', 'Baskets blanches', 'chaussures', 'blanc'),
    g('6', 'Robe rouge', 'robes', 'rouge', { occasions: ['soiree'] }),
  ];

  it('évalue l’harmonie des couleurs', () => {
    expect(harmonyScore(['noir', 'blanc']).score).toBeGreaterThan(0.85);
    expect(harmonyScore(['bleu', 'orange']).label).toContain('complémentaire');
    expect(harmonyScore(['rouge', 'vert']).label).toContain('contraste');
  });

  it('génère des tenues distinctes et explicables', () => {
    const proposals = generateOutfits(wardrobe, { occasion: 'travail', seed: 3 }, 3);
    expect(proposals.length).toBeGreaterThanOrEqual(2);
    for (const p of proposals) {
      expect(p.garmentIds.length).toBeGreaterThanOrEqual(2);
      expect(p.explanation.length).toBeGreaterThan(20);
      expect(p.garmentIds.every((id) => wardrobe.some((w) => w.id === id))).toBe(true);
    }
    expect(new Set(proposals.map((p) => p.garmentIds.join(','))).size).toBe(proposals.length);
  });

  it('respecte un vêtement imposé', () => {
    const proposals = generateOutfits(wardrobe, { mustInclude: ['4'], seed: 1 }, 2);
    expect(proposals.length).toBeGreaterThan(0);
    expect(proposals.every((p) => p.garmentIds.includes('4'))).toBe(true);
  });

  it('suggère des chaussures pour un vêtement', () => {
    const ranked = suggestShoesFor(wardrobe[2]!, wardrobe.filter((w) => w.category === 'chaussures'), { occasion: 'travail' });
    expect(ranked).toHaveLength(1);
    expect(ranked[0]!.explanation).toContain('Pantalon noir');
  });

  it('ne génère rien sans pièces compatibles', () => {
    expect(generateOutfits([wardrobe[0]!], {}, 3)).toHaveLength(0);
  });
});

describe('sécurité', () => {
  it('hache les mots de passe avec scrypt et les vérifie', async () => {
    const hash = await hashPassword('MotDePasse!Solide1', 4096);
    expect(hash.startsWith('scrypt$4096$')).toBe(true);
    expect(hash).not.toContain('MotDePasse');
    expect(await verifyPassword('MotDePasse!Solide1', hash)).toBe(true);
    expect(await verifyPassword('AutreMotDePasse', hash)).toBe(false);
  });

  it('chiffre les secrets et refuse un texte altéré', () => {
    const key = Buffer.alloc(32, 7);
    const enc = encryptSecret('cle-api-secrete', key);
    expect(enc).not.toContain('cle-api-secrete');
    expect(decryptSecret(enc, key)).toBe('cle-api-secrete');
    const tampered = `${enc.slice(0, -4)}AAAA`;
    expect(() => decryptSecret(tampered, key)).toThrow();
  });

  it('masque la signature d’une URL de fichier privé avant journalisation', () => {
    expect(redactUrl('/api/v1/files/abc?exp=1796413556&sig=nnZq2zh6G2JdeM64KtUXp7C2zWCrQXESBRK4uZLo9b4')).toBe('/api/v1/files/abc?exp=***&sig=***');
    expect(redactUrl('/api/v1/files/abc?sig=abc')).toBe('/api/v1/files/abc?sig=***');
    expect(redactUrl('/api/v1/tryon?limit=30')).toBe('/api/v1/tryon?limit=30');
    expect(redactUrl('/api/v1/health')).toBe('/api/v1/health');
  });

  it('valide la robustesse des mots de passe', () => {
    expect(validatePassword('court')).not.toBeNull();
    expect(validatePassword('password123')).not.toBeNull();
    expect(validatePassword('monemailsecret', 'monemail@exemple.fr')).not.toBeNull();
    expect(validatePassword('MotDePasse!Solide1', 'autre@exemple.fr')).toBeNull();
  });

  it('signe des URL de fichiers qui expirent', () => {
    const url = signedFileUrl('secret', 'file-1', 'user-1', 60);
    const params = new URL(url, 'http://x').searchParams;
    const exp = Number(params.get('exp'));
    const sig = params.get('sig')!;
    expect(verifyFileSignature('secret', 'file-1', 'user-1', exp, sig)).toBe(true);
    expect(verifyFileSignature('secret', 'file-1', 'user-2', exp, sig)).toBe(false);
    expect(verifyFileSignature('secret', 'file-1', 'user-1', exp - 120, sig)).toBe(false);
  });
});
