CREATE TYPE "public"."contact_source" AS ENUM('apollo', 'manual');--> statement-breakpoint
CREATE TABLE "apollo_credentials" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"encrypted_api_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "contact_lookups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"application_id" uuid NOT NULL,
	"name" text,
	"title" text,
	"email" text,
	"email_verified" boolean DEFAULT false NOT NULL,
	"linkedin_url" text,
	"source" "contact_source" DEFAULT 'apollo' NOT NULL,
	"draft_linkedin_message" text,
	"draft_email_subject" text,
	"draft_email_body" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "apollo_credentials" ADD CONSTRAINT "apollo_credentials_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_lookups" ADD CONSTRAINT "contact_lookups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact_lookups" ADD CONSTRAINT "contact_lookups_application_id_applications_id_fk" FOREIGN KEY ("application_id") REFERENCES "public"."applications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contact_lookups_application_unique" ON "contact_lookups" USING btree ("application_id");