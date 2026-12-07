import { FASHN_CREDIT_PRICE_USD, FASHN_MAX_CREDITS, type FashnMaxMode, type FashnMaxResolution } from '../tryon/providers/pricing';

/**
 * Calcul économique et grille tarifaire officielle de DRESSIA.
 *
 * Sources vérifiées :
 * - FASHN API (2026) : 0,075 USD / crédit à la demande (min. 7,50 USD = 100 crédits).
 *   - Essayage standard (`tryon-v1.6`) : 1 crédit FASHN = 0,075 USD.
 *   - Essayage HD (`tryon-max`) : 1 à 5 crédits FASHN selon mode/résolution (2 crédits = 0,150 USD par défaut en Balanced 1K ;
 *     3 crédits = 0,225 USD en Quality 1K ; 4 crédits = 0,300 USD en Quality 2K ; 5 crédits = 0,375 USD en Quality 4K).
 * - Paiement Web Stripe France (carte EEE standard) : 1,5 % + 0,25 € par transaction réussie.
 * - Paiement iOS App Store (achats intégrés) :
 *   - Apple Small Business Program (< 1 M$/an) : 15 % du montant HT.
 *   - Taux standard Apple UE (depuis oct. 2026) : 26 % du montant HT (30 % hors UE).
 * - TVA B2C numérique France : 20 % par défaut (configurable, ex. 0 % en franchise en base).
 * - Stockage / bande passante variable estimé : ~0,5 ct € (0,005 €) par essayage généré (compressé).
 * - Styliste IA : 0 € sur le moteur local à règles ; coût réel journalisé en base si un LLM est activé.
 *
 * IMPORTANT : La marge contributive restante après FASHN, paiement, TVA et coûts variables estimés
 * NE CONSTITUE PAS un bénéfice net (elle doit encore couvrir les coûts fixes d'hébergement, les essais
 * gratuits des utilisateurs non convertis, le support, la comptabilité et les impôts).
 */

export const STRIPE_EU_PERCENT_RATE = 0.015;
export const STRIPE_EU_FIXED_CENTS = 25;
export const APPLE_SMALL_BUSINESS_RATE = 0.15;
export const APPLE_EU_STANDARD_RATE = 0.26;
export const DEFAULT_VAT_RATE = 0.2;
export const DEFAULT_USD_TO_EUR = 0.92;
export const DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS = 0.5;
export const DEFAULT_STYLIST_COST_ESTIMATE_PER_TRYON_EUR_CENTS = 0.1;

export interface EconomicsAssumptions {
  usdToEur: number;
  vatRate: number;
  appleIapFeeRate: number;
  storageCostPerTryonEurCents: number;
  stylistCostPerTryonEurCents: number;
  fashnCreditPriceUsd: number;
}

export const DEFAULT_ASSUMPTIONS: EconomicsAssumptions = {
  usdToEur: DEFAULT_USD_TO_EUR,
  vatRate: DEFAULT_VAT_RATE,
  appleIapFeeRate: APPLE_SMALL_BUSINESS_RATE,
  storageCostPerTryonEurCents: DEFAULT_STORAGE_COST_PER_TRYON_EUR_CENTS,
  stylistCostPerTryonEurCents: DEFAULT_STYLIST_COST_ESTIMATE_PER_TRYON_EUR_CENTS,
  fashnCreditPriceUsd: FASHN_CREDIT_PRICE_USD,
};

const round2 = (v: number): number => Math.round(v * 100) / 100;
const round4 = (v: number): number => Math.round(v * 10_000) / 10_000;

export function usdCentsToEurCents(usdCents: number, usdToEur = DEFAULT_USD_TO_EUR): number {
  return round2(usdCents * usdToEur);
}

/** Calcule le montant HT et la TVA incluse dans un prix TTC (en centimes). */
export function splitVat(grossCents: number, vatRate = DEFAULT_VAT_RATE): { exVatCents: number; vatCents: number } {
  if (!(vatRate > 0)) return { exVatCents: grossCents, vatCents: 0 };
  const exVatCents = Math.round(grossCents / (1 + vatRate));
  return { exVatCents, vatCents: grossCents - exVatCents };
}

