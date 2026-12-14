ALTER TABLE "service_agreements" ADD COLUMN "renewal_requested_on" date;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD COLUMN "renewal_marked_by" uuid;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD COLUMN "renewal_note" text;--> statement-breakpoint
ALTER TABLE "service_agreements" ADD CONSTRAINT "service_agreements_renewal_marked_by_users_id_fk" FOREIGN KEY ("renewal_marked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;