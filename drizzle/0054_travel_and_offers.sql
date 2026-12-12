CREATE TYPE "public"."shift_offer_status" AS ENUM('open', 'claimed', 'withdrawn', 'expired');--> statement-breakpoint
CREATE TABLE "shift_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shift_id" uuid NOT NULL,
	"offered_staff_ids" uuid[] NOT NULL,
	"claimed_by_staff_id" uuid,
	"status" "shift_offer_status" DEFAULT 'open' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "people" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "lat" double precision;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "lng" double precision;--> statement-breakpoint
ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_shift_id_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."shifts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_claimed_by_staff_id_staff_id_fk" FOREIGN KEY ("claimed_by_staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shift_offers" ADD CONSTRAINT "shift_offers_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shift_offers_shift_idx" ON "shift_offers" USING btree ("shift_id","status");