/** Frais Stripe France (carte EEE standard : 1,5 % + 0,25 € sur le TTC). */
export function stripeFeeCents(grossCents: number): number {
  if (!(grossCents > 0)) return 0;
  return Math.round(grossCents * STRIPE_EU_PERCENT_RATE) + STRIPE_EU_FIXED_CENTS;
}

/** Frais Apple App Store IAP (calculés sur le net hors TVA). */
export function appleIapFeeCents(grossCents: number, vatRate = DEFAULT_VAT_RATE, appleRate = APPLE_SMALL_BUSINESS_RATE): number {
  if (!(grossCents > 0)) return 0;
  const { exVatCents } = splitVat(grossCents, vatRate);
  return Math.round(exVatCents * appleRate);
}

export interface TryOnUnitCost {
  label: string;
  provider: string;
  model: string;
  fashnCredits: number;
  dressiaCreditsRequired: number;
  fashnCostUsdCents: number;
  fashnCostEurCents: number;
  storageCostEurCents: number;
  totalVariableCostEurCents: number;
}

export function unitTryOnCosts(a: Partial<EconomicsAssumptions> = {}): {
  standard: TryOnUnitCost;
  hdBalanced1k: TryOnUnitCost;
  hdQuality1k: TryOnUnitCost;
  hdQuality2k: TryOnUnitCost;
  freeTrial3Standard: {
    tryons: number;
    fashnCostUsdCents: number;
    fashnCostEurCents: number;
    storageCostEurCents: number;
    totalVariableCostEurCents: number;
  };
} {
  const assumptions = { ...DEFAULT_ASSUMPTIONS, ...a };
  const creditUsdCents = assumptions.fashnCreditPriceUsd * 100;
  const make = (label: string, provider: string, model: string, fashnCredits: number): TryOnUnitCost => {
    const fashnCostUsdCents = round2(fashnCredits * creditUsdCents);
    const fashnCostEurCents = usdCentsToEurCents(fashnCostUsdCents, assumptions.usdToEur);
    const storageCostEurCents = assumptions.storageCostPerTryonEurCents;
    return {
      label,
      provider,
      model,
      fashnCredits,
      dressiaCreditsRequired: fashnCredits,
      fashnCostUsdCents,
      fashnCostEurCents,
      storageCostEurCents,
      totalVariableCostEurCents: round2(fashnCostEurCents + storageCostEurCents),
    };
  };

  const standard = make('Essayage standard (v1.6)', 'fashn', 'tryon-v1.6', 1);
  const hdBalanced1k = make('Haute qualité HD · Balanced 1K', 'fashn-max', 'tryon-max', FASHN_MAX_CREDITS.balanced['1k']);
  const hdQuality1k = make('Haute qualité HD · Quality 1K', 'fashn-max', 'tryon-max', FASHN_MAX_CREDITS.quality['1k']);
  const hdQuality2k = make('Haute qualité HD · Quality 2K', 'fashn-max', 'tryon-max', FASHN_MAX_CREDITS.quality['2k']);

  const freeFashnUsd = round2(3 * creditUsdCents);
  const freeFashnEur = usdCentsToEurCents(freeFashnUsd, assumptions.usdToEur);
  const freeStorageEur = round2(3 * assumptions.storageCostPerTryonEurCents);

  return {
    standard,
    hdBalanced1k,
    hdQuality1k,
    hdQuality2k,
    freeTrial3Standard: {
      tryons: 3,
      fashnCostUsdCents: freeFashnUsd,
      fashnCostEurCents: freeFashnEur,
      storageCostEurCents: freeStorageEur,
      totalVariableCostEurCents: round2(freeFashnEur + freeStorageEur),
    },
  };
}

export function hdCreditsForConfig(mode: FashnMaxMode = 'balanced', resolution: FashnMaxResolution = '1k'): number {
  return FASHN_MAX_CREDITS[mode][resolution];
}

