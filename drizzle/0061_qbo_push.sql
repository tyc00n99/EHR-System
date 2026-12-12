ALTER TABLE "payroll_batch_lines" ADD COLUMN "external_overtime_line_id" text;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD COLUMN "sync_error" text;--> statement-breakpoint
ALTER TABLE "payroll_connections" ADD COLUMN "employee_roster" jsonb;