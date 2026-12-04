import sharp from 'sharp';
import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from './http';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult } from './types';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
}

const RATIOS: Array<{ label: string; value: number }> = [
  { label: '1:1', value: 1 },
  { label: '2:3', value: 2 / 3 },
  { label: '3:2', value: 3 / 2 },
  { label: '3:4', value: 3 / 4 },
  { label: '4:3', value: 4 / 3 },
  { label: '4:5', value: 4 / 5 },
  { label: '5:4', value: 5 / 4 },
  { label: '9:16', value: 9 / 16 },
  { label: '16:9', value: 16 / 9 },
];

export function closestAspectRatio(width: number, height: number): string {
  if (!width || !height) return '3:4';
  const ratio = width / height;
  return RATIOS.reduce((best, r) => (Math.abs(r.value - ratio) < Math.abs(best.value - ratio) ? r : best)).label;
}

function buildPrompt(names: string[]): string {
  const list = names.map((n, i) => `image ${i + 2} = ${n}`).join('; ');
  return [
    'You are performing a virtual try-on.',
    'Image 1 is a photo of a person.',
    `The following image(s) are garments to put on that person: ${list}.`,
    'Generate ONE new photo of the same person wearing all of these garments together.',
    'Rules: keep the person’s face, hair, skin tone, body shape, pose and the background as close as possible to image 1;',
    'reproduce each garment faithfully (exact colors, patterns, textures, logos, cut and proportions);',
    'do not add any other garment or accessory that is not provided;',
    'keep the result photorealistic and free of distortions.',
    'Output only the edited photo.',
  ].join(' ');
}

/**
 * Google Gemini (Nano Banana) — modèle d'édition d'image généraliste utilisé pour l'essayage.
 * Documentation : https://ai.google.dev/gemini-api/docs/image-generation (API generateContent)
 *
 * Contrairement aux modèles d'essayage dédiés, il accepte plusieurs vêtements en un seul appel.
 */
export class GeminiTryOnProvider implements TryOnProvider {
  readonly id = 'gemini';
  readonly capabilities: TryOnCapabilities = {
    multiGarment: true,
    maxGarments: 4,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'],
  };

  constructor(private readonly baseUrl = 'https://generativelanguage.googleapis.com') {}

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    if (!req.garments.length) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const model = String(ctx.config.model ?? 'gemini-nano-banana-2.1');
    const meta = await sharp(req.personImage).metadata();

    const parts: GeminiPart[] = [{ text: buildPrompt(req.garments.map((g) => g.name)) }];
    parts.push({ inlineData: { mimeType: req.personMimeType, data: req.personImage.toString('base64') } });
    for (const g of req.garments) {
      parts.push({ inlineData: { mimeType: g.mimeType, data: g.image.toString('base64') } });
    }

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['TEXT', 'IMAGE'],
        imageConfig: {
          imageSize: String(ctx.config.imageSize ?? '1K'),
          aspectRatio: closestAspectRatio(meta.width ?? 0, meta.height ?? 0),
        },
      },
    };

    const res = await request(
      `${this.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        headers: { 'x-goog-api-key': ctx.secret, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      ctx
    );
    const data = (await jsonOrThrow(this.id, res)) as GeminiResponse;
    for (const candidate of data.candidates ?? []) {
      for (const part of candidate.content?.parts ?? []) {
        if (part.inlineData?.data) {
          return {
            image: Buffer.from(part.inlineData.data, 'base64'),
            mimeType: part.inlineData.mimeType ?? 'image/png',
            model,
          };
        }
      }
    }
    const reason = data.candidates?.[0]?.finishReason ?? data.promptFeedback?.blockReason;
    throw new ProviderError(
      'GENERATION_FAILED',
      reason ? `La génération a été refusée par le modèle (${reason}).` : 'Le modèle n’a renvoyé aucune image.'
    );
  }
}
