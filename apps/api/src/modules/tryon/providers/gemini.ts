import sharp from 'sharp';
import { ProviderError } from '../../../lib/errors';
import { googleAccessToken, vertexHost } from './google-auth';
import { jsonOrThrow, request, uncertainCost } from './http';
import { geminiActualCost, geminiEstimatedCost, geminiModel, isGeminiImageSize, type GeminiImageSize } from './pricing';
import type { ProviderContext, TryOnCapabilities, TryOnProvider, TryOnRequest, TryOnResult, TryOnUsage } from './types';

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
  /** Vrai pour une image intermédiaire produite pendant le raisonnement. */
  thought?: boolean;
}

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: GeminiPart[] }; finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    candidatesTokensDetails?: Array<{ modality?: string; tokenCount?: number }>;
  };
}

export type GeminiPlatform = 'developer' | 'vertex';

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

/** Dernière image qui n'est pas une pensée intermédiaire : les images d'essai précèdent l'image finale. */
export function pickFinalImage(data: GeminiResponse): { data: string; mimeType?: string } | null {
  let found: { data: string; mimeType?: string } | null = null;
  for (const candidate of data.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (part.thought === true) continue;
      if (part.inlineData?.data) found = { data: part.inlineData.data, mimeType: part.inlineData.mimeType };
    }
  }
  return found;
}

export function readGeminiUsage(data: GeminiResponse): TryOnUsage | undefined {
  const um = data.usageMetadata;
  if (!um) return undefined;
  const image = um.candidatesTokensDetails?.find((d) => d.modality === 'IMAGE')?.tokenCount;
  return {
    tokensIn: um.promptTokenCount,
    tokensOut: um.candidatesTokenCount,
    thoughtsTokens: um.thoughtsTokenCount,
    imageTokens: image,
  };
}

/**
 * Google Gemini — modèle d'édition d'image généraliste utilisé pour l'essayage.
 * Deux plateformes :
 * - `developer` : API Gemini (AI Studio), clé API, en-tête `x-goog-api-key` ;
 * - `vertex` : Gemini Enterprise Agent Platform (Vertex AI), compte de service, conditions Google Cloud
 *   et résidence des données possible en multi-région `eu`.
 *
 * Seuls les modèles encore pris en charge sont acceptés (voir `pricing.ts`) ; la réponse peut contenir
 * des images intermédiaires de raisonnement (`thought: true`), qui sont ignorées.
 */
export class GeminiTryOnProvider implements TryOnProvider {
  readonly id: string;
  readonly capabilities: TryOnCapabilities = {
    multiGarment: true,
    maxGarments: 4,
    supportedSlots: ['top', 'bottom', 'dress', 'outerwear', 'shoes', 'accessory'],
  };

  constructor(
    id: string,
    private readonly platform: GeminiPlatform,
    private readonly baseUrl = 'https://generativelanguage.googleapis.com'
  ) {
    this.id = id;
  }

  async generate(req: TryOnRequest, ctx: ProviderContext): Promise<TryOnResult> {
    if (!req.garments.length) throw new ProviderError('NO_GARMENT', 'Aucun vêtement à essayer.');
    const model = String(ctx.config.model ?? (this.platform === 'vertex' ? 'gemini-3.1-flash-image' : 'gemini-nano-banana-2.1'));
    const spec = geminiModel(model);
    if (!spec) {
      throw new ProviderError('PROVIDER_CONFIG', `Modèle Gemini non pris en charge pour l’essayage : ${model}.`);
    }
    if (spec.retiresAt && Date.parse(`${spec.retiresAt}T00:00:00Z`) <= Date.now()) {
      throw new ProviderError('PROVIDER_CONFIG', `Le modèle ${model} a atteint sa date de retrait (${spec.retiresAt}).`);
    }
    const imageCount = 1 + req.garments.length;
    if (imageCount > spec.maxImagesPerPrompt) {
      throw new ProviderError('TOO_MANY_IMAGES', `Le modèle ${model} accepte au maximum ${spec.maxImagesPerPrompt} images par requête.`);
    }
    const imageSize: GeminiImageSize = isGeminiImageSize(ctx.config.imageSize) ? ctx.config.imageSize : '1K';
    if (!spec.outputImageTokens[imageSize]) {
      throw new ProviderError('PROVIDER_CONFIG', `Le modèle ${model} ne produit pas d’image en ${imageSize}.`);
    }
    const estimate = geminiEstimatedCost(spec, ctx.config, imageCount);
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
          imageSize,
          aspectRatio: closestAspectRatio(meta.width ?? 0, meta.height ?? 0),
        },
        // Les images intermédiaires du raisonnement ne sont pas utiles et alourdissent la réponse.
        thinkingConfig: { includeThoughts: false },
      },
    };

    let url: string;
    let headers: Record<string, string>;
    if (this.platform === 'vertex') {
      const location = String(ctx.config.location ?? 'global');
      if (!spec.regions.includes(location)) {
        throw new ProviderError(
          'PROVIDER_CONFIG',
          `Le modèle ${model} n’est pas disponible dans l’emplacement « ${location} » (emplacements acceptés : ${spec.regions.join(', ')}).`
        );
      }
      const projectId = String(ctx.config.projectId ?? '');
      if (!projectId) throw new ProviderError('PROVIDER_CONFIG', 'Identifiant de projet Google Cloud manquant.');
      const { token } = await googleAccessToken(ctx);
      url = `${vertexHost(location)}/v1/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
      headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    } else {
      url = `${this.baseUrl}/v1beta/models/${encodeURIComponent(model)}:generateContent`;
      headers = { 'x-goog-api-key': ctx.secret, 'Content-Type': 'application/json' };
    }

    let res: Response;
    try {
      res = await request(url, { method: 'POST', headers, body: JSON.stringify(body) }, ctx);
    } catch (err) {
      throw uncertainCost(err, estimate.usd);
    }
    // Seules les réponses 200 sont facturées par Google : au-delà, aucun coût.
    const data = (await jsonOrThrow(this.id, res)) as GeminiResponse;
    const usage = readGeminiUsage(data);
    const cost = usage ? geminiActualCost(spec, ctx.config, usage) : null;
    const image = pickFinalImage(data);
    if (!image) {
      const reason = data.candidates?.[0]?.finishReason ?? data.promptFeedback?.blockReason;
      throw new ProviderError(
        'GENERATION_FAILED',
        reason ? `La génération a été refusée par le modèle (${reason}).` : 'Le modèle n’a renvoyé aucune image.',
        { cost: cost ? { usd: cost.usd, certain: true } : { usd: estimate.usd, certain: false } }
      );
    }
    return {
      image: Buffer.from(image.data, 'base64'),
      mimeType: image.mimeType ?? 'image/png',
      model,
      usage,
    };
  }
}
