import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from '../../tryon/providers/http';
import type { LlmMessage, LlmProvider, LlmResult, ProviderContext } from '../../tryon/providers/types';

interface GeminiResponse {
  candidates?: Array<{ content?: { parts?: Array<{ text?: string }> }; finishReason?: string }>;
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  promptFeedback?: { blockReason?: string };
}

/**
 * Google Gemini — génération de texte (API generateContent).
 * Documentation : https://ai.google.dev/gemini-api/docs/text-generation
 *
 * Seules des métadonnées de vêtements (nom, catégorie, couleur, saison) sont envoyées :
 * aucune photographie ne transite par ce fournisseur.
 */
export class GeminiLlmProvider implements LlmProvider {
  readonly id = 'gemini';

  constructor(private readonly baseUrl = 'https://generativelanguage.googleapis.com') {}

  async complete(messages: LlmMessage[], ctx: ProviderContext & { json?: boolean }): Promise<LlmResult> {
    const model = String(ctx.config.model ?? 'gemini-4-hydrogen');
    const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
    if (!contents.length) throw new ProviderError('BAD_REQUEST', 'Aucun message à envoyer au modèle.');

    const body: Record<string, unknown> = {
      contents,
      generationConfig: {
        temperature: Number(ctx.config.temperature ?? 0.4),
        maxOutputTokens: Number(ctx.config.maxOutputTokens ?? 1200),
        ...(ctx.json ? { responseMimeType: 'application/json' } : {}),
      },
    };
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
    const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text.trim()) {
      const reason = data.candidates?.[0]?.finishReason ?? data.promptFeedback?.blockReason;
      throw new ProviderError('EMPTY_RESPONSE', reason ? `Réponse refusée par le modèle (${reason}).` : 'Réponse vide du modèle.');
    }
    return {
      text,
      model,
      tokensIn: data.usageMetadata?.promptTokenCount,
      tokensOut: data.usageMetadata?.candidatesTokenCount,
    };
  }
}
