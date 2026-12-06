import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { categoryBySlug, colorBySlug } from '../src/modules/wardrobe/catalog';

const fixturesDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../tools/quality/fixtures');

interface Manifest {
  version: number;
  seed: number;
  persons: Array<{ id: string; file: string }>;
  garments: Array<{ id: string; file: string; name: string; category: string; color?: string }>;
  cases: Array<{ id: string; person: string; garments: string[]; verifie: string }>;
  garmentSource: { license: string; url: string };
}

const manifest = JSON.parse(readFileSync(join(fixturesDir, 'manifest.json'), 'utf8')) as Manifest;

describe('jeu d’essai de qualité (tools/quality/fixtures)', () => {
  it('référence des fichiers existants, des catégories et des couleurs du catalogue', () => {
    expect(manifest.version).toBe(1);
    expect(manifest.seed).toBe(42);
    expect(manifest.persons).toHaveLength(5);
    expect(manifest.garments).toHaveLength(12);
    expect(manifest.cases).toHaveLength(10);
    expect(manifest.garmentSource.license).toBe('CC0-1.0');

    for (const person of manifest.persons) expect(existsSync(join(fixturesDir, person.file)), person.file).toBe(true);
    for (const garment of manifest.garments) {
      expect(existsSync(join(fixturesDir, garment.file)), garment.file).toBe(true);
      // Une catégorie ou une couleur inconnue serait refusée par l'API à la création du vêtement.
      expect(categoryBySlug(garment.category), garment.category).toBeDefined();
      if (garment.color) expect(colorBySlug(garment.color), garment.color).toBeDefined();
    }
    for (const c of manifest.cases) {
      expect(manifest.persons.some((p) => p.id === c.person), c.person).toBe(true);
      for (const id of c.garments) expect(manifest.garments.some((g) => g.id === id), id).toBe(true);
      expect(c.verifie.length).toBeGreaterThan(0);
    }
    // Chaque personne et chaque vêtement sert au moins une fois.
    for (const person of manifest.persons) expect(manifest.cases.some((c) => c.person === person.id), person.id).toBe(true);
    for (const garment of manifest.garments) expect(manifest.cases.some((c) => c.garments.includes(garment.id)), garment.id).toBe(true);
  });

  it('ne contient que des images lisibles, cadrées en portrait et légères', async () => {
    let bytes = 0;
    for (const file of [...manifest.persons, ...manifest.garments].map((f) => f.file)) {
      const path = join(fixturesDir, file);
      bytes += statSync(path).size;
      const meta = await sharp(path).metadata();
      const width = meta.width ?? 0;
      const height = meta.height ?? 0;
      expect(meta.format, file).toBe('jpeg');
      expect(width, file).toBeGreaterThan(0);
      expect(height, file).toBeGreaterThan(0);
      if (file.startsWith('persons/')) {
        // Photo de personne en pied : portrait, 1 152 px de haut au plus.
        expect(height, file).toBeGreaterThan(width);
        expect(height, file).toBeLessThanOrEqual(1152);
      } else {
        expect(Math.max(width, height), file).toBeLessThanOrEqual(600);
      }
    }
    // Le jeu d'essai est versionné : il doit rester petit.
    expect(bytes).toBeLessThan(1.5 * 1024 * 1024);
    // Aucun fichier inattendu dans les dossiers.
    const persons = readdirSync(join(fixturesDir, 'persons')).sort();
    const garments = readdirSync(join(fixturesDir, 'garments')).sort();
    expect(persons).toEqual(manifest.persons.map((p) => p.file.split('/').pop()!).sort());
    expect(garments).toEqual(manifest.garments.map((g) => g.file.split('/').pop()!).sort());
  });
});
