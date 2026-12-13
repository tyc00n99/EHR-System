CREATE TABLE "device_push_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"user_id" uuid NOT NULL,
	"staff_id" uuid,
	"expo_push_token" text NOT NULL,
	"platform" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mobile_sync_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"user_id" uuid NOT NULL,
	"client_event_id" text NOT NULL,
	"kind" text NOT NULL,
	"visit_id" uuid,
	"recorded_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"offline" boolean DEFAULT false NOT NULL,
	"status" text NOT NULL,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "unlock_secret_hash" text;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "device_push_tokens" ADD CONSTRAINT "device_push_tokens_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_events" ADD CONSTRAINT "mobile_sync_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_events" ADD CONSTRAINT "mobile_sync_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mobile_sync_events" ADD CONSTRAINT "mobile_sync_events_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "device_push_tokens_token_idx" ON "device_push_tokens" USING btree ("expo_push_token");--> statement-breakpoint
CREATE INDEX "device_push_tokens_staff_idx" ON "device_push_tokens" USING btree ("staff_id","active");--> statement-breakpoint
CREATE UNIQUE INDEX "mobile_sync_events_client_idx" ON "mobile_sync_events" USING btree ("user_id","client_event_id");--> statement-breakpoint
CREATE INDEX "mobile_sync_events_visit_idx" ON "mobile_sync_events" USING btree ("visit_id");--> statement-breakpoint
ALTER TABLE "device_push_tokens" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "device_push_tokens" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "mobile_sync_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "mobile_sync_events" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
