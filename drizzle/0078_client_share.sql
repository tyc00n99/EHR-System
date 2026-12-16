CREATE TABLE "client_share_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"person_id" uuid NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"pin_hash" text NOT NULL,
	"pin_encrypted" text,
	"recipient_role" text NOT NULL,
	"recipient_name" text NOT NULL,
	"recipient_email" text,
	"recipient_phone" text,
	"language" varchar(10) DEFAULT 'en' NOT NULL,
	"scopes" jsonb NOT NULL,
	"expires_at" timestamp with time zone DEFAULT now() + interval '7 days' NOT NULL,
	"revoked_at" timestamp with time zone,
	"failed_pin_attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"pin_rotated_at" timestamp with time zone,
	"signed_at" timestamp with time zone,
	"signed_by_name" text,
	"signed_digest" text,
	"signed_payload" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "client_share_views" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid DEFAULT evvora_current_org() NOT NULL,
	"share_link_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"viewer_label" text,
	"ip_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "client_share_links" ADD CONSTRAINT "client_share_links_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_share_links" ADD CONSTRAINT "client_share_links_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_share_links" ADD CONSTRAINT "client_share_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_share_views" ADD CONSTRAINT "client_share_views_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_share_views" ADD CONSTRAINT "client_share_views_share_link_id_client_share_links_id_fk" FOREIGN KEY ("share_link_id") REFERENCES "public"."client_share_links"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_share_links_token_idx" ON "client_share_links" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "client_share_links_person_idx" ON "client_share_links" USING btree ("person_id");--> statement-breakpoint
CREATE INDEX "client_share_views_link_idx" ON "client_share_views" USING btree ("share_link_id");
--> statement-breakpoint
ALTER TABLE "client_share_links" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_share_links" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
--> statement-breakpoint
ALTER TABLE "client_share_views" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "tenant_isolation" ON "client_share_views" FOR ALL TO evvora_app USING ("organization_id" = evvora_tenant()) WITH CHECK ("organization_id" = evvora_tenant());
