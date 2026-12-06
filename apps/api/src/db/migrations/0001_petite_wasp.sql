ALTER TABLE "ai_usage_logs" ALTER COLUMN "cost_cents" SET DATA TYPE numeric(14, 4);--> statement-breakpoint
ALTER TABLE "provider_configs" ALTER COLUMN "cost_per_generation_cents" SET DATA TYPE numeric(14, 4);--> statement-breakpoint
ALTER TABLE "provider_configs" ALTER COLUMN "cost_per_generation_cents" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "provider_configs" ALTER COLUMN "cost_per_generation_cents" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tryon_jobs" ALTER COLUMN "estimated_cost_cents" SET DATA TYPE numeric(14, 4);--> statement-breakpoint
ALTER TABLE "tryon_jobs" ALTER COLUMN "actual_cost_cents" SET DATA TYPE numeric(14, 4);--> statement-breakpoint
ALTER TABLE "tryon_jobs" ADD COLUMN "uncertain_cost_cents" numeric(14, 4);--> statement-breakpoint
-- Coûts des fournisseurs d'essayage : les anciennes valeurs (8, 30, 6, 7 et 4 centimes) étaient des
-- estimations saisies dans le jeu d'essai. Elles sont remplacées par les grilles tarifaires du catalogue
-- (modules/tryon/providers/pricing.ts) ; l'administrateur peut de nouveau forcer un coût.
UPDATE "provider_configs" SET "cost_per_generation_cents" = NULL WHERE "kind" = 'tryon';--> statement-breakpoint
-- fal.ai : le modèle Kling Kolors v1.5 du jeu d'essai est déprécié. Le fournisseur est désactivé ;
-- son modèle par défaut devient FASHN v1.6, seul modèle encore proposé pour l'essayage.
UPDATE "provider_configs"
SET "config" = jsonb_set("config", '{model}', '"fal-ai/fashn/tryon/v1.6"'::jsonb)
WHERE "kind" = 'tryon' AND "provider" = 'fal' AND "config"->>'model' LIKE 'fal-ai/kling/%';--> statement-breakpoint
-- FASHN v1.6 devient le fournisseur d'essayage par défaut s'il n'y en a pas encore un.
UPDATE "provider_configs" SET "is_default" = true
WHERE "kind" = 'tryon' AND "provider" = 'fashn'
  AND NOT EXISTS (SELECT 1 FROM "provider_configs" p2 WHERE p2."kind" = 'tryon' AND p2."is_default" = true);
