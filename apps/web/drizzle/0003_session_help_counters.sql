ALTER TABLE "sessions" ADD COLUMN "current_hints" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "current_tutor_turns" integer DEFAULT 0 NOT NULL;