export interface PackEconomicsBreakdown {
  id: string;
  name: string;
  credits: number;
  priceCents: number;
  currency: string;
  pricePerTryonCents: number;
  savingsVsBasePct: number;
  savingsVsBaseCents: number;
  isBestValue: boolean;
  exVatCents: number;
  vatCents: number;
  fashnStandardCostEurCents: number;
  storageCostEurCents: number;
  stylistEstimateEurCents: number;
  channels: {
    webStripe: {
      paymentFeeCents: number;
      contributionMarginCents: number;
      contributionMarginPctOfExVat: number;
      marginAfterUserFreeTrialCents: number;
    };
    iosSmallBusiness15: {
      paymentFeeCents: number;
      contributionMarginCents: number;
      contributionMarginPctOfExVat: number;
      marginAfterUserFreeTrialCents: number;
    };
    iosStandardEu26: {
      paymentFeeCents: number;
      contributionMarginCents: number;
      contributionMarginPctOfExVat: number;
      marginAfterUserFreeTrialCents: number;
    };
  };
  disclaimer: string;
}

export interface SubscriptionScenarioEconomics {
  scenario: 'standard_only' | 'mixed_30_std_10_hd' | 'hd_balanced_only';
  label: string;
  fashnCreditsUsed: number;
  fashnCostUsdCents: number;
  fashnCostEurCents: number;
  storageCostEurCents: number;
  stylistCostEurCents: number;
  totalVariableCostEurCents: number;
  channels: {
    webStripe: { paymentFeeCents: number; contributionMarginCents: number; contributionMarginPctOfExVat: number };
    iosSmallBusiness15: { paymentFeeCents: number; contributionMarginCents: number; contributionMarginPctOfExVat: number };
    iosStandardEu26: { paymentFeeCents: number; contributionMarginCents: number; contributionMarginPctOfExVat: number };
  };
}

export interface SubscriptionEconomics {
  planId: string;
  name: string;
  priceCents: number;
  includedGenerations: number;
  exVatCents: number;
  vatCents: number;
  scenarios: SubscriptionScenarioEconomics[];
  recommendation: string;
}

export function computePackEconomics(
  pack: { id: string; name: string; priceCents: number; credits: number; currency: string },
  basePricePerCreditCents: number,
  bestPackId: string,
  a: Partial<EconomicsAssumptions> = {}
): PackEconomicsBreakdown {
  const assumptions = { ...DEFAULT_ASSUMPTIONS, ...a };
  const units = unitTryOnCosts(assumptions);
  const pricePerTryonCents = pack.credits > 0 ? round2(pack.priceCents / pack.credits) : 0;
  const savingsVsBasePct =
    basePricePerCreditCents > 0 && pricePerTryonCents > 0
      ? Math.max(0, Math.round(((basePricePerCreditCents - pricePerTryonCents) / basePricePerCreditCents) * 100))
      : 0;
  const savingsVsBaseCents =
    basePricePerCreditCents > 0 && pack.credits > 0
      ? Math.max(0, Math.round(pack.credits * basePricePerCreditCents - pack.priceCents))
      : 0;

  const { exVatCents, vatCents } = splitVat(pack.priceCents, assumptions.vatRate);
  const fashnStandardCostEurCents = round2(pack.credits * units.standard.fashnCostEurCents);
  const storageCostEurCents = round2(pack.credits * assumptions.storageCostPerTryonEurCents);
  const stylistEstimateEurCents = round2(pack.credits * assumptions.stylistCostPerTryonEurCents);
  const variableCosts = fashnStandardCostEurCents + storageCostEurCents + stylistEstimateEurCents;
  const freeTrialCost = units.freeTrial3Standard.totalVariableCostEurCents;

  const channelCalc = (feeCents: number) => {
    const contributionMarginCents = round2(exVatCents - feeCents - variableCosts);
    const contributionMarginPctOfExVat = exVatCents > 0 ? round2((contributionMarginCents / exVatCents) * 100) : 0;
    return {
      paymentFeeCents: feeCents,
      contributionMarginCents,
      contributionMarginPctOfExVat,
      marginAfterUserFreeTrialCents: round2(contributionMarginCents - freeTrialCost),
    };
  };

  return {
    id: pack.id,
    name: pack.name,
    credits: pack.credits,
    priceCents: pack.priceCents,
    currency: pack.currency,
    pricePerTryonCents,
    savingsVsBasePct,
    savingsVsBaseCents,
    isBestValue: pack.id === bestPackId,
    exVatCents,
    vatCents,
    fashnStandardCostEurCents,
    storageCostEurCents,
    stylistEstimateEurCents,
    channels: {
      webStripe: channelCalc(stripeFeeCents(pack.priceCents)),
      iosSmallBusiness15: channelCalc(appleIapFeeCents(pack.priceCents, assumptions.vatRate, APPLE_SMALL_BUSINESS_RATE)),
      iosStandardEu26: channelCalc(appleIapFeeCents(pack.priceCents, assumptions.vatRate, APPLE_EU_STANDARD_RATE)),
    },
    disclaimer:
      'Marge contributive restante après TVA, frais de paiement, coût FASHN, styliste IA et stockage variable estimé. Ne constitue pas un bénéfice net (hors coûts fixes infra, essais gratuits des utilisateurs non convertis et impôts).',
  };
}

