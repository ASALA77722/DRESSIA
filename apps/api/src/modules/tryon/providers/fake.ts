import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { ProviderError } from '../../../lib/errors';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

export const FAKE_PROVIDER_ID = 'fake';
export const FAKE_MODEL = 'fake-local';

/**
 * Le faux fournisseur n'est disponible que si le serveur l'autorise explicitement
 * (`TRYON_FAKE_PROVIDER=1`, jamais en production). Il ne fait aucun appel réseau et ne coûte rien.
 */
export function fakeProviderAvailable(config: { allowFakeTryOn?: boolean; isProduction?: boolean }): boolean {
  return config.allowFakeTryOn === true && config.isProduction !== true;
}

/** Bandeau apposé sur chaque image produite : un résultat simulé ne doit jamais être confondu avec un vrai. */
export const FAKE_WATERMARK = 'ESSAI SIMULÉ — AUCUN APPEL EXTERNE';
/** Mention principale, en grands caractères : elle doit rester lisible même en vignette (accueil, comparaison). */
export const FAKE_WATERMARK_TITLE = 'ESSAI SIMULÉ';
export const FAKE_WATERMARK_DETAIL = 'AUCUN APPEL EXTERNE';

/**
 * Bandeau SVG à deux lignes. La première ligne est la plus grande possible dans la bande, afin de rester
 * lisible dans une vignette de 132 points de large ; la seconde précise qu'aucun appel externe n'a eu lieu.
 */
export function fakeWatermarkSvg(width: number, height: number): string {
  const band = Math.min(height, Math.max(36, Math.round(height * 0.14)));
  const titleSize = Math.max(8, Math.min(Math.round(width / 13.5), Math.round(band * 0.42)));
  const detailSize = Math.max(6, Math.min(Math.round(width / 30), Math.round(band * 0.2)));
  const titleY = Math.round(band * 0.4);
  const detailY = Math.round(band * 0.8);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${band}">` +
    `<rect width="100%" height="100%" fill="#B00020"/>` +
    `<text x="50%" y="${titleY}" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-weight="bold" font-size="${titleSize}" fill="#ffffff">${FAKE_WATERMARK_TITLE}</text>` +
    `<text x="50%" y="${detailY}" dominant-baseline="middle" text-anchor="middle" font-family="sans-serif" font-size="${detailSize}" fill="#ffffff">${FAKE_WATERMARK_DETAIL}</text>` +
    `</svg>`
  );
}

/**
 * Faux fournisseur d'essayage, réservé aux tests et à la vérification du parcours sans clé API ni dépense.
 * Il compose la photo de la personne avec la photo du vêtement et ajoute un bandeau « ESSAI SIMULÉ ».
 * Il n'utilise ni `fetch` ni `ctx.fetchImpl` : aucune donnée ne quitte le serveur.
 */
export class LocalFakeProvider implements TryOnProvider {
  readonly id = FAKE_PROVIDER_ID;
  // Mêmes pièces que FASHN v1.6 : un appel par vêtement, pour reproduire le même enchaînement.
  readonly capabilities: TryOnCapabilities = {
    multiGarment: false,
    maxGarments: 1,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear'],
  };

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    // Garde-fou indépendant du registre : sans autorisation explicite du serveur, ce fournisseur refuse de tourner.
    if (ctx.allowLocal !== true) {
      throw new ProviderError('PROVIDER_CONFIG', 'Le faux fournisseur local n’est pas autorisé sur ce serveur.');
    }
    const garment = req.garments[0];
    if (!garment) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');

    try {
      const meta = await sharp(req.personImage).metadata();
      if (!meta.width || !meta.height) throw new Error('dimensions inconnues');
      const scale = Math.min(1, 1024 / Math.max(meta.width, meta.height));
      const width = Math.max(1, Math.round(meta.width * scale));
      const height = Math.max(1, Math.round(meta.height * scale));
      const margin = Math.round(width * 0.03);

      const inset = await sharp(garment.image)
        .rotate()
        .resize({ width: Math.max(1, Math.round(width * 0.36)), height: Math.max(1, Math.round(height * 0.45)), fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .png()
        .toBuffer({ resolveWithObject: true });

      const image = await sharp(req.personImage)
        .rotate()
        .resize(width, height)
        .composite([
          { input: inset.data, left: Math.max(0, width - inset.info.width - margin), top: Math.max(0, height - inset.info.height - margin) },
          { input: Buffer.from(fakeWatermarkSvg(width, height)), left: 0, top: 0 },
        ])
        .jpeg({ quality: 88 })
        .toBuffer();

      return { image, mimeType: 'image/jpeg', providerJobId: `${FAKE_PROVIDER_ID}-${randomUUID()}`, model: FAKE_MODEL };
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      throw new ProviderError('ImageLoadError', 'Le faux fournisseur n’a pas pu lire les images.');
    }
  }
}
