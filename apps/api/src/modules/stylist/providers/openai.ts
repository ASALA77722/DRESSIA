import { ProviderError } from '../../../lib/errors';
import { jsonOrThrow, request } from '../../tryon/providers/http';
import type { LlmMessage, LlmProvider, LlmResult, ProviderContext } from '../../tryon/providers/types';

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

/**
 * API compatible OpenAI (`/chat/completions`) : Groq, Mistral, OpenAI, OpenRouter…
 * L'URL de base et le modèle sont configurables ; aucune donnée n'est envoyée sans fournisseur activé.
 */
export class OpenAiCompatibleLlmProvider implements LlmProvider {
  readonly id = 'openai-compatible';

  async complete(messages: LlmMessage[], ctx: ProviderContext & { json?: boolean }): Promise<LlmResult> {
    const baseUrl = String(ctx.config.baseUrl ?? '').replace(/\/$/, '');
    if (!/^https:\/\//i.test(baseUrl)) {
      throw new ProviderError('PROVIDER_CONFIG', 'URL de base du fournisseur manquante ou non sécurisée (HTTPS requis).');
    }
    const model = String(ctx.config.model ?? '');
    if (!model) throw new ProviderError('PROVIDER_CONFIG', 'Modèle du fournisseur non configuré.');

    const body: Record<string, unknown> = {
      model,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature: Number(ctx.config.temperature ?? 0.4),
      max_tokens: Number(ctx.config.maxOutputTokens ?? 1200),
    };
    if (ctx.json) body.response_format = { type: 'json_object' };

    const res = await request(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${ctx.secret}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      },
      ctx
    );
    const data = (await jsonOrThrow(this.id, res)) as ChatCompletionResponse;
    const text = data.choices?.[0]?.message?.content ?? '';
    if (!text.trim()) throw new ProviderError('EMPTY_RESPONSE', 'Réponse vide du modèle.');
    return {
      text,
      model,
      tokensIn: data.usage?.prompt_tokens,
      tokensOut: data.usage?.completion_tokens,
    };
  }
}
