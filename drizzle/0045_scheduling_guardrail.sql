ALTER TYPE "public"."credential_type" ADD VALUE 'medication_admin';--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "orientation_blocks_scheduling" boolean DEFAULT true NOT NULL;