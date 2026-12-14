ALTER TABLE "organizations" ADD COLUMN "mco_ew_billing" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Disability waiver carve-out (Dec 14, 2026): MN MCO payers are opt-in. Every agency starts with MCO
-- billing off, so the plans already seeded are switched off too; an Elderly Waiver agency turns on
-- the ones it contracts with in Settings. Nothing is deleted, and claims already sent keep their payer.
UPDATE "payers" SET "active" = false, "updated_at" = now() WHERE "kind" = 'mco' AND "active" = true;
