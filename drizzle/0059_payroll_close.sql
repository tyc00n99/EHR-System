CREATE TABLE "payroll_batch_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"batch_id" uuid NOT NULL,
	"staff_id" uuid NOT NULL,
	"staff_name" text NOT NULL,
	"first_name" text DEFAULT '' NOT NULL,
	"last_name" text DEFAULT '' NOT NULL,
	"title" text,
	"payroll_external_id" text,
	"regular_hours" numeric(8, 2) NOT NULL,
	"overtime_hours" numeric(8, 2) NOT NULL,
	"hourly_rate" numeric(8, 2) NOT NULL,
	"gross_pay" numeric(10, 2) NOT NULL,
	"ready_visit_count" integer DEFAULT 0 NOT NULL,
	"held_visit_count" integer DEFAULT 0 NOT NULL,
	"external_line_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"provider" text NOT NULL,
	"status" text DEFAULT 'locked' NOT NULL,
	"include_held" boolean DEFAULT false NOT NULL,
	"total_regular_hours" numeric(8, 2) DEFAULT '0' NOT NULL,
	"total_overtime_hours" numeric(8, 2) DEFAULT '0' NOT NULL,
	"total_gross_pay" numeric(10, 2) DEFAULT '0' NOT NULL,
	"held_visit_count" integer DEFAULT 0 NOT NULL,
	"company_code" text,
	"provider_batch_id" text,
	"idempotency_key" text NOT NULL,
	"external_batch_id" text,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_by" uuid,
	"exported_at" timestamp with time zone,
	"exported_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payroll_batches_idempotency_key_unique" UNIQUE("idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "payroll_provider" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "adp_company_code" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "adp_batch_id" text DEFAULT 'EVV';--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "payroll_external_id" text;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD CONSTRAINT "payroll_batch_lines_batch_id_payroll_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."payroll_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_batch_lines" ADD CONSTRAINT "payroll_batch_lines_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD CONSTRAINT "payroll_batches_locked_by_users_id_fk" FOREIGN KEY ("locked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payroll_batches" ADD CONSTRAINT "payroll_batches_exported_by_users_id_fk" FOREIGN KEY ("exported_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payroll_batch_lines_batch_idx" ON "payroll_batch_lines" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "payroll_batches_period_idx" ON "payroll_batches" USING btree ("period_start","period_end");