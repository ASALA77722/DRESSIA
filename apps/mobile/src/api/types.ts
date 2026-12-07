export interface User {
  id: string;
  email: string;
  displayName: string;
  role: 'user' | 'admin';
  plan: 'free' | 'premium';
  planExpiresAt: string | null;
  createdAt: string;
}

export interface Preferences {
  userId: string;
  theme: 'system' | 'light' | 'dark';
  accent: string;
  personalizationEnabled: boolean;
  locale: string;
  favoriteColors: string[];
  favoriteBrands: string[];
  preferredStyles: string[];
  sizes: Record<string, string>;
  notifications: Record<string, boolean>;
  recommendationPrefs: Record<string, boolean>;
  onboardingCompleted: boolean;
}

export interface Credits {
  balance: number;
  held: number;
  available: number;
}

export interface AccountSummary {
  user: User;
  preferences: Preferences | null;
  credits: Credits;
  freeTrialEligible?: boolean;
  flags: Record<string, boolean>;
  termsVersion: string;
  privacyVersion: string;
}

export interface AuthResponse extends AccountSummary {
  token: string;
  expiresAt: string;
}

export interface FileDto {
  id: string;
  kind: 'garment' | 'person' | 'tryon';
  mimeType: string;
  width: number | null;
  height: number | null;
  sizeBytes: number;
  createdAt: string;
  url: string;
  signedUrl: string;
}

export interface Garment {
  id: string;
  fileId: string | null;
  name: string;
  category: string;
  type: string | null;
  color: string | null;
  colorHex: string | null;
  brand: string | null;
  priceCents: number | null;
  currency: string;
  size: string | null;
  season: string | null;
  occasions: string[];
  notes: string | null;
  isFavorite: boolean;
  wearCount: number;
  slot: string;
  imageUrl: string | null;
  signedUrl: string | null;
  createdAt: string;
}

export interface CategoryDef {
  slug: string;
  label: string;
  slot: string;
}

export interface CustomCategory {
  id: string;
  slug: string;
  label: string;
  slot: string;
}

export interface Catalog {
  categories: CategoryDef[];
  slots: Array<{ slug: string; label: string }>;
  colors: Array<{ slug: string; label: string; hex: string }>;
  seasons: Array<{ slug: string; label: string }>;
  occasions: Array<{ slug: string; label: string }>;
  accents: Array<{ slug: string; label: string; hex: string }>;
}

export interface Analysis {
  type: string | null;
  category: string | null;
  typeConfidence: number;
  color: string;
  colorLabel: string;
  colorHex: string;
  colorConfidence: number;
  source: string;
  model: string | null;
  alternatives: Array<{ type: string; category: string; confidence: number }>;
}

export interface OutfitItem {
  slot: string;
  position: number;
  garment: Garment;
}

export interface Outfit {
  id: string;
  name: string;
  occasion: string | null;
  season: string | null;
  notes: string | null;
  isFavorite: boolean;
  source: string;
  explanation: string | null;
  items: OutfitItem[];
  createdAt: string;
}

export interface Proposal {
  title: string;
  garmentIds: string[];
  explanation: string;
  score?: number;
  occasion?: string | null;
  season?: string | null;
  garments?: Garment[];
}

export interface TryOnStep {
  index: number;
  /** Rang de la tentative : 0 = fournisseur choisi, 1+ = fournisseur de repli. */
  attempt?: number;
  provider: string;
  model: string;
  status: 'succeeded' | 'failed';
  durationMs: number;
  costCents: number;
  /** Faux si le fournisseur a pu facturer l'appel sans que le montant puisse être vérifié. */
  costCertain?: boolean;
  credits?: number;
  costBasis?: string;
  error?: string;
}

export interface TryOnJob {
  id: string;
  status: 'queued' | 'processing' | 'succeeded' | 'failed';
  provider: string | null;
  model: string | null;
  garments: Array<{ garmentId: string; fileId: string | null; category: string; name: string }>;
  /** Null si la photo personnelle utilisée a été supprimée depuis. */
  personUrl: string | null;
  resultUrl: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  generations: number;
  creditsCharged: number;
  usedFreeQuota: boolean;
  /** Résultat produit par le faux fournisseur local (outil de test), sans appel externe. */
  simulated: boolean;
  steps: TryOnStep[];
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface TryOnProviderStatus {
  provider: string;
  label: string;
  ready: boolean;
  /** Fournisseur local de test : aucun envoi de photo, aucun coût. */
  simulated: boolean;
  multiGarment: boolean;
  supportedSlots: string[];
  costPerGenerationCents: number;
  creditsPerGeneration?: number;
  isHd?: boolean;
  costBasis: string;
  currency: string;
  dataRetention: string | null;
  trainsOnData: boolean;
}

export interface TryOnStatus {
  enabled: boolean;
  available: boolean;
  spendLocked: boolean;
  /** Plafond de dépense mensuel atteint : aucun nouvel appel externe. */
  spendCapReached: boolean;
  /** Tous les fournisseurs opérationnels sont des outils de test locaux. */
  simulated: boolean;
  routing: { multiGarment: string | null; fallbacks: string[] };
  providers: TryOnProviderStatus[];
  message: string | null;
}

export interface PersonPhoto {
  id: string;
  fileId: string;
  label: string;
  isDefault: boolean;
  createdAt: string;
  file: FileDto;
}

export interface StylistMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  engine: string | null;
  proposals: Proposal[];
  createdAt: string;
}

