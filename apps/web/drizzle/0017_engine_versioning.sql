ALTER TABLE "attempts" ADD COLUMN "item_difficulty" real;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "item_served" integer;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "learning_step" real;--> statement-breakpoint
ALTER TABLE "concept_states" ADD COLUMN "engine_version" text;