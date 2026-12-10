CREATE TABLE "billing_exclusions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"visit_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "claim_status_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"claim_id" uuid NOT NULL,
	"batch_id" uuid,
	"source" text NOT NULL,
	"status" text NOT NULL,
	"message" text,
	"file_name" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clearinghouse_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"clearinghouse" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"file_hash" text NOT NULL,
	"claims_matched" integer DEFAULT 0 NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "claim_batches" ADD COLUMN "ack_999" text;--> statement-breakpoint
ALTER TABLE "claim_batches" ADD COLUMN "ack_999_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "ack_stage" text;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "ack_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "claims" ADD COLUMN "frequency_code" text DEFAULT '1' NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_exclusions" ADD CONSTRAINT "billing_exclusions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_exclusions" ADD CONSTRAINT "billing_exclusions_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_exclusions" ADD CONSTRAINT "billing_exclusions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_status_events" ADD CONSTRAINT "claim_status_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_status_events" ADD CONSTRAINT "claim_status_events_claim_id_claims_id_fk" FOREIGN KEY ("claim_id") REFERENCES "public"."claims"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_status_events" ADD CONSTRAINT "claim_status_events_batch_id_claim_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."claim_batches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clearinghouse_files" ADD CONSTRAINT "clearinghouse_files_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_exclusions_visit_idx" ON "billing_exclusions" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "claim_status_events_claim_idx" ON "claim_status_events" USING btree ("claim_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "clearinghouse_files_name_idx" ON "clearinghouse_files" USING btree ("organization_id","clearinghouse","name");