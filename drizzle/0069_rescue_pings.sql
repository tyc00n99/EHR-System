ALTER TABLE "evv_policies" ADD COLUMN "rescue_pings_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "evv_policies" ADD COLUMN "late_clock_in_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "evv_policies" ADD COLUMN "late_clock_out_minutes" integer DEFAULT 10 NOT NULL;--> statement-breakpoint
ALTER TABLE "evv_policies" ADD COLUMN "rescue_sms_fallback" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "late_clock_in_rescue_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "late_clock_out_rescue_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "sms_consent" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "sms_consent_at" timestamp with time zone;