ALTER TABLE "ai_usage_logs" ADD COLUMN "cost_certain" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN "cost_basis" text;