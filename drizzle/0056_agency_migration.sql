CREATE TABLE "migration_shift_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"person_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"start_time" text NOT NULL,
	"end_time" text NOT NULL,
	"staged_at" timestamp with time zone,
	"series_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "migration_shift_templates_weekday" CHECK ("migration_shift_templates"."weekday" between 0 and 6)
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "migration_source" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "migration_cutover" date;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "import_source" text;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "imported_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD COLUMN "prior_units_used" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ADD CONSTRAINT "migration_shift_templates_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_shift_templates" ADD CONSTRAINT "migration_shift_templates_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "migration_shift_templates_person_idx" ON "migration_shift_templates" USING btree ("person_id");