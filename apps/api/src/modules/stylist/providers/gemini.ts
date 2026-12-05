import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from '../../tryon/providers/http';
import { oneOf } from '../../tryon/providers/options';
import type { LlmMessage, LlmProvider, LlmResult, ProviderContext } from '../../tryon/providers/types';

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    thoughtsTokenCount?: number;
    cachedContentTokenCount?: number;
  };
  promptFeedback?: { blockReason?: string };
}

export const GEMINI_TEXT_DEFAULT_MODEL = 'gemini-4-hydrogen';

/**
 * Modèles de texte Gemini qui acceptent `generationConfig.thinkingConfig.thinkingLevel`
 * (documentation « Gemini thinking », tableau des niveaux par modèle, vérifié le 4 décembre 2026).
 * Le niveau `low` est accepté par tous ; `minimal` est refusé par Gemini 4 et Gemini 3.8 Flash.
 */
const THINKING_LEVEL_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-4-neon',
  'gemini-4-carbon',
  'gemini-4-argon',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-pro-preview',
  'gemini-3.1-flash-lite',
  'gemini-3-flash-preview',
]);
const THINKING_LEVELS = ['low', 'medium', 'high', 'xhigh'];

/**
 * Google Gemini — génération de texte (API generateContent).
 * Documentation : https://ai.google.dev/gemini-api/docs/text-generation
 *
 * Seules des métadonnées de vêtements (nom, catégorie, couleur, saison) sont envoyées :
 * aucune photographie ne transite par ce fournisseur.
 *
 * Les jetons de réflexion sont facturés au tarif de sortie : `maxOutputTokens` doit laisser de la place
 * à la réflexion et à la réponse. Le niveau de réflexion est réglé sur `low` (tâche simple, réponse courte).
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly id = 'gemini';

  constructor(private readonly baseUrl = 'https://generativelanguage.googleapis.com') {}

  async complete(messages: LlmMessage[], ctx: ProviderContext & { json?: boolean }): Promise<LlmResult> {
    const model = String(ctx.config.model ?? GEMINI_TEXT_DEFAULT_MODEL);
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    if (!contents.length) throw new ProviderError('BAD_REQUEST', 'Aucun message à envoyer au modèle.');

    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: Number(ctx.config.maxOutputTokens ?? 8192),
      ...(ctx.json ? { responseMimeType: 'application/json' } : {}),
    };
    // Gemini 4 Hydrogen ignore la température : elle n'est envoyée que si elle est explicitement configurée.
    if (ctx.config.temperature !== undefined && ctx.config.temperature !== null) {
      generationConfig.temperature = Number(ctx.config.temperature);
    }
    // Un `thinkingConfig` envoyé à un modèle qui ne le prend pas en charge renvoie une erreur : liste blanche.
    if (THINKING_LEVEL_MODELS.has(model)) {
      generationConfig.thinkingConfig = {
        thinkingLevel: oneOf(ctx.config.thinkingLevel, THINKING_LEVELS, 'low', 'thinkingLevel', 'Gemini'),
      };
    }

    const body: Record<string, unknown> = { contents, generationConfig };
    if (system) body.systemInstruction = { parts: [{ text: system }] };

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
    const candidate = data.candidates?.[0];
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text.trim()) {
      if (candidate?.finishReason === 'MAX_TOKENS') {
        throw new ProviderError('TRUNCATED', 'Réponse tronquée par la limite de jetons : augmentez maxOutputTokens ou réduisez thinkingLevel.');
      }
      const reason = candidate?.finishReason ?? data.promptFeedback?.blockReason;
      throw new ProviderError('EMPTY_RESPONSE', reason ? `Réponse refusée par le modèle (${reason}).` : 'Réponse vide du modèle.');
    }
    return {
      text,
      model,
      tokensIn: data.usageMetadata?.promptTokenCount,
      tokensOut: data.usageMetadata?.candidatesTokenCount,
      reasoningTokens: data.usageMetadata?.thoughtsTokenCount,
      cachedTokensIn: data.usageMetadata?.cachedContentTokenCount,
    };
  }
}
