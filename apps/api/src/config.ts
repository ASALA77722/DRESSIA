import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().optional(),
  PGLITE_DATA_DIR: z.string().default('./data/pglite'),
  JWT_SECRET: z.string().min(32).optional(),
  APP_ENCRYPTION_KEY: z.string().min(32).optional(),
  STORAGE_DRIVER: z.enum(['local', 'supabase']).default('local'),
  STORAGE_DIR: z.string().default('./data/uploads'),
  SUPABASE_URL: z.string().optional(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().optional(),
  SUPABASE_STORAGE_BUCKET: z.string().min(1).default('dressia-uploads'),
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:8081,http://localhost:19006,http://localhost:4000,http://127.0.0.1:8081'),
  WEB_DIST: z.string().optional(),
  PUBLIC_BASE_URL: z.string().default('http://localhost:4000'),
  ADMIN_EMAILS: z.string().default(''),
  BRAND_NAME: z.string().default('Ourlet'),
  // Secrets de démarrage (optionnels). Les fournisseurs IA se configurent aussi depuis l'administration.
  FASHN_API_KEY: z.string().optional(),
  FAL_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GOOGLE_PROJECT_ID: z.string().optional(),
  GOOGLE_LOCATION: z.string().default('us-central1'),
  GOOGLE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_BASE_URL: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  EBAY_CLIENT_ID: z.string().optional(),
  EBAY_CLIENT_SECRET: z.string().optional(),
  EBAY_MARKETPLACE: z.string().default('EBAY_FR'),
  STRIPE_SECRET_KEY: z.string().optional(),
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  REVENUECAT_WEBHOOK_SECRET: z.string().optional(),
  REVENUECAT_API_KEY: z.string().optional(),
  SMTP_URL: z.string().optional(),
  // Outil de test : autorise le faux fournisseur d'essayage local (aucun appel réseau, aucun coût).
  // Sans effet en production, sauf opt-in explicite via SIMULATED_TRYON=1.
  TRYON_FAKE_PROVIDER: z.enum(['0', '1']).default('0'),
  // Opt-in explicite : autorise le faux fournisseur même en production (double garde, aucun appel réseau).
  SIMULATED_TRYON: z.enum(['0', '1']).default('0'),
});

export type Env = z.infer<typeof envSchema>;

export interface AppConfig {
  env: Env['NODE_ENV'];
  isProduction: boolean;
  port: number;
  host: string;
  databaseUrl?: string;
  pgliteDataDir: string;
  jwtSecret: string;
  encryptionKey: Buffer;
  scryptCost: number;
  storageDriver: 'local' | 'supabase';
  storageDir: string;
  supabaseBucket: string;
  corsOrigins: string[];
  webDist?: string;
  publicBaseUrl: string;
  adminEmails: string[];
  brandName: string;
  termsVersion: string;
  privacyVersion: string;
  /** Le faux fournisseur d'essayage local est-il autorisé ? (variable TRYON_FAKE_PROVIDER=1, jamais en production) */
  allowFakeTryOn: boolean;
  secrets: {
    fashnApiKey?: string;
    falKey?: string;
    geminiApiKey?: string;
    googleProjectId?: string;
    googleLocation?: string;
    googleServiceAccountJson?: string;
    openAiApiKey?: string;
    openAiBaseUrl?: string;
    groqApiKey?: string;
    ebayClientId?: string;
    ebayClientSecret?: string;
    ebayMarketplace?: string;
    stripeSecretKey?: string;
    stripeWebhookSecret?: string;
    revenueCatWebhookSecret?: string;
    revenueCatApiKey?: string;
    smtpUrl?: string;
  };
}

const DEV_SECRET_FILE = resolve(process.cwd(), 'data/.dev-secrets.json');

function loadOrCreateDevSecrets(): { jwtSecret: string; encryptionKeyHex: string } {
  try {
    if (existsSync(DEV_SECRET_FILE)) {
      const parsed = JSON.parse(readFileSync(DEV_SECRET_FILE, 'utf8')) as {
        jwtSecret?: string;
        encryptionKeyHex?: string;
      };
      if (parsed.jwtSecret && parsed.encryptionKeyHex) {
        return { jwtSecret: parsed.jwtSecret, encryptionKeyHex: parsed.encryptionKeyHex };
      }
    }
  } catch {
    // fichier illisible : on régénère
  }
  const fresh = {
    jwtSecret: randomBytes(48).toString('base64url'),
    encryptionKeyHex: randomBytes(32).toString('hex'),
  };
  mkdirSync(dirname(DEV_SECRET_FILE), { recursive: true });
  writeFileSync(DEV_SECRET_FILE, JSON.stringify(fresh, null, 2), { mode: 0o600 });
  return fresh;
}