/**
 * Calcule le coût réel et la rentabilité de la formule Premium (7,99 €/mois · 40 générations)
 * selon que les générations sont en Standard (1 crédit FASHN) ou en HD (2 crédits FASHN).
 */
export function computeSubscriptionEconomics(
  priceCents = 799,
  includedGenerations = 40,
  a: Partial<EconomicsAssumptions> = {}
): SubscriptionEconomics {
  const assumptions = { ...DEFAULT_ASSUMPTIONS, ...a };
  const units = unitTryOnCosts(assumptions);
  const { exVatCents, vatCents } = splitVat(priceCents, assumptions.vatRate);
  const storageCostEurCents = round2(includedGenerations * assumptions.storageCostPerTryonEurCents);
  const stylistCostEurCents = 25;

  const stripeFee = stripeFeeCents(priceCents);
  const ios15Fee = appleIapFeeCents(priceCents, assumptions.vatRate, APPLE_SMALL_BUSINESS_RATE);
  const ios26Fee = appleIapFeeCents(priceCents, assumptions.vatRate, APPLE_EU_STANDARD_RATE);

  const buildScenario = (
    scenario: SubscriptionScenarioEconomics['scenario'],
    label: string,
    fashnCreditsUsed: number
  ): SubscriptionScenarioEconomics => {
    const fashnCostUsdCents = round2(fashnCreditsUsed * FASHN_CREDIT_PRICE_USD * 100);
    const fashnCostEurCents = round2(fashnCreditsUsed * units.standard.fashnCostEurCents);
    const totalVariableCostEurCents = round2(fashnCostEurCents + storageCostEurCents + stylistCostEurCents);
    const ch = (feeCents: number) => {
      const margin = round2(exVatCents - feeCents - totalVariableCostEurCents);
      return {
        paymentFeeCents: feeCents,
        contributionMarginCents: margin,
        contributionMarginPctOfExVat: exVatCents > 0 ? round2((margin / exVatCents) * 100) : 0,
      };
    };
    return {
      scenario,
      label,
      fashnCreditsUsed,
      fashnCostUsdCents,
      fashnCostEurCents,
      storageCostEurCents,
      stylistCostEurCents,
      totalVariableCostEurCents,
      channels: {
        webStripe: ch(stripeFee),
        iosSmallBusiness15: ch(ios15Fee),
        iosStandardEu26: ch(ios26Fee),
      },
    };
  };

  return {
    planId: 'premium_monthly',
    name: 'Premium mensuel (non activé)',
    priceCents,
    includedGenerations,
    exVatCents,
    vatCents,
    scenarios: [
      buildScenario('standard_only', '40 essayages Standard (1 crédit FASHN/essai)', includedGenerations),
      buildScenario('mixed_30_std_10_hd', 'Mixte : 30 Standard + 10 HD Balanced 1K', 30 + 10 * 2),
      buildScenario('hd_balanced_only', '40 essayages HD Balanced 1K (2 crédits FASHN/essai)', includedGenerations * 2),
    ],
    recommendation:
      'À 7,99 €/mois, la formule n’est rentable qu’en mode Standard (marge de 1,72 € à 3,08 € à 100 % d’usage). En HD (2 crédits FASHN+), la marge devient négative sur iOS (-0,31 € à -1,04 €). Ne jamais activer sans limiter à 40 crédits décomptés.',
  };
}

export function roundMetric(v: number): number {
  return round4(v);
}