export interface Offer {
  id: string;
  shopName: string;
  priceCents: number;
  previousPriceCents: number | null;
  shippingCents: number | null;
  currency: string;
  availability: 'in_stock' | 'out_of_stock' | 'unknown';
  availabilityVerified: boolean;
  offerUrl: string;
  affiliateUrl: string | null;
  sourceVerifiedAt: string;
}

export interface Product {
  id: string;
  title: string;
  brand: string | null;
  category: string | null;
  color: string | null;
  imageUrl: string | null;
  productUrl: string;
  currency: string;
  minPriceCents: number | null;
  offerCount: number;
  isFavorite: boolean;
  source: string;
  offers: Offer[];
}

export interface SearchResult {
  query: string;
  total: number;
  source: { name: string; kind: string; marketplace: string; verifiedAt: string };
  products: Product[];
  notice: string;
  detected?: { type: string | null; category: string | null; color: string; colorLabel: string; confidence: number };
}

export interface ChannelEconomics {
  paymentFeeCents: number;
  contributionMarginCents: number;
  contributionMarginPctOfExVat: number;
  marginAfterUserFreeTrialCents: number;
}

export interface PackEconomics {
  id?: string;
  planId?: string;
  name: string;
  credits: number;
  priceCents: number;
  currency: string;
  pricePerTryonCents: number;
  savingsVsBasePct: number;
  savingsVsBaseCents?: number;
  isBestValue: boolean;
  exVatCents?: number;
  vatCents?: number;
  channels: {
    webStripe: ChannelEconomics;
    iosSmallBusiness15: ChannelEconomics;
    iosStandardEu26: ChannelEconomics;
  };
  disclaimer: string;
}

export interface SubscriptionEconomics {
  planId: string;
  name: string;
  priceCents: number;
  includedGenerations: number;
  exVatCents: number;
  vatCents: number;
  scenarios: Array<{
    scenario: string;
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
  }>;
  recommendation: string;
}

export interface Plan {
  id: string;
  name: string;
  kind: 'free' | 'subscription' | 'pack';
  priceCents: number;
  currency: string;
  interval: string | null;
  credits: number;
  monthlyGenerations: number | null;
  features: string[];
  isActive: boolean;
  isHypothesis: boolean;
  economics?: PackEconomics | null;
}

export interface ReferralSummary {
  code: string;
  maxRewarded: number;
  rewardedCount: number;
  pendingCount: number;
  remainingRewardSlots: number;
  referrerRewardCredits: number;
  refereeRewardCredits: number;
  claimedByMe: {
    id: string;
    status: string;
    referrerCredits: number;
    refereeCredits: number;
    rewardedAt: string | null;
  } | null;
}

export interface ReviewDto {
  id: string;
  authorName: string;
  rating: number;
  comment: string;
  verifiedTryonsCount: number;
  createdAt: string;
}

export interface ReviewsResponse {
  reviews: ReviewDto[];
  averageRating: number | null;
  totalCount: number;
  canReview: boolean;
  succeededTryons: number;
  myReview: ReviewDto | null;
}

export interface LedgerEntry {
  id: string;
  delta: number;
  balanceAfter: number;
  reason: string;
  description: string | null;
  createdAt: string;
}

export interface HomeData {
  brand: string;
  counts: { garments: number; outfits: number; favorites: number };
  quickActions: {
    tryon: { available: boolean; label: string };
    wardrobe: { available: boolean; label: string };
    stylist: { available: boolean; llm: boolean; label: string };
    shopping: { available: boolean; label: string };
  };
  quota: { plan: 'free' | 'premium'; limit: number; used: number; remaining: number; oneTime?: boolean; eligible?: boolean };
  credits: Credits;
  suggestions: { enabled: boolean; engine: string; proposals: Proposal[]; reason: string | null };
  recentTryons: TryOnJob[];
  recommendations: {
    enabled: boolean;
    items: Array<{
      type: string;
      title: string;
      message: string;
      garmentIds: string[];
      action: string;
      slot?: string;
      garments: Garment[];
    }>;
  };
  recentGarments: Garment[];
}
