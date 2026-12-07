CREATE TABLE IF NOT EXISTS "free_trial_claims" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "canonical_email_hash" text NOT NULL,
  "ip_hash" text NOT NULL,
  "user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "eligible" boolean DEFAULT true NOT NULL,
  "reason" text DEFAULT 'eligible' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "free_trial_claims_email_idx" ON "free_trial_claims" USING btree ("canonical_email_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "free_trial_claims_ip_idx" ON "free_trial_claims" USING btree ("ip_hash");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "free_trial_claims_user_idx" ON "free_trial_claims" USING btree ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "referral_codes" (
  "user_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "code" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "referral_codes_code_idx" ON "referral_codes" USING btree ("code");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "referrals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "referrer_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "referred_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "code" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "referrer_credits" integer DEFAULT 2 NOT NULL,
  "referee_credits" integer DEFAULT 1 NOT NULL,
  "block_reason" text,
  "rewarded_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "referrals_referred_idx" ON "referrals" USING btree ("referred_user_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "referrals_referrer_idx" ON "referrals" USING btree ("referrer_user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "author_name" text NOT NULL,
  "rating" integer NOT NULL,
  "comment" text NOT NULL,
  "verified_tryons_count" integer DEFAULT 0 NOT NULL,
  "is_published" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reviews_user_idx" ON "reviews" USING btree ("user_id");
--> statement-breakpoint
UPDATE "plans" SET "name" = 'Pack Découverte · 10 crédits', "price_cents" = 199, "credits" = 10, "is_active" = false, "is_hypothesis" = true, "features" = '["10 essayages standard (0,20 € / essayage)","Paiement unique, sans abonnement","Crédits sans date d’expiration"]'::jsonb, "updated_at" = now() WHERE "id" = 'pack_10';
--> statement-breakpoint
UPDATE "plans" SET "name" = 'Pack Garde-robe · 30 crédits', "price_cents" = 499, "credits" = 30, "is_active" = false, "is_hypothesis" = true, "features" = '["30 essayages standard (0,17 € / essayage)","Paiement unique, sans abonnement","Crédits sans date d’expiration"]'::jsonb, "updated_at" = now() WHERE "id" = 'pack_30';
--> statement-breakpoint
UPDATE "plans" SET "name" = 'Pack Atelier · 75 crédits', "price_cents" = 1199, "credits" = 75, "is_active" = false, "is_hypothesis" = true, "features" = '["75 essayages standard (0,16 € / essayage · meilleur prix)","Paiement unique, sans abonnement","Crédits sans date d’expiration"]'::jsonb, "updated_at" = now() WHERE "id" = 'pack_75';
--> statement-breakpoint
UPDATE "plans" SET "features" = '["Dressing personnel illimité","Accès au shopping et styliste à règles","3 essayages gratuits offerts au total (une seule fois)"]'::jsonb, "updated_at" = now() WHERE "id" = 'free';
--> statement-breakpoint
UPDATE "plans" SET "is_active" = false, "is_hypothesis" = true, "updated_at" = now() WHERE "id" = 'premium_monthly';
