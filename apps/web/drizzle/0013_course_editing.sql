CREATE TABLE "course_edits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"user_id" uuid,
	"action" text NOT NULL,
	"detail" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "courses" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "course_edits" ADD CONSTRAINT "course_edits_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_edits" ADD CONSTRAINT "course_edits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "course_edits_course" ON "course_edits" USING btree ("course_id","created_at");--> statement-breakpoint
-- Courses already used by a class count as published.
UPDATE "courses" SET "published_at" = now() WHERE "owner_id" IS NOT NULL AND EXISTS (SELECT 1 FROM "cohorts" WHERE "cohorts"."course_id" = "courses"."id");
