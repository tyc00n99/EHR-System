CREATE TABLE "message_translations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"message_id" uuid NOT NULL,
	"target_lang" varchar(10) DEFAULT 'en' NOT NULL,
	"text" text NOT NULL,
	"locked_terms" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_onboarding_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"kind" text DEFAULT 'personal' NOT NULL,
	"token_hash" text NOT NULL,
	"language" varchar(10),
	"invitee_name" text,
	"invitee_phone" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_onboarding_packets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"link_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"status" text DEFAULT 'started' NOT NULL,
	"language" varchar(10),
	"opened_at" timestamp with time zone,
	"first_name" text,
	"last_name" text,
	"dob" date,
	"gender" "gender",
	"address1" text,
	"city" text,
	"state" text,
	"zip" text,
	"phone" text,
	"email" text,
	"license_last4" text,
	"id_file_path" text,
	"id_done_at" timestamp with time zone,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"netstudy_submitted_on" date,
	"credentials_done_at" timestamp with time zone,
	"ack_version" text,
	"ack_language" varchar(10),
	"ack_translation" text,
	"ack_signed_name" text,
	"ack_signed_at" timestamp with time zone,
	"ssn_encrypted" text,
	"ssn_last4" text,
	"w4" jsonb,
	"bank_routing" text,
	"bank_account_encrypted" text,
	"bank_account_last4" text,
	"bank_account_type" text,
	"pay_done_at" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"approved_at" timestamp with time zone,
	"approved_by" uuid,
	"staff_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "translated_body" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "translation_lang" varchar(10);--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "locked_terms" text[];--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "unit_rate_snapshot" numeric(10, 2);--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "pay_rate_snapshot" numeric(8, 2);--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "rates_locked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "message_translations" ADD CONSTRAINT "message_translations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_translations" ADD CONSTRAINT "message_translations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_translations" ADD CONSTRAINT "message_translations_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_links" ADD CONSTRAINT "staff_onboarding_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_links" ADD CONSTRAINT "staff_onboarding_links_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD CONSTRAINT "staff_onboarding_packets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD CONSTRAINT "staff_onboarding_packets_link_id_staff_onboarding_links_id_fk" FOREIGN KEY ("link_id") REFERENCES "public"."staff_onboarding_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD CONSTRAINT "staff_onboarding_packets_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ADD CONSTRAINT "staff_onboarding_packets_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "message_translations_msg_lang_idx" ON "message_translations" USING btree ("message_id","target_lang");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_onboarding_links_token_idx" ON "staff_onboarding_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "staff_onboarding_links_org_idx" ON "staff_onboarding_links" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "staff_onboarding_packets_token_idx" ON "staff_onboarding_packets" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "staff_onboarding_packets_link_idx" ON "staff_onboarding_packets" USING btree ("link_id");--> statement-breakpoint
CREATE INDEX "staff_onboarding_packets_status_idx" ON "staff_onboarding_packets" USING btree ("organization_id","status");--> statement-breakpoint
ALTER TABLE "message_translations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "message_translations" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_onboarding_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_onboarding_links" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_onboarding_packets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_onboarding_packets" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
-- Rate snapshots. The billable rate per unit comes from the visit's service agreement; the pay
-- rate is the caregiver's rate in effect on the visit date (Central), from staff_pay_rates, else
-- the staff row. Taken once, when the visit is completed; a snapshot already taken never moves.
CREATE OR REPLACE FUNCTION evvora_visit_pay_rate(p_staff uuid, p_at timestamptz) RETURNS numeric LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (SELECT r.rate FROM staff_pay_rates r WHERE r.staff_id = p_staff AND r.effective_from <= (p_at AT TIME ZONE 'America/Chicago')::date ORDER BY r.effective_from DESC, r.created_at DESC LIMIT 1),
    (SELECT s.pay_rate FROM staff s WHERE s.id = p_staff)
  )
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION visits_rate_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.rates_locked_at IS NOT NULL THEN
    NEW.unit_rate_snapshot := OLD.unit_rate_snapshot;
    NEW.pay_rate_snapshot := OLD.pay_rate_snapshot;
    NEW.rates_locked_at := OLD.rates_locked_at;
    RETURN NEW;
  END IF;
  IF NEW.status = 'completed' AND NEW.rates_locked_at IS NULL THEN
    NEW.unit_rate_snapshot := (SELECT a.unit_rate FROM service_agreements a WHERE a.id = NEW.service_agreement_id);
    NEW.pay_rate_snapshot := evvora_visit_pay_rate(NEW.staff_id, NEW.clock_in_at);
    NEW.rates_locked_at := now();
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER visits_rate_snapshot BEFORE INSERT OR UPDATE ON "visits" FOR EACH ROW EXECUTE FUNCTION visits_rate_snapshot();
--> statement-breakpoint
-- Backfill every visit already completed. Locked (billed) notes refuse updates, so the guard is
-- switched off for this one statement and back on after it, as 0062 did.
ALTER TABLE "visits" DISABLE TRIGGER "visits_guard_locked";
--> statement-breakpoint
UPDATE "visits" v SET
  unit_rate_snapshot = (SELECT a.unit_rate FROM service_agreements a WHERE a.id = v.service_agreement_id),
  pay_rate_snapshot = evvora_visit_pay_rate(v.staff_id, v.clock_in_at),
  rates_locked_at = now()
WHERE v.status = 'completed' AND v.rates_locked_at IS NULL;
--> statement-breakpoint
ALTER TABLE "visits" ENABLE TRIGGER "visits_guard_locked";