/**
 * Charge la configuration. En production, JWT_SECRET et APP_ENCRYPTION_KEY sont obligatoires.
 * En développement, des secrets locaux sont générés une fois (data/.dev-secrets.json).
 */
export function loadConfig(overrides: Partial<AppConfig> = {}, rawEnv: NodeJS.ProcessEnv = process.env): AppConfig {
  const env = envSchema.parse(rawEnv);
  const isProduction = env.NODE_ENV === 'production';

  let jwtSecret = env.JWT_SECRET;
  let encryptionKeyHex = env.APP_ENCRYPTION_KEY;
  if (!jwtSecret || !encryptionKeyHex) {
    if (isProduction) {
      throw new Error(
        'Configuration invalide : JWT_SECRET et APP_ENCRYPTION_KEY (32 octets minimum) sont obligatoires en production.'
      );
    }
    if (env.NODE_ENV === 'test') {
      jwtSecret = jwtSecret ?? randomBytes(48).toString('base64url');
      encryptionKeyHex = encryptionKeyHex ?? randomBytes(32).toString('hex');
    } else {
      const dev = loadOrCreateDevSecrets();
      jwtSecret = jwtSecret ?? dev.jwtSecret;
      encryptionKeyHex = encryptionKeyHex ?? dev.encryptionKeyHex;
    }
  }

  const encryptionKey = Buffer.from(encryptionKeyHex, 'hex');
  if (encryptionKey.length !== 32) {
    throw new Error('APP_ENCRYPTION_KEY doit être une clé hexadécimale de 32 octets (64 caractères).');
  }

  if (env.STORAGE_DRIVER === 'supabase' && (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY)) {
    throw new Error('SUPABASE_URL et SUPABASE_SERVICE_ROLE_KEY sont requis lorsque STORAGE_DRIVER=supabase.');
  }

  const config: AppConfig = {
    env: env.NODE_ENV,
    isProduction,
    port: env.PORT,
    host: env.HOST,
    databaseUrl: env.DATABASE_URL,
    pgliteDataDir: env.PGLITE_DATA_DIR,
    jwtSecret: jwtSecret!,
    encryptionKey,
    scryptCost: env.NODE_ENV === 'test' ? 4096 : 32768,
    storageDriver: env.STORAGE_DRIVER,
    storageDir: resolve(env.STORAGE_DIR),
    supabaseBucket: env.SUPABASE_STORAGE_BUCKET,
    corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
    webDist: env.WEB_DIST ? resolve(env.WEB_DIST) : undefined,
    publicBaseUrl: env.PUBLIC_BASE_URL.replace(/\/$/, ''),
    adminEmails: env.ADMIN_EMAILS.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
    brandName: env.BRAND_NAME,
    termsVersion: '1.0',
    privacyVersion: '1.0',
    // Double garde : le faux fournisseur exige TRYON_FAKE_PROVIDER=1 ET, en production, SIMULATED_TRYON=1.
    allowFakeTryOn: env.TRYON_FAKE_PROVIDER === '1' && (!isProduction || env.SIMULATED_TRYON === '1'),
    secrets: {
      fashnApiKey: env.FASHN_API_KEY,
      falKey: env.FAL_KEY,
      geminiApiKey: env.GEMINI_API_KEY,
      googleProjectId: env.GOOGLE_PROJECT_ID,
      googleLocation: env.GOOGLE_LOCATION,
      googleServiceAccountJson: env.GOOGLE_SERVICE_ACCOUNT_JSON,
      openAiApiKey: env.OPENAI_API_KEY,
      openAiBaseUrl: env.OPENAI_BASE_URL,
      groqApiKey: env.GROQ_API_KEY,
      ebayClientId: env.EBAY_CLIENT_ID,
      ebayClientSecret: env.EBAY_CLIENT_SECRET,
      ebayMarketplace: env.EBAY_MARKETPLACE,
      stripeSecretKey: env.STRIPE_SECRET_KEY,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
      revenueCatWebhookSecret: env.REVENUECAT_WEBHOOK_SECRET,
      revenueCatApiKey: env.REVENUECAT_API_KEY,
      smtpUrl: env.SMTP_URL,
    },
    ...overrides,
  };
  return config;
}
