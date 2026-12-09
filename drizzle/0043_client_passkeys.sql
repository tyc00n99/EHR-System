CREATE TABLE "client_passkeys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"public_key" text NOT NULL,
	"counter" integer DEFAULT 0 NOT NULL,
	"transports" text[],
	"device_label" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid
);
--> statement-breakpoint
CREATE TABLE "client_sign_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"person_id" uuid NOT NULL,
	"visit_id" uuid,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"challenge" text NOT NULL,
	"note_hash" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_sign_challenges_purpose_chk" CHECK ("client_sign_challenges"."purpose" in ('register', 'sign_visit'))
);
--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "client_sign_method" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "client_sign_credential_id" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "client_signed_note_hash" text;--> statement-breakpoint
ALTER TABLE "client_passkeys" ADD CONSTRAINT "client_passkeys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_passkeys" ADD CONSTRAINT "client_passkeys_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_passkeys" ADD CONSTRAINT "client_passkeys_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_passkeys" ADD CONSTRAINT "client_passkeys_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sign_challenges" ADD CONSTRAINT "client_sign_challenges_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sign_challenges" ADD CONSTRAINT "client_sign_challenges_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sign_challenges" ADD CONSTRAINT "client_sign_challenges_visit_id_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."visits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "client_sign_challenges" ADD CONSTRAINT "client_sign_challenges_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "client_passkeys_credential_idx" ON "client_passkeys" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "client_passkeys_person_idx" ON "client_passkeys" USING btree ("person_id");--> statement-breakpoint
CREATE UNIQUE INDEX "client_sign_challenges_token_idx" ON "client_sign_challenges" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "client_sign_challenges_visit_idx" ON "client_sign_challenges" USING btree ("visit_id");