ALTER TABLE "payroll_batch_lines" ADD COLUMN "pushed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD COLUMN "pushed_by" uuid;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD CONSTRAINT "payroll_batch_lines_pushed_by_users_id_fk" FOREIGN KEY ("pushed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE "payroll_batch_lines" l SET "pushed_at" = COALESCE(b."exported_at", l."updated_at"), "pushed_by" = b."exported_by"
FROM "payroll_batches" b
WHERE l."batch_id" = b."id" AND l."pushed_at" IS NULL AND b."status" IN ('pushed', 'exported');--> statement-breakpoint
UPDATE "payroll_batch_lines" l SET "pushed_at" = l."updated_at"
FROM "payroll_batches" b
WHERE l."batch_id" = b."id" AND l."pushed_at" IS NULL AND b."provider" = 'quickbooks' AND b."status" <> 'void'
  AND (l."regular_hours" = 0 OR l."external_line_id" IS NOT NULL)
  AND (l."overtime_hours" = 0 OR l."external_overtime_line_id" IS NOT NULL)
  AND (l."external_line_id" IS NOT NULL OR l."external_overtime_line_id" IS NOT NULL);
