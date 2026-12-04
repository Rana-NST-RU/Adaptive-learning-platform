ALTER TABLE "enrollments" ADD COLUMN "placement" jsonb;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "current_probe" boolean DEFAULT false NOT NULL;