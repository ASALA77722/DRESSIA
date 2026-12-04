import { and, asc, desc, eq, gte, sql } from 'drizzle-orm';
import type { AppContext } from '../../context';
import { garments, stylistMessages, users, type StylistProposal } from '../../db/schema';
import { ProviderError } from '../../lib/errors';
import { generateOutfits, suggestShoesFor, type GarmentLite, type OutfitContext } from '../outfits/rules';
import { roundCostCents } from '../tryon/providers/pricing';
import type { LlmMessage } from '../tryon/providers/types';
import { categoryBySlug, colorBySlug } from '../wardrobe/catalog';
import { textCallCost } from './pricing';

export type StylistEngine = 'llm' | 'rules' | 'unavailable';

const OCCASION_KEYWORDS: Record<string, string[]> = {
  travail: ['travail', 'bureau', 'reunion', 'entretien', 'collegue', 'job'],
  sortie: ['sortie', 'bar', 'restaurant', 'amis', 'week-end', 'weekend'],
  soiree: ['soiree', 'fete', 'cocktail', 'gala', 'anniversaire'],
  sport: ['sport', 'sportive', 'courir', 'salle', 'entrainement', 'randonnee'],
  mariage: ['mariage', 'ceremonie', 'temoin', 'invite'],
  vacances: ['vacances', 'plage', 'voyage', 'sejour'],
  'rendez-vous': ['rendez-vous', 'rdv', 'date', 'rencard'],
  quotidien: ['quotidien', 'tous les jours', 'decontracte', 'casual', 'maison'],
};

const SEASON_KEYWORDS: Record<string, string[]> = {
  hiver: ['hiver', 'froid', 'neige', 'hivernal'],
  ete: ['ete', 'chaud', 'canicule', 'estival'],
  printemps: ['printemps', 'printanier'],
  automne: ['automne', 'automnal'],
};

