ALTER TABLE "tryon_jobs" DROP CONSTRAINT "tryon_jobs_person_file_id_files_id_fk";
--> statement-breakpoint
ALTER TABLE "tryon_jobs" ALTER COLUMN "person_file_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "tryon_jobs" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tryon_jobs" ADD CONSTRAINT "tryon_jobs_person_file_id_files_id_fk" FOREIGN KEY ("person_file_id") REFERENCES "public"."files"("id") ON DELETE set null ON UPDATE no action;