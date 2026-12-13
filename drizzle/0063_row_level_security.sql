-- Multi-agency tenancy, step 2 of 2: Postgres row-level security.
--
-- Who is bound by it: the NOLOGIN role evvora_app. src/db/tenant.ts wraps every query of a
-- signed-in request in a transaction that runs
--   SELECT set_config('app.current_org_id', <the user's organization>, true),
--          set_config('role', 'evvora_app', true)
-- so the policies below see only that organisation's rows, and inserts must carry it.
--
-- Who is not (the documented bypass): the database owner that runs migrations, the seed and the
-- scripts, and the "system" scope in tenant.ts (cron fan-out, sign-in lookups, signing links).
-- The owner is not subject to RLS because these tables are not FORCE ROW LEVEL SECURITY. Turning
-- enforcement off at runtime needs no migration: set TENANT_RLS=off and the app stops switching
-- role (it still sets app.current_org_id so new rows land in the right agency).
--
-- Rollback: drizzle/manual/0063_row_level_security_down.sql.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'evvora_app') THEN
    CREATE ROLE evvora_app NOLOGIN NOBYPASSRLS;
  END IF;
END $$;
--> statement-breakpoint
GRANT evvora_app TO CURRENT_USER;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION evvora_tenant() RETURNS uuid
  LANGUAGE sql STABLE
AS $$ SELECT NULLIF(current_setting('app.current_org_id', true), '')::uuid $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO evvora_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO evvora_app;
--> statement-breakpoint
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO evvora_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO evvora_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO evvora_app;
--> statement-breakpoint
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "organizations" FOR ALL TO evvora_app USING ("id" = evvora_tenant()) WITH CHECK ("id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "pay_schedules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "pay_schedules" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "cancellation_reasons" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "cancellation_reasons" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_pay_rates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_pay_rates" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "payroll_batches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payroll_batches" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payroll_batch_lines" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "payroll_connections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payroll_connections" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "users" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "users" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "people" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "people" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "sites" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sites" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "programs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "programs" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "service_agreements" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "service_agreements" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "visits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "visits" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "visit_edits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "visit_edits" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "document_types" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "document_types" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_documents" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "assignments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assignments" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_documents" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_documents" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_credentials" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_credentials" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "goals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "goals" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "goal_questions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "goal_questions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "goal_responses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "goal_responses" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "role_abilities" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "role_abilities" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "goal_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "goal_entries" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "goal_reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "goal_reviews" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "progress_reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "progress_reviews" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "shifts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "shifts" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "migration_shift_templates" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "shift_offers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "shift_offers" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "medications" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "medications" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "medication_administrations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "medication_administrations" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "stored_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "stored_files" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "rendered_pdfs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "rendered_pdfs" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "audit_log" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_contacts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_contacts" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_funding_sources" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_funding_sources" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_locations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_locations" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "staff_availability" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "staff_availability" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_availability" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_availability" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_diagnoses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_diagnoses" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "claim_batches" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "claim_batches" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "claims" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "claim_lines" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "claim_lines" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "payers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "payers" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "billing_providers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_providers" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "note_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "note_versions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "note_addenda" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "note_addenda" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "claim_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "claim_versions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "authorization_units" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "authorization_units" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_provider_profiles" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_provider_profiles" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_provider_identifiers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_provider_identifiers" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_payers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_payers" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_policies" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_policies" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_service_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_service_rules" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_live_in_relationships" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_live_in_relationships" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_shared_care_groups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_shared_care_groups" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_visits" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_visits" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_visit_versions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_visit_versions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_events" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_corrections" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_corrections" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_exceptions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_exceptions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_visit_comments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_visit_comments" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_submissions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_submissions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_submission_attempts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_submission_attempts" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_caregiver_syncs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_caregiver_syncs" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "evv_audit_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "evv_audit_events" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "messages" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "messages" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "chat_channels" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_channels" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "chat_channel_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_channel_members" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "chat_threads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_threads" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "chat_reads" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_reads" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "message_mentions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "message_mentions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "message_attachments" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "message_attachments" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "message_reactions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "message_reactions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "shift_swaps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "shift_swaps" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "chat_pins" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "chat_pins" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "admin_tasks" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "admin_tasks" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "billing_unit_caps" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_unit_caps" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "billing_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_events" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "remittances" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "remittances" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "remittance_claims" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "remittance_claims" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "denial_workups" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "denial_workups" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "claim_status_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "claim_status_events" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "clearinghouse_files" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "clearinghouse_files" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "billing_exclusions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "billing_exclusions" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "assistant_summaries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "assistant_summaries" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_passkeys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_passkeys" FOR ALL TO evvora_app USING ("org_id" = evvora_tenant()) WITH CHECK ("org_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_sign_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_sign_challenges" FOR ALL TO evvora_app USING ("org_id" = evvora_tenant()) WITH CHECK ("org_id" = evvora_tenant());
--> statement-breakpoint
-- Sign-in tables carry no organisation of their own: a row is visible when its user is. A row with
-- no user yet (a sign-in challenge before anyone is identified) holds only a hashed token.
--> statement-breakpoint
ALTER TABLE "sessions" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "sessions" FOR ALL TO evvora_app USING ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users")) WITH CHECK ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users"));
--> statement-breakpoint
ALTER TABLE "user_passkeys" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "user_passkeys" FOR ALL TO evvora_app USING ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users")) WITH CHECK ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users"));
--> statement-breakpoint
ALTER TABLE "auth_challenges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "auth_challenges" FOR ALL TO evvora_app USING ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users")) WITH CHECK ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users"));
--> statement-breakpoint
ALTER TABLE "trusted_devices" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "trusted_devices" FOR ALL TO evvora_app USING ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users")) WITH CHECK ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users"));
--> statement-breakpoint
ALTER TABLE "password_resets" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "password_resets" FOR ALL TO evvora_app USING ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users")) WITH CHECK ("user_id" IS NULL OR "user_id" IN (SELECT "id" FROM "users"));
