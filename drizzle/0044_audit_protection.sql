CREATE TABLE "admin_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"severity" text DEFAULT 'needs_review' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"dedupe_key" text NOT NULL,
	"title" text NOT NULL,
	"summary" text NOT NULL,
	"staff_id" uuid,
	"person_id" uuid,
	"visit_id" uuid,
	"hits" integer DEFAULT 0 NOT NULL,
	"resolution_note" text,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_tasks_status_chk" CHECK ("admin_tasks"."status" in ('open', 'resolved'))
);
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "max_similarity_pct" integer;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "matched_session_id" uuid;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "audit_protection_triggered" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "similarity_attested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD CONSTRAINT "admin_tasks_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD CONSTRAINT "admin_tasks_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD CONSTRAINT "admin_tasks_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_tasks" ADD CONSTRAINT "admin_tasks_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_tasks_status_idx" ON "admin_tasks" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "admin_tasks_open_key_idx" ON "admin_tasks" USING btree ("dedupe_key") WHERE "admin_tasks"."status" = 'open';