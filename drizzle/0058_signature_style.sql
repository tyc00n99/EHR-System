ALTER TABLE "people" ADD COLUMN "signature_style" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "signature_style" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "staff_signature_style" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "client_signature_style" text;