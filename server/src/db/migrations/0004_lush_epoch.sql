ALTER TYPE "public"."cv_format" ADD VALUE 'png';--> statement-breakpoint
CREATE TABLE "applicant_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"phone" varchar(32),
	"linkedin_url" text,
	"github_url" text,
	"portfolio_url" text,
	"location" varchar(128),
	"work_authorization" text,
	"notice_period_days" integer,
	"custom_answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "applicant_profiles" ADD CONSTRAINT "applicant_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;