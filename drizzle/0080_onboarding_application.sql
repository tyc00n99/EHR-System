ALTER TABLE "staff_onboarding_packets" ADD COLUMN "form_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "about_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "availability_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "documents_done_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "earliest_start_date" date;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "target_hours" text;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "weekly_availability" jsonb;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "has_valid_license_and_vehicle" boolean;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "umpi_or_npi" text;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "id_documents" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "known_by_other_name" boolean;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "other_names" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "lived_out_of_state_5yrs" boolean;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "prior_state_residences" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "bg_study_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "bg_study_consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "signature_type" text;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "signature_data" text;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD COLUMN "signed_at" timestamp with time zone;