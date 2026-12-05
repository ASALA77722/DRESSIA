/**
 * Coût d'un appel de texte du styliste.
 *
 * Le coût est calculé à partir des jetons réellement consommés lorsque le modèle a un tarif vérifié.
 * Ce montant reste un majorant : un projet Google AI Studio en palier gratuit ne paie rien, et l'API
 * ne permet pas de connaître le palier d'une clé. Il est donc signalé comme non vérifié.
 */

export interface TextTariff {
  label: string;
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  outputUsdPerMillion: number;
  /** Le modèle est aussi accessible gratuitement (palier gratuit, limites de débit réduites). */
  freeTier: boolean;
  source: string;
  checkedAt: string;
}

/** Tarifs standard (palier payant), en USD par million de jetons. */
export const TEXT_TARIFFS: Record<string, TextTariff> = {
  'gemini-4-hydrogen': {
    label: 'Gemini 4 Hydrogen',
    inputUsdPerMillion: 1.5,
    cachedInputUsdPerMillion: 0.075,
    outputUsdPerMillion: 7.5,
    freeTier: true,
    source: 'https://ai.google.dev/gemini-api/docs/pricing',
    checkedAt: '2026-12-04',
  },
};

export interface TextUsage {
  tokensIn?: number;
  tokensOut?: number;
  cachedTokensIn?: number;
  reasoningTokens?: number;
}

export interface TextCost {
  usd: number;
  /** Vrai si le montant est certain. Un tarif par jetons vérifié donne un majorant, pas un montant certain. */
  certain: boolean;
  basis: string;
}

/**
 * Coût d'un appel de texte terminé. `fallback` (coût de référence du registre) est utilisé lorsque le
 * fournisseur ne renvoie pas sa consommation ou que le tarif du modèle n'a pas été vérifié.
 */
export function textCallCost(
  provider: string,
  model: string,
  usage: TextUsage,
  fallback: { cents: number; basis: string }
): TextCost {
  const tariff = provider === 'gemini' ? TEXT_TARIFFS[model] : undefined;
  if (!tariff || usage.tokensIn === undefined || usage.tokensOut === undefined) {
    const basis = tariff ? 'consommation non renvoyée par le fournisseur' : `tarif de ${model} non vérifié`;
    return { usd: fallback.cents / 100, certain: false, basis: `${basis} ; ${fallback.basis}` };
  }
  const cached = Math.min(Math.max(usage.cachedTokensIn ?? 0, 0), usage.tokensIn);
  // Les jetons de réflexion sont facturés au tarif de sortie.
  const output = usage.tokensOut + Math.max(usage.reasoningTokens ?? 0, 0);
  const usd =
    ((usage.tokensIn - cached) * tariff.inputUsdPerMillion + cached * tariff.cachedInputUsdPerMillion + output * tariff.outputUsdPerMillion) / 1_000_000;
  const rates = `${tariff.inputUsdPerMillion} USD/M en entrée, ${tariff.cachedInputUsdPerMillion} USD/M en cache, ${tariff.outputUsdPerMillion} USD/M en sortie`;
  const tier = tariff.freeTier ? ' ; majorant : 0 USD en palier gratuit' : '';
  return {
    usd,
    certain: false,
    basis: `Tarif standard ${tariff.label} (${rates}), ${tariff.source}, vérifié le ${tariff.checkedAt}${tier}`,
  };
}
