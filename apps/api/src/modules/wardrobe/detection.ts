import sharp from 'sharp';
import { detectColor, type ColorDetection } from './color';
import type { ClassScore, GarmentClassifier } from './classifier';

export interface GarmentAnalysis {
  type: string | null;
  category: string | null;
  typeConfidence: number;
  color: string;
  colorLabel: string;
  colorHex: string;
  colorConfidence: number;
  palette: ColorDetection['palette'];
  uniformBackground: boolean;
  source: 'local-model' | 'manual';
  model: string | null;
  alternatives: ClassScore[];
}

/**
 * Analyse automatique d'un vêtement : type et catégorie par le modèle local (ONNX),
 * couleur par vision classique. Si le modèle n'est pas disponible, seule la couleur est détectée
 * et la catégorie reste à choisir — aucun résultat n'est inventé.
 */
export async function analyzeGarment(image: Buffer, classifier: GarmentClassifier | null): Promise<GarmentAnalysis> {
  const { data, info } = await sharp(image)
    .rotate()
    .flatten({ background: '#ffffff' })
    .resize(96, 96, { fit: 'inside', withoutEnlargement: true })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const color = detectColor(new Uint8Array(data), info.width, info.height);

  let type: string | null = null;
  let category: string | null = null;
  let typeConfidence = 0;
  let alternatives: ClassScore[] = [];
  let model: string | null = null;

  if (classifier) {
    try {
      const c = await classifier.classify(image);
      type = c.type;
      category = c.category;
      typeConfidence = c.confidence;
      alternatives = c.top;
      model = c.model;
    } catch (err) {
      console.warn('[detection] classification impossible :', err instanceof Error ? err.message : err);
    }
  }

  return {
    type,
    category,
    typeConfidence,
    color: color.color,
    colorLabel: color.label,
    colorHex: color.hex,
    colorConfidence: color.confidence,
    palette: color.palette,
    uniformBackground: color.uniformBackground,
    source: type ? 'local-model' : 'manual',
    model,
    alternatives,
  };
}
