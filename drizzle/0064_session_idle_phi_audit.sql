ALTER TYPE "public"."audit_action" ADD VALUE 'view';--> statement-breakpoint
ALTER TYPE "public"."audit_action" ADD VALUE 'export';--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "last_activity_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "locked_at" timestamp with time zone;