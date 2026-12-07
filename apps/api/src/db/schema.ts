import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ------------------------------------------------------------------ types JSONB
export interface DetectionInfo {
  source: 'local-model' | 'llm-vision' | 'manual';
  type?: string;
  category?: string;
  color?: string;
  colorHex?: string;
  confidence?: number;
  colorConfidence?: number;
  model?: string;
  raw?: unknown;
}

export interface TryOnGarmentRef {
  garmentId: string;
  fileId: string | null;
  category: string;
  name: string;
}

export interface TryOnStep {
  index: number;
  /** Rang de la tentative pour cette étape : 0 = fournisseur choisi, 1+ = fournisseur de repli. */
  attempt?: number;
  provider: string;
  model: string;
  status: 'succeeded' | 'failed';
  durationMs: number;
  /** Coût de l'appel en centimes USD (quatre décimales). */
  costCents: number;
  /** Faux si le fournisseur a pu facturer l'appel sans que le montant puisse être vérifié. */
  costCertain?: boolean;
  /** Crédits consommés chez le fournisseur, lorsqu'il facture en crédits. */
  credits?: number;
  /** Détail du calcul du coût. */
  costBasis?: string;
  providerJobId?: string;
  error?: string;
}

export interface StylistProposal {
  title: string;
  garmentIds: string[];
  explanation: string;
  occasion?: string;
}

export type OutfitSource = 'manual' | 'stylist' | 'suggestion';
export type FileKind = 'garment' | 'person' | 'tryon';
export type PlanKind = 'free' | 'subscription' | 'pack';
export type LedgerReason = 'purchase' | 'subscription' | 'tryon' | 'refund' | 'admin' | 'welcome' | 'referral';
export type JobStatus = 'queued' | 'processing' | 'succeeded' | 'failed';

