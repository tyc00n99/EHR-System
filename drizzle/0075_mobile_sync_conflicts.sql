CREATE TABLE "mobile_sync_conflicts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"user_id" uuid NOT NULL,
	"staff_id" uuid,
	"visit_id" uuid,
	"client_event_id" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"recorded_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"offline" boolean DEFAULT false NOT NULL,
	"payload" jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "visit_voice_clips" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"visit_id" uuid NOT NULL,
	"staff_id" uuid,
	"user_id" uuid NOT NULL,
	"client_event_id" text NOT NULL,
	"file_path" text NOT NULL,
	"content_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"duration_ms" integer,
	"recorded_at" timestamp with time zone NOT NULL,
	"offline" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ADD CONSTRAINT "mobile_sync_conflicts_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ADD CONSTRAINT "mobile_sync_conflicts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ADD CONSTRAINT "mobile_sync_conflicts_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ADD CONSTRAINT "mobile_sync_conflicts_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ADD CONSTRAINT "mobile_sync_conflicts_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_voice_clips" ADD CONSTRAINT "visit_voice_clips_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_voice_clips" ADD CONSTRAINT "visit_voice_clips_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_voice_clips" ADD CONSTRAINT "visit_voice_clips_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "visit_voice_clips" ADD CONSTRAINT "visit_voice_clips_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_sync_conflicts_client_idx" ON "mobile_sync_conflicts" USING btree ("user_id","client_event_id");--> statement-breakpoint
CREATE INDEX "mobile_sync_conflicts_visit_idx" ON "mobile_sync_conflicts" USING btree ("visit_id");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_voice_clips_client_idx" ON "visit_voice_clips" USING btree ("user_id","client_event_id");--> statement-breakpoint
CREATE INDEX "visit_voice_clips_visit_idx" ON "visit_voice_clips" USING btree ("visit_id");--> statement-breakpoint
ALTER TABLE "mobile_sync_conflicts" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "mobile_sync_conflicts" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "visit_voice_clips" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "visit_voice_clips" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