function normalize(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function detectContext(content: string): { occasion: string | null; season: string | null } {
  const n = normalize(content);
  let occasion: string | null = null;
  let season: string | null = null;
  for (const [slug, words] of Object.entries(OCCASION_KEYWORDS)) {
    if (words.some((w) => n.includes(w))) {
      occasion = slug;
      break;
    }
  }
  for (const [slug, words] of Object.entries(SEASON_KEYWORDS)) {
    if (words.some((w) => n.includes(w))) {
      season = slug;
      break;
    }
  }
  return { occasion, season };
}

/** Repère les vêtements cités dans la demande (« avec mon jean bleu »…). */
export function findMentionedGarments(content: string, list: GarmentLite[]): GarmentLite[] {
  const n = normalize(content);
  const scored = list
    .map((g) => {
      const tokens = new Set(
        normalize(g.name)
          .split(/[^a-z0-9]+/)
          .filter((t) => t.length >= 3)
      );
      const color = colorBySlug(g.color ?? '')?.label;
      if (color) normalize(color).split(/[^a-z0-9]+/).forEach((t) => t.length >= 3 && tokens.add(t));
      const cat = categoryBySlug(g.category)?.label;
      if (cat) normalize(cat).split(/[^a-z0-9]+/).forEach((t) => t.length >= 3 && tokens.add(t));
      let score = 0;
      for (const t of tokens) if (n.includes(t)) score += 1;
      return { g, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return [];
  const best = scored[0]!.score;
  return scored.filter((x) => x.score === best).slice(0, 2).map((x) => x.g);
}

const SYSTEM_PROMPT = `Tu es le styliste d'une application de dressing. Tu réponds en français, de façon concise et chaleureuse.
Tu proposes uniquement des tenues composées de vêtements présents dans le dressing fourni.
Règles strictes :
- N'invente jamais de vêtement : n'utilise que les identifiants (id) fournis.
- Ne déduis aucune caractéristique sensible (âge, origine, religion, orientation, santé, morphologie) et ne fais aucun commentaire sur le corps.
- Ne promets pas de disponibilité, de prix ou de tendance non vérifiée.
Réponds uniquement avec un objet JSON valide de la forme :
{"reply":"texte court pour l'utilisateur","proposals":[{"title":"nom de la tenue","garmentIds":["id1","id2"],"explanation":"pourquoi cette tenue fonctionne","occasion":"slug d'occasion optionnel"}]}
Fournis 1 à 3 propositions.`;

function extractJson(text: string): unknown {
  const cleaned = text.replace(/^```(?:json)?/i, '').replace(/```$/i, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Réponse JSON introuvable.');
  return JSON.parse(cleaned.slice(start, end + 1));
}

export class StylistService {
  constructor(private readonly ctx: AppContext) {}

  private async loadWardrobe(userId: string): Promise<GarmentLite[]> {
    const rows = await this.ctx.db.select().from(garments).where(eq(garments.userId, userId));
    return rows.map((g) => ({
      id: g.id,
      name: g.name,
      category: g.category,
      color: g.color,
      brand: g.brand,
      season: g.season,
      occasions: g.occasions,
      isFavorite: g.isFavorite,
      wearCount: g.wearCount,
      createdAt: g.createdAt,
    }));
  }

  private async rulesReply(userId: string, content: string, wardrobe: GarmentLite[]): Promise<{ text: string; proposals: StylistProposal[] }> {
    const { occasion, season } = detectContext(content);
    const mentioned = findMentionedGarments(content, wardrobe);
    const n = normalize(content);
    const asksShoes = /chaussure|soulier|basket|botte|sandale/.test(n);

    if (asksShoes && mentioned.length) {
      const target = mentioned[0]!;
      const shoes = wardrobe.filter((g) => categoryBySlug(g.category)?.slot === 'shoes');
      const ranked = suggestShoesFor(target, shoes, { occasion, season }).slice(0, 3);
      if (ranked.length) {
        return {
          text: `Pour porter « ${target.name} », voici les chaussures de votre dressing qui s’accordent le mieux. Ces propositions sont calculées par règles (couleurs, formalité, saison), sans IA générative.`,
          proposals: ranked.map((r) => ({
            title: `${target.name} + ${r.name}`,
            garmentIds: [target.id, r.garmentId],
            explanation: r.explanation,
            occasion: occasion ?? undefined,
          })),
        };
      }
      return {
        text: `Je n’ai trouvé aucune chaussure dans votre dressing pour accompagner « ${target.name} ». Ajoutez-en une pour obtenir des suggestions.`,
        proposals: [],
      };
    }

    const ctx: OutfitContext = {
      occasion,
      season,
      mustInclude: mentioned.length === 1 ? [mentioned[0]!.id] : undefined,
      seed: Date.now() % 100000,
    };
    const proposals = generateOutfits(wardrobe, ctx, 3);
    if (!proposals.length) {
      const missing = mentioned.length
        ? ` Je n’ai pas trouvé de tenue complète autour de « ${mentioned.map((g) => g.name).join(', ')} ».`
        : '';
      return {
        text: `Votre dressing ne contient pas encore assez de pièces pour composer une tenue (il faut au moins un haut et un bas, ou une robe).${missing}`,
        proposals: [],
      };
    }
    const intro = mentioned.length
      ? `Voici des tenues de votre dressing qui incluent « ${mentioned.map((g) => g.name).join(', ')} ».`
      : 'Voici des tenues composées à partir de votre dressing.';
    return {
      text: `${intro} Ces propositions sont calculées par règles (harmonie des couleurs, formalité, saison), sans IA générative : elles sont modifiables et enregistrables.`,
      proposals: proposals.map((p) => ({
        title: p.title,
        garmentIds: p.garmentIds,
        explanation: p.explanation,
        occasion: p.occasion ?? undefined,
      })),
    };
  }

  private async llmReply(
    userId: string,
    content: string,
    wardrobe: GarmentLite[]
  ): Promise<{ text: string; proposals: StylistProposal[]; model: string } | null> {
    const { ctx } = this;
    if (!(await ctx.settings.isEnabled('stylist_llm'))) return null;
    const resolved = await ctx.providers.resolve('llm');
    const impl = resolved ? ctx.providers.llm(resolved.provider) : null;
    if (!resolved || !impl) return null;

    // Palier gratuit : quota mensuel d'appels au modèle.
    const [user] = await ctx.db.select().from(users).where(eq(users.id, userId));
    const premium = user?.plan === 'premium' && (!user.planExpiresAt || user.planExpiresAt.getTime() > Date.now());
    if (!premium) {
      const cap = await ctx.settings.getNumber('stylist_llm_free_monthly', 30);
      const start = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
      const [row] = await ctx.db
        .select({ v: sql<number>`count(*)::int` })
        .from(stylistMessages)
        .where(and(eq(stylistMessages.userId, userId), eq(stylistMessages.engine, 'llm'), gte(stylistMessages.createdAt, start)));
      if ((row?.v ?? 0) >= cap) return null;
    }

    const history = await ctx.db
      .select()
      .from(stylistMessages)
      .where(eq(stylistMessages.userId, userId))
      .orderBy(desc(stylistMessages.createdAt))
      .limit(6);
    const catalogLines = wardrobe.slice(0, 150).map((g) => {
      const cat = categoryBySlug(g.category)?.label ?? g.category;
      const color = colorBySlug(g.color ?? '')?.label ?? 'couleur non précisée';
      const bits = [`id=${g.id}`, `nom=${g.name}`, `catégorie=${cat}`, `couleur=${color}`];
      if (g.season) bits.push(`saison=${g.season}`);
      if (g.occasions.length) bits.push(`occasions=${g.occasions.join('/')}`);
      if (g.isFavorite) bits.push('favori');
      return bits.join(' | ');
    });

    const messages: LlmMessage[] = [
      { role: 'system', content: SYSTEM_PROMPT },
      {
        role: 'user',
        content: `Dressing de l'utilisateur (${wardrobe.length} pièces) :\n${catalogLines.join('\n') || '(vide)'}\n\nDemande : ${content}`,
      },
      ...history
        .reverse()
        .map((m) => ({ role: (m.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant', content: m.content })),
    ];

    const started = Date.now();
    try {
      const result = await impl.complete(messages, {
        secret: resolved.secret,
        config: resolved.config,
        fetchImpl: ctx.fetchImpl,
        json: true,
        timeoutMs: 45_000,
      });
      const parsed = extractJson(result.text) as { reply?: unknown; proposals?: unknown };
      const reply = typeof parsed.reply === 'string' ? parsed.reply.trim() : '';
      const owned = new Set(wardrobe.map((g) => g.id));
      const proposals: StylistProposal[] = [];
      if (Array.isArray(parsed.proposals)) {
        for (const raw of parsed.proposals.slice(0, 4)) {
          if (!raw || typeof raw !== 'object') continue;
          const p = raw as Record<string, unknown>;
          const ids = Array.isArray(p.garmentIds) ? [...new Set(p.garmentIds.filter((id): id is string => typeof id === 'string' && owned.has(id)))] : [];
          if (!ids.length || typeof p.title !== 'string') continue;
          proposals.push({
            title: p.title.slice(0, 120),
            garmentIds: ids.slice(0, 6),
            explanation: typeof p.explanation === 'string' ? p.explanation.slice(0, 800) : '',
            occasion: typeof p.occasion === 'string' ? p.occasion.slice(0, 30) : undefined,
          });
        }
      }
      // L'appel est journalisé avant le contrôle de la réponse : un appel qui a consommé des jetons doit
      // rester tracé, même si sa réponse est inutilisable (vêtements inventés, JSON incomplet).
      const cost = textCallCost(resolved.provider, result.model, result, {
        cents: resolved.costPerGenerationCents,
        basis: resolved.costBasis,
      });
      await ctx.logAiUsage({
        userId,
        kind: 'stylist',
        provider: resolved.provider,
        model: result.model,
        status: 'succeeded',
        durationMs: Date.now() - started,
        costCents: roundCostCents(cost.usd * 100),
        costCertain: cost.certain,
        costBasis: cost.basis,
        currency: resolved.currency,
        tokensIn: result.tokensIn,
        tokensOut: result.tokensOut,
      });
      if (!reply || !proposals.length) return null;
      return { text: reply, proposals, model: result.model };
    } catch (err) {
      // Un appel interrompu (délai dépassé, coupure, erreur serveur) a pu être facturé sans que l'on
      // puisse le vérifier ; une erreur de requête (401, 400…) n'a rien coûté.
      const maybeBilled = err instanceof ProviderError ? err.retryable : true;
      await ctx.logAiUsage({
        userId,
        kind: 'stylist',
        provider: resolved.provider,
        model: String(resolved.config.model ?? ''),
        status: 'failed',
        durationMs: Date.now() - started,
        costCents: 0,
        costCertain: !maybeBilled,
        costBasis: maybeBilled ? 'appel interrompu : coût inconnu' : 'aucun coût',
        currency: resolved.currency,
        errorCode: err instanceof ProviderError ? err.code : 'INTERNAL_ERROR',
      });
      await ctx.logError({
        level: 'warn',
        code: 'STYLIST_LLM_FAILED',
        message: err instanceof Error ? err.message : String(err),
        route: 'stylist.reply',
        userId,
      });
      return null;
    }
  }

  async reply(userId: string, content: string): Promise<{ message: typeof stylistMessages.$inferSelect; engine: StylistEngine }> {
    const { ctx } = this;
    await ctx.db.insert(stylistMessages).values({ userId, role: 'user', content });
    const wardrobe = await this.loadWardrobe(userId);

    const rulesAllowed = await ctx.settings.isEnabled('stylist_rules');
    const llm = await this.llmReply(userId, content, wardrobe);
    let engine: StylistEngine = 'llm';
    let text: string;
    let proposals: StylistProposal[] = [];
    let model: string | null = null;

    if (llm) {
      text = llm.text;
      proposals = llm.proposals;
      model = llm.model;
    } else if (rulesAllowed) {
      engine = 'rules';
      const rules = await this.rulesReply(userId, content, wardrobe);
      text = rules.text;
      proposals = rules.proposals;
    } else {
      engine = 'unavailable';
      text = 'Le styliste est désactivé pour le moment.';
    }

    const [message] = await ctx.db
      .insert(stylistMessages)
      .values({ userId, role: 'assistant', content: text, engine: engine === 'llm' ? `llm:${model}` : engine, proposals })
      .returning();
    return { message: message!, engine };
  }

  async history(userId: string, limit = 50) {
    return ctx_select(this.ctx, userId, limit);
  }

  async clear(userId: string): Promise<void> {
    await this.ctx.db.delete(stylistMessages).where(eq(stylistMessages.userId, userId));
  }
}

function ctx_select(ctx: AppContext, userId: string, limit: number) {
  return ctx.db
    .select()
    .from(stylistMessages)
    .where(eq(stylistMessages.userId, userId))
    .orderBy(asc(stylistMessages.createdAt))
    .limit(Math.min(Math.max(limit, 1), 200));
}