// ------------------------------------------------------------------ comptes
export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    displayName: text('display_name').notNull().default(''),
    role: text('role').$type<'user' | 'admin'>().notNull().default('user'),
    status: text('status').$type<'active' | 'suspended'>().notNull().default('active'),
    plan: text('plan').$type<'free' | 'premium'>().notNull().default('free'),
    planExpiresAt: timestamp('plan_expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  },
  (t) => [uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`)]
);

// Codes d'invitation à usage unique pour protéger les inscriptions (lien public).
export const invitationCodes = pgTable(
  'invitation_codes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    code: text('code').notNull().unique(),
    email: text('email'), // si renseigné, le code n'est valable que pour cette adresse
    usedBy: uuid('used_by').references(() => users.id, { onDelete: 'set null' }),
    usedAt: timestamp('used_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('invitation_codes_code_idx').on(t.code)]
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    userAgent: text('user_agent'),
    ip: text('ip'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('sessions_token_hash_idx').on(t.tokenHash), index('sessions_user_idx').on(t.userId)]
);

export const passwordResetTokens = pgTable(
  'password_reset_tokens',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('password_reset_token_hash_idx').on(t.tokenHash)]
);

export const userPreferences = pgTable('user_preferences', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  theme: text('theme').$type<'system' | 'light' | 'dark'>().notNull().default('system'),
  accent: text('accent').notNull().default('safran'),
  personalizationEnabled: boolean('personalization_enabled').notNull().default(true),
  locale: text('locale').notNull().default('fr'),
  favoriteColors: jsonb('favorite_colors').$type<string[]>().notNull().default([]),
  favoriteBrands: jsonb('favorite_brands').$type<string[]>().notNull().default([]),
  preferredStyles: jsonb('preferred_styles').$type<string[]>().notNull().default([]),
  sizes: jsonb('sizes').$type<Record<string, string>>().notNull().default({}),
  notifications: jsonb('notifications').$type<Record<string, boolean>>().notNull().default({}),
  /** Réglages fins des recommandations (types activés/désactivés), ex. { unworn: false }. */
  recommendationPrefs: jsonb('recommendation_prefs').$type<Record<string, boolean>>().notNull().default({}),
  onboardingCompleted: boolean('onboarding_completed').notNull().default(false),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const consents = pgTable(
  'consents',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    granted: boolean('granted').notNull(),
    version: text('version').notNull(),
    ip: text('ip'),
    grantedAt: timestamp('granted_at', { withTimezone: true }).defaultNow().notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('consents_user_idx').on(t.userId)]
);

// ------------------------------------------------------------------ fichiers privés
export const files = pgTable(
  'files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ownerId: uuid('owner_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<FileKind>().notNull(),
    storageKey: text('storage_key').notNull(),
    mimeType: text('mime_type').notNull(),
    width: integer('width'),
    height: integer('height'),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('files_owner_idx').on(t.ownerId)]
);

// ------------------------------------------------------------------ dressing
export const customCategories = pgTable(
  'custom_categories',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('custom_categories_user_slug_idx').on(t.userId, t.slug)]
);

export const garments = pgTable(
  'garments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id').references(() => files.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    category: text('category').notNull(),
    type: text('type'),
    color: text('color'),
    colorHex: text('color_hex'),
    brand: text('brand'),
    priceCents: integer('price_cents'),
    currency: text('currency').notNull().default('EUR'),
    size: text('size'),
    season: text('season'),
    occasions: jsonb('occasions').$type<string[]>().notNull().default([]),
    notes: text('notes'),
    isFavorite: boolean('is_favorite').notNull().default(false),
    detection: jsonb('detection').$type<DetectionInfo | null>(),
    wearCount: integer('wear_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('garments_user_idx').on(t.userId), index('garments_user_category_idx').on(t.userId, t.category)]
);

export const outfits = pgTable(
  'outfits',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    occasion: text('occasion'),
    season: text('season'),
    notes: text('notes'),
    isFavorite: boolean('is_favorite').notNull().default(false),
    source: text('source').$type<OutfitSource>().notNull().default('manual'),
    explanation: text('explanation'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('outfits_user_idx').on(t.userId)]
);

export const outfitItems = pgTable(
  'outfit_items',
  {
    outfitId: uuid('outfit_id')
      .notNull()
      .references(() => outfits.id, { onDelete: 'cascade' }),
    garmentId: uuid('garment_id')
      .notNull()
      .references(() => garments.id, { onDelete: 'cascade' }),
    slot: text('slot').notNull(),
    position: integer('position').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.outfitId, t.garmentId] }), index('outfit_items_garment_idx').on(t.garmentId)]
);

// ------------------------------------------------------------------ essayage virtuel
export const personPhotos = pgTable(
  'person_photos',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    label: text('label').notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('person_photos_user_idx').on(t.userId)]
);

export const tryonJobs = pgTable(
  'tryon_jobs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    // Nullable : la suppression d'une photo personnelle ne doit pas effacer les essayages déjà réalisés
    // (ni leur image résultat). Le travail conserve alors sa référence à rien et ne peut plus être relancé.
    personFileId: uuid('person_file_id').references(() => files.id, { onDelete: 'set null' }),
    status: text('status').$type<JobStatus>().notNull().default('queued'),
    provider: text('provider'),
    model: text('model'),
    garments: jsonb('garments').$type<TryOnGarmentRef[]>().notNull().default([]),
    resultFileId: uuid('result_file_id').references(() => files.id, { onDelete: 'set null' }),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    generations: integer('generations').notNull().default(0),
    // Coûts en centimes USD avec quatre décimales (0,075 USD = 7,5 centimes) : un entier perdrait la précision.
    estimatedCostCents: numeric('estimated_cost_cents', { precision: 14, scale: 4, mode: 'number' }).notNull().default(0),
    /** Somme des coûts certains (consommation renvoyée par le fournisseur ou tarif déterministe). */
    actualCostCents: numeric('actual_cost_cents', { precision: 14, scale: 4, mode: 'number' }),
    /** Somme des coûts que le fournisseur a pu facturer sans que l'on puisse le vérifier (délai, coupure, 200 sans image). */
    uncertainCostCents: numeric('uncertain_cost_cents', { precision: 14, scale: 4, mode: 'number' }),
    creditsCharged: integer('credits_charged').notNull().default(0),
    usedFreeQuota: boolean('used_free_quota').notNull().default(false),
    reservationId: uuid('reservation_id'),
    steps: jsonb('steps').$type<TryOnStep[]>().notNull().default([]),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * Date de suppression par l'utilisateur : l'image résultat est effacée, la ligne est conservée
     * pour que la dépense et le quota consommés restent exacts. Les travaux supprimés sont masqués.
     */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('tryon_jobs_user_idx').on(t.userId), index('tryon_jobs_status_idx').on(t.status)]
);

// ------------------------------------------------------------------ crédits & paiements
export const creditLedger = pgTable(
  'credit_ledger',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    delta: integer('delta').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    reason: text('reason').$type<LedgerReason>().notNull(),
    referenceType: text('reference_type'),
    referenceId: text('reference_id'),
    idempotencyKey: text('idempotency_key').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('credit_ledger_idem_idx').on(t.idempotencyKey), index('credit_ledger_user_idx').on(t.userId)]
);

export const creditReservations = pgTable(
  'credit_reservations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    jobId: uuid('job_id').references(() => tryonJobs.id, { onDelete: 'set null' }),
    amount: integer('amount').notNull(),
    status: text('status').$type<'held' | 'captured' | 'released'>().notNull().default('held'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('credit_reservations_user_idx').on(t.userId), index('credit_reservations_job_idx').on(t.jobId)]
);

export const plans = pgTable('plans', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  kind: text('kind').$type<PlanKind>().notNull(),
  priceCents: integer('price_cents').notNull(),
  currency: text('currency').notNull().default('EUR'),
  interval: text('interval'),
  credits: integer('credits').notNull().default(0),
  monthlyGenerations: integer('monthly_generations'),
  features: jsonb('features').$type<string[]>().notNull().default([]),
  isActive: boolean('is_active').notNull().default(true),
  isHypothesis: boolean('is_hypothesis').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const payments = pgTable(
  'payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    planId: text('plan_id').references(() => plans.id),
    amountCents: integer('amount_cents').notNull(),
    stripeFeeCents: integer('stripe_fee_cents'),
    vatCents: integer('vat_cents'),
    netCents: integer('net_cents'),
    refundedCents: integer('refunded_cents').notNull().default(0),
    currency: text('currency').notNull(),
    status: text('status').$type<'pending' | 'succeeded' | 'failed' | 'refunded'>().notNull(),
    paymentIntentId: text('payment_intent_id'),
    chargeId: text('charge_id'),
    paymentMethodType: text('payment_method_type'),
    receiptUrl: text('receipt_url'),
    failureCode: text('failure_code'),
    failureMessage: text('failure_message'),
    refundedAt: timestamp('refunded_at', { withTimezone: true }),
    livemode: boolean('livemode').notNull().default(false),
    idempotencyKey: text('idempotency_key').notNull(),
    raw: jsonb('raw'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('payments_idem_idx').on(t.idempotencyKey),
    uniqueIndex('payments_provider_ext_idx').on(t.provider, t.externalId),
    index('payments_user_idx').on(t.userId),
    index('payments_pi_idx').on(t.paymentIntentId),
  ]
);

export const stripeWebhookEvents = pgTable('stripe_webhook_events', {
  eventId: text('event_id').primaryKey(),
  type: text('type').notNull(),
  livemode: boolean('livemode').notNull().default(false),
  processedAt: timestamp('processed_at', { withTimezone: true }).defaultNow().notNull(),
});

export const payouts = pgTable(
  'payouts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    provider: text('provider').notNull().default('stripe'),
    externalId: text('external_id').notNull(),
    amountCents: integer('amount_cents').notNull(),
    currency: text('currency').notNull().default('EUR'),
    status: text('status').$type<'pending' | 'in_transit' | 'paid' | 'failed' | 'canceled'>().notNull(),
    arrivalDate: timestamp('arrival_date', { withTimezone: true }),
    method: text('method'),
    destinationSummary: text('destination_summary'),
    failureCode: text('failure_code'),
    failureMessage: text('failure_message'),
    livemode: boolean('livemode').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('payouts_provider_ext_idx').on(t.provider, t.externalId), index('payouts_arrival_idx').on(t.arrivalDate)]
);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    externalId: text('external_id').notNull(),
    planId: text('plan_id').references(() => plans.id),
    status: text('status').$type<'active' | 'canceled' | 'expired'>().notNull(),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('subscriptions_provider_ext_idx').on(t.provider, t.externalId), index('subscriptions_user_idx').on(t.userId)]
);

// ------------------------------------------------------------------ fournisseurs IA & configuration
export const providerConfigs = pgTable(
  'provider_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    kind: text('kind').$type<'tryon' | 'llm'>().notNull(),
    provider: text('provider').notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    isDefault: boolean('is_default').notNull().default(false),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    secretEnc: text('secret_enc'),
    /** Coût forcé par l'administrateur (centimes USD) ; nul = grille tarifaire du catalogue. */
    costPerGenerationCents: numeric('cost_per_generation_cents', { precision: 14, scale: 4, mode: 'number' }),
    currency: text('currency').notNull().default('USD'),
    dataRetention: text('data_retention').notNull().default(''),
    trainsOnData: boolean('trains_on_data').notNull().default(false),
    notes: text('notes').notNull().default(''),
    updatedBy: uuid('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('provider_kind_provider_idx').on(t.kind, t.provider)]
);

export const aiUsageLogs = pgTable(
  'ai_usage_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    kind: text('kind').notNull(),
    provider: text('provider').notNull(),
    model: text('model'),
    jobId: uuid('job_id'),
    status: text('status').notNull(),
    durationMs: integer('duration_ms'),
    costCents: numeric('cost_cents', { precision: 14, scale: 4, mode: 'number' }).notNull().default(0),
    /** Faux si le fournisseur a pu facturer un montant que l'on ne peut pas vérifier. */
    costCertain: boolean('cost_certain').notNull().default(true),
    /** Origine du montant : consommation renvoyée par le fournisseur, tarif publié, coût forcé… */
    costBasis: text('cost_basis'),
    currency: text('currency').notNull().default('USD'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    errorCode: text('error_code'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('ai_usage_created_idx').on(t.createdAt), index('ai_usage_user_idx').on(t.userId)]
);

export const errorLogs = pgTable(
  'error_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    level: text('level').notNull(),
    code: text('code'),
    message: text('message').notNull(),
    route: text('route'),
    userId: uuid('user_id'),
    context: jsonb('context'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('error_logs_created_idx').on(t.createdAt)]
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorUserId: uuid('actor_user_id'),
    action: text('action').notNull(),
    targetType: text('target_type'),
    targetId: text('target_id'),
    metadata: jsonb('metadata'),
    ip: text('ip'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('audit_logs_created_idx').on(t.createdAt)]
);

export const featureFlags = pgTable('feature_flags', {
  key: text('key').primaryKey(),
  enabled: boolean('enabled').notNull().default(true),
  description: text('description').notNull().default(''),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// ------------------------------------------------------------------ styliste
export const stylistMessages = pgTable(
  'stylist_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    content: text('content').notNull(),
    engine: text('engine'),
    proposals: jsonb('proposals').$type<StylistProposal[]>().notNull().default([]),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('stylist_messages_user_idx').on(t.userId)]
);

// ------------------------------------------------------------------ shopping
export const shoppingSources = pgTable(
  'shopping_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    kind: text('kind').$type<'ebay' | 'feed'>().notNull(),
    isEnabled: boolean('is_enabled').notNull().default(false),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    secretEnc: text('secret_enc'),
    status: text('status').$type<'connected' | 'error' | 'never_synced'>().notNull().default('never_synced'),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    lastError: text('last_error'),
    productCount: integer('product_count').notNull().default(0),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  // Une source par couple (kind, name) : le seed s'appuie sur cette contrainte pour rester idempotent.
  (t) => [unique('shopping_sources_kind_name_unique').on(t.kind, t.name)]
);

export const products = pgTable(
  'products',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    sourceId: uuid('source_id').references(() => shoppingSources.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    title: text('title').notNull(),
    brand: text('brand'),
    category: text('category'),
    type: text('type'),
    color: text('color'),
    colorHex: text('color_hex'),
    description: text('description'),
    imageUrl: text('image_url'),
    productUrl: text('product_url').notNull(),
    currency: text('currency').notNull().default('EUR'),
    minPriceCents: integer('min_price_cents'),
    offerCount: integer('offer_count').notNull().default(0),
    raw: jsonb('raw'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('products_source_ext_idx').on(t.sourceId, t.externalId),
    index('products_category_idx').on(t.category),
    index('products_brand_idx').on(t.brand),
  ]
);

export const offers = pgTable(
  'offers',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    shopName: text('shop_name').notNull(),
    shopId: text('shop_id').notNull(),
    priceCents: integer('price_cents').notNull(),
    previousPriceCents: integer('previous_price_cents'),
    shippingCents: integer('shipping_cents'),
    currency: text('currency').notNull().default('EUR'),
    availability: text('availability').$type<'in_stock' | 'out_of_stock' | 'unknown'>().notNull().default('unknown'),
    availabilityVerified: boolean('availability_verified').notNull().default(false),
    offerUrl: text('offer_url').notNull(),
    affiliateUrl: text('affiliate_url'),
    sourceVerifiedAt: timestamp('source_verified_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('offers_product_shop_idx').on(t.productId, t.shopId), index('offers_product_idx').on(t.productId)]
);

export const shoppingFavorites = pgTable(
  'shopping_favorites',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    productId: uuid('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.productId] })]
);

export const searchEvents = pgTable(
  'search_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').$type<'search' | 'view' | 'favorite'>().notNull(),
    query: text('query'),
    category: text('category'),
    color: text('color'),
    brand: text('brand'),
    productId: uuid('product_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index('search_events_user_idx').on(t.userId)]
);

// ------------------------------------------------------------------ anti-abus, parrainage & avis authentiques
export const freeTrialClaims = pgTable(
  'free_trial_claims',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    canonicalEmailHash: text('canonical_email_hash').notNull(),
    ipHash: text('ip_hash').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    eligible: boolean('eligible').notNull().default(true),
    reason: text('reason').notNull().default('eligible'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index('free_trial_claims_email_idx').on(t.canonicalEmailHash),
    index('free_trial_claims_ip_idx').on(t.ipHash),
    index('free_trial_claims_user_idx').on(t.userId),
  ]
);

export const referralCodes = pgTable(
  'referral_codes',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('referral_codes_code_idx').on(t.code)]
);

export const referrals = pgTable(
  'referrals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    referrerUserId: uuid('referrer_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    referredUserId: uuid('referred_user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    code: text('code').notNull(),
    status: text('status').$type<'pending' | 'rewarded' | 'blocked'>().notNull().default('pending'),
    referrerCredits: integer('referrer_credits').notNull().default(2),
    refereeCredits: integer('referee_credits').notNull().default(1),
    blockReason: text('block_reason'),
    rewardedAt: timestamp('rewarded_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex('referrals_referred_idx').on(t.referredUserId),
    index('referrals_referrer_idx').on(t.referrerUserId),
  ]
);

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorName: text('author_name').notNull(),
    rating: integer('rating').notNull(),
    comment: text('comment').notNull(),
    verifiedTryonsCount: integer('verified_tryons_count').notNull().default(0),
    isPublished: boolean('is_published').notNull().default(true),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [uniqueIndex('reviews_user_idx').on(t.userId)]
);
