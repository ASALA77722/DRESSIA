import sharp, { type Metadata } from 'sharp';
import { AppError } from '../../lib/errors';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'heif', 'avif']);
const MAX_INPUT_PIXELS = 40_000_000;

export interface ProcessedImage {
  buffer: Buffer;
  mimeType: string;
  width: number;
  height: number;
}

/**
 * Normalise une photographie importée :
 * - vérifie le format réel (octets d'en-tête, pas l'extension) ;
 * - applique l'orientation EXIF puis SUPPRIME toutes les métadonnées (dont la géolocalisation GPS) ;
 * - limite la définition et ré-encode en JPEG.
 */
export async function processUpload(
  input: Buffer,
  opts: { maxDimension: number; quality?: number }
): Promise<ProcessedImage> {
  let meta: Metadata;
  try {
    meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' }).metadata();
  } catch {
    throw new AppError(415, 'UNSUPPORTED_IMAGE', 'Le fichier n’est pas une image lisible. Formats acceptés : JPEG, PNG, WebP.');
  }
  if (!meta.format || !ALLOWED_FORMATS.has(meta.format)) {
    throw new AppError(415, 'UNSUPPORTED_IMAGE', 'Format d’image non pris en charge. Formats acceptés : JPEG, PNG, WebP.');
  }

  try {
    const { data, info } = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error' })
      .rotate()
      .resize({ width: opts.maxDimension, height: opts.maxDimension, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: opts.quality ?? 86, mozjpeg: true })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, mimeType: 'image/jpeg', width: info.width, height: info.height };
  } catch {
    throw new AppError(415, 'UNSUPPORTED_IMAGE', 'L’image est endommagée ou trop volumineuse pour être traitée.');
  }
}

export async function imageDimensions(input: Buffer): Promise<{ width: number; height: number }> {
  const meta = await sharp(input).metadata();
  return { width: meta.width ?? 0, height: meta.height ?? 0 };
}
