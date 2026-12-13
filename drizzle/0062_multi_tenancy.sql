-- Multi-agency tenancy, step 1 of 2: every agency-owned table gets organization_id.
-- Zero-downtime shape: add the column nullable, backfill every existing row to the one
-- organisation this database has served until now, then default + NOT NULL + FK + index.
-- The default reads the transaction's app.current_org_id (set by src/db/tenant.ts); with no
-- tenant set it falls back to the organisation only while exactly one exists, so code that
-- predates this migration keeps writing correctly on a single-agency database.
CREATE OR REPLACE FUNCTION evvora_current_org() RETURNS uuid
  LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.current_org_id', true), '')::uuid,
    (SELECT o.id FROM organizations o WHERE (SELECT count(*) FROM organizations) = 1 LIMIT 1)
  )
$$;
--> statement-breakpoint
DO $$
BEGIN
  IF (SELECT count(*) FROM organizations) > 1 THEN
    RAISE EXCEPTION 'migration 0062 backfills to a single organization, but this database already has %', (SELECT count(*) FROM organizations);
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "assignments" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "assistant_summaries" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "cancellation_reasons" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "chat_channel_members" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "chat_channels" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "chat_pins" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "chat_reads" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "chat_threads" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "claim_lines" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_availability" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_contacts" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_diagnoses" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_documents" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_funding_sources" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "client_locations" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "document_types" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "goal_entries" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "goal_questions" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "goal_responses" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "goal_reviews" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "medication_administrations" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "medications" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "message_attachments" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "message_mentions" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "message_reactions" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "note_addenda" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "note_versions" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "pay_schedules" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "payroll_connections" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "progress_reviews" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "rendered_pdfs" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "role_abilities" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "service_agreements" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "shift_offers" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "sites" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "staff_availability" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "staff_credentials" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "staff_documents" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "staff_pay_rates" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "stored_files" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "visit_edits" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "organization_id" uuid;
--> statement-breakpoint
-- The backfill only stamps the agency on existing rows. The insert-only and signed-note guards
-- (0041) would refuse that UPDATE, so they are paused for the backfill and restored right after,
-- inside the same migration transaction.
ALTER TABLE "visits" DISABLE TRIGGER "visits_guard_locked";
--> statement-breakpoint
ALTER TABLE "note_versions" DISABLE TRIGGER "note_versions_insert_only";
--> statement-breakpoint
ALTER TABLE "note_addenda" DISABLE TRIGGER "note_addenda_insert_only";
--> statement-breakpoint
UPDATE "admin_tasks" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "assignments" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "assistant_summaries" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "audit_log" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "cancellation_reasons" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "chat_channel_members" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "chat_channels" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "chat_pins" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "chat_reads" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "chat_threads" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "claim_lines" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_availability" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_contacts" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_diagnoses" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_documents" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_funding_sources" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "client_locations" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "document_types" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "goal_entries" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "goal_questions" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "goal_responses" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "goal_reviews" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "goals" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "medication_administrations" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "medications" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "message_attachments" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "message_mentions" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "message_reactions" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "messages" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "migration_shift_templates" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "note_addenda" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "note_versions" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "pay_schedules" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "payroll_batch_lines" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "payroll_batches" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "payroll_connections" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "people" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "programs" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "progress_reviews" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "rendered_pdfs" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "role_abilities" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "service_agreements" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "shift_offers" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "shift_swaps" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "shifts" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "sites" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "staff" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "staff_availability" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "staff_credentials" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "staff_documents" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "staff_pay_rates" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "stored_files" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "users" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "visit_edits" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
UPDATE "visits" SET "organization_id" = (SELECT id FROM organizations ORDER BY created_at LIMIT 1) WHERE "organization_id" IS NULL;
--> statement-breakpoint
ALTER TABLE "visits" ENABLE TRIGGER "visits_guard_locked";
--> statement-breakpoint
ALTER TABLE "note_versions" ENABLE TRIGGER "note_versions_insert_only";
--> statement-breakpoint
ALTER TABLE "note_addenda" ENABLE TRIGGER "note_addenda_insert_only";
--> statement-breakpoint
-- A brand-new database (no organisation yet) still holds the defaults earlier migrations seeded.
-- They belong to no agency, so they go; ensureOrganizationDefaults() (src/db/org-defaults.ts) gives
-- each new agency its own copy.
DELETE FROM "cancellation_reasons" WHERE "organization_id" IS NULL AND NOT EXISTS (SELECT 1 FROM organizations);
--> statement-breakpoint
DELETE FROM "document_types" WHERE "organization_id" IS NULL AND NOT EXISTS (SELECT 1 FROM organizations);
--> statement-breakpoint
DELETE FROM "pay_schedules" WHERE "organization_id" IS NULL AND NOT EXISTS (SELECT 1 FROM organizations);
--> statement-breakpoint
ALTER TABLE "admin_tasks" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "admin_tasks" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "assignments" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "assignments" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "assistant_summaries" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "assistant_summaries" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "audit_log" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "audit_log" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "cancellation_reasons" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "cancellation_reasons" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_channel_members" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "chat_channel_members" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_channels" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "chat_channels" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_pins" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "chat_pins" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_reads" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "chat_reads" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "chat_threads" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "chat_threads" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "claim_lines" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "claim_lines" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_availability" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_availability" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_contacts" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_contacts" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_diagnoses" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_diagnoses" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_documents" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_documents" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_funding_sources" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_funding_sources" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "client_locations" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "client_locations" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "document_types" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "document_types" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "goal_entries" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "goal_entries" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "goal_questions" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "goal_questions" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "goal_responses" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "goal_responses" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "goal_reviews" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "goal_reviews" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "goals" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "medication_administrations" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "medication_administrations" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "medications" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "medications" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "message_attachments" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "message_attachments" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "message_mentions" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "message_mentions" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "message_reactions" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "message_reactions" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "messages" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "note_addenda" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "note_addenda" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "note_versions" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "note_versions" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "pay_schedules" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "pay_schedules" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_batches" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "payroll_batches" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payroll_connections" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "payroll_connections" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "people" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "programs" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "programs" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "progress_reviews" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "progress_reviews" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "rendered_pdfs" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "rendered_pdfs" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "role_abilities" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "role_abilities" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "service_agreements" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "service_agreements" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "shift_offers" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "shift_offers" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "shift_swaps" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "shift_swaps" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "shifts" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "shifts" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "sites" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "sites" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "staff" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "staff" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "staff_availability" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "staff_availability" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "staff_credentials" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "staff_credentials" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "staff_documents" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "staff_documents" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "staff_pay_rates" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "staff_pay_rates" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "stored_files" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "stored_files" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "visit_edits" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "visit_edits" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "visits" ALTER COLUMN "organization_id" SET DEFAULT evvora_current_org();
--> statement-breakpoint
ALTER TABLE "visits" ALTER COLUMN "organization_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD CONSTRAINT "admin_tasks_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "assistant_summaries" ADD CONSTRAINT "assistant_summaries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cancellation_reasons" ADD CONSTRAINT "cancellation_reasons_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channel_members" ADD CONSTRAINT "chat_channel_members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_channels" ADD CONSTRAINT "chat_channels_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_pins" ADD CONSTRAINT "chat_pins_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_reads" ADD CONSTRAINT "chat_reads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_threads" ADD CONSTRAINT "chat_threads_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "claim_lines" ADD CONSTRAINT "claim_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_availability" ADD CONSTRAINT "client_availability_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_contacts" ADD CONSTRAINT "client_contacts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_diagnoses" ADD CONSTRAINT "client_diagnoses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_documents" ADD CONSTRAINT "client_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_funding_sources" ADD CONSTRAINT "client_funding_sources_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_locations" ADD CONSTRAINT "client_locations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_entries" ADD CONSTRAINT "goal_entries_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_questions" ADD CONSTRAINT "goal_questions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_responses" ADD CONSTRAINT "goal_responses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goal_reviews" ADD CONSTRAINT "goal_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "goals" ADD CONSTRAINT "goals_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medication_administrations" ADD CONSTRAINT "medication_administrations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "medications" ADD CONSTRAINT "medications_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_attachments" ADD CONSTRAINT "message_attachments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_mentions" ADD CONSTRAINT "message_mentions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_reactions" ADD CONSTRAINT "message_reactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ADD CONSTRAINT "migration_shift_templates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_addenda" ADD CONSTRAINT "note_addenda_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_versions" ADD CONSTRAINT "note_versions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pay_schedules" ADD CONSTRAINT "pay_schedules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD CONSTRAINT "payroll_batch_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD CONSTRAINT "payroll_batches_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_connections" ADD CONSTRAINT "payroll_connections_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "people" ADD CONSTRAINT "people_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "progress_reviews" ADD CONSTRAINT "progress_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rendered_pdfs" ADD CONSTRAINT "rendered_pdfs_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_abilities" ADD CONSTRAINT "role_abilities_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sites" ADD CONSTRAINT "sites_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff" ADD CONSTRAINT "staff_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_availability" ADD CONSTRAINT "staff_availability_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_credentials" ADD CONSTRAINT "staff_credentials_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_documents" ADD CONSTRAINT "staff_documents_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_pay_rates" ADD CONSTRAINT "staff_pay_rates_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stored_files" ADD CONSTRAINT "stored_files_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_edits" ADD CONSTRAINT "visit_edits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visits" ADD CONSTRAINT "visits_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "admin_tasks_org_idx" ON "admin_tasks" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assignments_org_idx" ON "assignments" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_summaries_org_idx" ON "assistant_summaries" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "audit_log_org_idx" ON "audit_log" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "cancellation_reasons_org_idx" ON "cancellation_reasons" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_channel_members_org_idx" ON "chat_channel_members" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_channels_org_idx" ON "chat_channels" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_pins_org_idx" ON "chat_pins" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_reads_org_idx" ON "chat_reads" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "chat_threads_org_idx" ON "chat_threads" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "claim_lines_org_idx" ON "claim_lines" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_availability_org_idx" ON "client_availability" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_contacts_org_idx" ON "client_contacts" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_diagnoses_org_idx" ON "client_diagnoses" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_documents_org_idx" ON "client_documents" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_funding_sources_org_idx" ON "client_funding_sources" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "client_locations_org_idx" ON "client_locations" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_types_org_idx" ON "document_types" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_entries_org_idx" ON "goal_entries" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_questions_org_idx" ON "goal_questions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_responses_org_idx" ON "goal_responses" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goal_reviews_org_idx" ON "goal_reviews" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "goals_org_idx" ON "goals" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medication_administrations_org_idx" ON "medication_administrations" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "medications_org_idx" ON "medications" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_attachments_org_idx" ON "message_attachments" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_mentions_org_idx" ON "message_mentions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "message_reactions_org_idx" ON "message_reactions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "messages_org_idx" ON "messages" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "migration_shift_templates_org_idx" ON "migration_shift_templates" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_addenda_org_idx" ON "note_addenda" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "note_versions_org_idx" ON "note_versions" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pay_schedules_org_idx" ON "pay_schedules" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_batch_lines_org_idx" ON "payroll_batch_lines" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_batches_org_idx" ON "payroll_batches" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "payroll_connections_org_idx" ON "payroll_connections" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "people_org_idx" ON "people" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "programs_org_idx" ON "programs" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "progress_reviews_org_idx" ON "progress_reviews" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "rendered_pdfs_org_idx" ON "rendered_pdfs" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "role_abilities_org_idx" ON "role_abilities" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "service_agreements_org_idx" ON "service_agreements" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shift_offers_org_idx" ON "shift_offers" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shift_swaps_org_idx" ON "shift_swaps" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "shifts_org_idx" ON "shifts" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sites_org_idx" ON "sites" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_org_idx" ON "staff" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_availability_org_idx" ON "staff_availability" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_credentials_org_idx" ON "staff_credentials" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_documents_org_idx" ON "staff_documents" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "staff_pay_rates_org_idx" ON "staff_pay_rates" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "stored_files_org_idx" ON "stored_files" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "users_org_idx" ON "users" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visit_edits_org_idx" ON "visit_edits" USING btree ("organization_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "visits_org_idx" ON "visits" USING btree ("organization_id");
--> statement-breakpoint
ALTER TABLE "document_types" DROP CONSTRAINT "document_types_key_unique";--> statement-breakpoint
ALTER TABLE "payroll_batches" DROP CONSTRAINT "payroll_batches_idempotency_key_unique";--> statement-breakpoint
DROP INDEX "admin_tasks_open_key_idx";--> statement-breakpoint
DROP INDEX "payroll_connections_provider_idx";--> statement-breakpoint
DROP INDEX "people_pmi_idx";--> statement-breakpoint
DROP INDEX "role_abilities_role_ability_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "document_types_org_key_idx" ON "document_types" USING btree ("organization_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_batches_org_idem_idx" ON "payroll_batches" USING btree ("organization_id","idempotency_key");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_tasks_open_key_idx" ON "admin_tasks" USING btree ("organization_id","dedupe_key") WHERE "admin_tasks"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "payroll_connections_provider_idx" ON "payroll_connections" USING btree ("organization_id","provider");--> statement-breakpoint
CREATE UNIQUE INDEX "people_pmi_idx" ON "people" USING btree ("organization_id","pmi");--> statement-breakpoint
CREATE UNIQUE INDEX "role_abilities_role_ability_idx" ON "role_abilities" USING btree ("organization_id","role","ability");