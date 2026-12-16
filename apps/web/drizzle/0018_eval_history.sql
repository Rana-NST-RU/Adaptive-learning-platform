CREATE TABLE "eval_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"suite" text NOT NULL,
	"setup" text NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone NOT NULL,
	"commit" text,
	"branch" text,
	"dirty" boolean DEFAULT false NOT NULL,
	"engine" text,
	"models" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"partial" text,
	"ci" boolean DEFAULT false NOT NULL,
	"config" jsonb NOT NULL,
	"metrics" jsonb NOT NULL,
	"detail" jsonb NOT NULL,
	"alerts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"accepted_at" timestamp with time zone,
	"accepted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "eval_runs_suite_started" ON "eval_runs" USING btree ("suite","started_at");