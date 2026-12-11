ALTER TABLE "visits" ALTER COLUMN "clock_in_lat" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ALTER COLUMN "clock_in_lng" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "clock_in_key" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "clock_out_key" text;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "recorded_offline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "visits" ADD COLUMN "gps_pending" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "visits_clock_in_key_idx" ON "visits" USING btree ("clock_in_key");--> statement-breakpoint
CREATE UNIQUE INDEX "visits_clock_out_key_idx" ON "visits" USING btree ("clock_out_key");