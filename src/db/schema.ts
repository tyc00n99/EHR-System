/**
 * Core model for Month 1. Postgres via Drizzle. Every table that holds
 * protected health information is written only through `src/db/audited.ts`.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import type { DayAvailability, IdDocuments, PriorResidence } from "@/lib/onboarding-application";

/**
 * The tenant column on every agency-owned table. Its default is `evvora_current_org()` (migration
 * 0062): the transaction's `app.current_org_id`, set by `src/db/tenant.ts`, or the only
 * organisation when exactly one exists. With two agencies and no tenant set, an insert fails
 * NOT NULL rather than landing in the wrong agency. Row-level security (migration 0063) keeps
 * reads and writes inside that organisation.
 */
const tenantId = () =>
  uuid("organization_id").notNull().default(sql`evvora_current_org()`).references((): AnyPgColumn => organizations.id, { onDelete: "cascade" });

// ---------- enums ----------

export const userRole = pgEnum("user_role", ["admin", "supervisor", "dsp"]);

export const waiverProgram = pgEnum("waiver_program", ["CADI", "BI", "DD", "EW", "CFSS", "CAC"]);

export const personStatus = pgEnum("person_status", ["intake", "active", "discharged"]);

export const siteType = pgEnum("site_type", ["office", "community_residential", "day_services", "in_home"]);

export const agreementStatus = pgEnum("agreement_status", ["active", "exhausted", "expired", "cancelled"]);

export const staffIdType = pgEnum("staff_id_type", ["npi", "umpi"]);

export const visitStatus = pgEnum("visit_status", ["in_progress", "completed", "void"]);

export const evvStatus = pgEnum("evv_status", ["pending", "exported", "accepted", "rejected"]);

export const auditAction = pgEnum("audit_action", ["insert", "update", "delete", "login", "logout", "reveal", "approve", "view", "export"]);

export const gender = pgEnum("gender", ["female", "male", "nonbinary", "other", "undisclosed"]);

export const documentCategory = pgEnum("document_category", ["support_plan", "iapp", "treatment_goals", "rights", "release", "medical", "other"]);
export const staffDocumentCategory = pgEnum("staff_document_category", [
  "background_study",        // consent form, NETStudy clearance letter
  "training_certificate",    // certificates, training acknowledgments, the annual training record
  "orientation",             // the orientation record
  "license",                 // driver's license, auto insurance, professional licenses
  "identification",          // I-9 supporting documents, SSN card
  "employment_form",         // application, acceptance, I-9, direct deposit
  "tax_form",                // W-4, MN W-4
  "policy_acknowledgment",   // handbook receipt, confidentiality, roles and responsibilities
  "evaluation",              // performance evaluations
  "other",
]);

/** Where a person is served. The number is the CMS place-of-service code that rides on the claim. */
export const locationType = pgEnum("location_type", ["home", "community", "day_program", "residential", "school", "telehealth", "other"]);

/** Which payer pays first when a person has more than one. */
export const fundingPriority = pgEnum("funding_priority", ["primary", "secondary", "tertiary"]);

export const goalStatus = pgEnum("goal_status", ["active", "met", "discontinued"]);
export const goalResponse = pgEnum("goal_response", ["yes", "no", "na"]);
export const interactionLevel = pgEnum("interaction_level", ["low", "medium", "high"]);
export const shiftStatus = pgEnum("shift_status", ["scheduled", "in_progress", "completed", "cancelled", "missed"]);
export const medAdminStatus = pgEnum("med_admin_status", ["given", "refused", "held", "missed"]);

export const credentialType = pgEnum("credential_type", [
  // The personnel-record items a 245D licensor checks (245D.095 subd. 3), one type each, so every
  // item on that list is a dated row with a document behind it. Date of hire lives on the staff row.
  "application",
  "duties_acknowledgment",
  "position_requirements",
  "qualifications",
  "evaluation",
  "background_study_results",
  "first_supervised_contact",
  "first_unsupervised_contact",
  "background_study",
  "orientation",
  "maltreatment_reporting",
  "annual_training",
  "first_aid",
  "cpr",
  "drivers_license",
  "auto_insurance",
  "other",
  // Medication administration training (Dec 9, 2026): checked by the scheduler when a shift
  // overlaps the client's scheduled medication times.
  "medication_admin",
]);

// ---------- shared columns ----------

const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

// ---------- organization (the license holder) ----------

/**
 * Agency billing state (Dec 13, 2026). `active` and `trial` may sign in; `past_due` may too, with a
 * notice; `suspended` is blocked at sign-in and on every page with the "Account suspended" screen.
 */
export const organizationStatus = pgEnum("organization_status", ["active", "trial", "past_due", "suspended"]);
/** What the agency's EVVora subscription is metered on. */
export const billingMetric = pgEnum("billing_metric", ["active_clients", "active_caregivers"]);

export const organizations = pgTable("organizations", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** Federal EIN. The aggregator API identifier. */
  taxId: text("tax_id").notNull(),
  npi: text("npi"),
  umpi: text("umpi"),
  licenseNumber: text("license_number"),
  address1: text("address1"),
  address2: text("address2"),
  city: text("city"),
  state: text("state").default("MN"),
  zip: text("zip"),
  phone: text("phone"),
  /** Calendar settings: the window the schedule draws, as whole hours in Central time. */
  scheduleStartHour: integer("schedule_start_hour").notNull().default(6),
  scheduleEndHour: integer("schedule_end_hour").notNull().default(21),
  /** 0 = Sunday. The weekdays the schedule shows at all. */
  scheduleDays: integer("schedule_days").array().notNull().default([0, 1, 2, 3, 4, 5, 6]),
  /**
   * Overtime rules (Sept 29, 2026: "allow an agency to determine the overtime rules"). Hours past
   * `otWeeklyHours` in a workweek, and past `otDailyHours` in a day when that is set, pay at
   * `otMultiplier`. The workweek is seven days from `workweekStartDay` (0 = Sunday). Defaults follow
   * the Minnesota Fair Labor Standards Act (48 hours); the agency sets its own.
   */
  otWeeklyHours: numeric("ot_weekly_hours", { precision: 5, scale: 2 }).notNull().default("48"),
  otDailyHours: numeric("ot_daily_hours", { precision: 5, scale: 2 }),
  otMultiplier: numeric("ot_multiplier", { precision: 4, scale: 2 }).notNull().default("1.5"),
  workweekStartDay: integer("workweek_start_day").notNull().default(0),
  /**
   * Scheduling guardrail (Dec 9, 2026): when true, a caregiver with no client orientation on file
   * cannot be scheduled with that client; when false the check shows as Pending and publishing goes on.
   */
  orientationBlocksScheduling: boolean("orientation_blocks_scheduling").notNull().default(true),
  /**
   * Minnesota MCO billing (Dec 14, 2026). Off for every agency by default: the four disability waivers
   * and Alternative Care are carved out of managed care and always bill MN DHS (MN-ITS FFS). Only an
   * agency contracted for Elderly Waiver under MSHO or MSC+ turns this on and then enables the plans
   * it contracts with (`payers.active`). Off, no claim routes to an MCO.
   */
  mcoEwBilling: boolean("mco_ew_billing").notNull().default(false),
  /**
   * Agency migration (Dec 12, 2026): the system the agency is moving from (caretap, hhaexchange,
   * csv) and the day the switch happens. Both are only labels for /clients/migrate.
   */
  migrationSource: text("migration_source"),
  migrationCutover: date("migration_cutover"),
  /**
   * Payroll provider (Dec 12, 2026): which system the pay-period close exports for. `adp`, `gusto`,
   * `quickbooks`, or null for the standard EVVora CSV. ADP's EPI batch needs the 3-character company
   * code and a batch ID (EVV unless the agency changes it).
   */
  payrollProvider: text("payroll_provider"),
  adpCompanyCode: text("adp_company_code"),
  adpBatchId: text("adp_batch_id").default("EVV"),
  /**
   * Platform billing (Dec 13, 2026). Set by the founder console (/admin/agencies) and the Stripe
   * webhook, never by the agency's own Settings form. `suspendedReason` is "manual" when the founder
   * suspended the agency (a paid invoice does not lift it) or "billing" when Stripe ended the
   * subscription. `stripeEventAt` is the newest Stripe event applied, so an older event that arrives
   * late cannot undo a newer one.
   */
  status: organizationStatus("status").notNull().default("active"),
  suspendedReason: text("suspended_reason"),
  stripeCustomerId: text("stripe_customer_id").unique(),
  stripeSubscriptionId: text("stripe_subscription_id").unique(),
  stripeSubscriptionStatus: text("stripe_subscription_status"),
  stripeEventAt: timestamp("stripe_event_at", { withTimezone: true }),
  billingPlan: text("billing_plan").notNull().default("standard"),
  billingMetric: billingMetric("billing_metric").notNull().default("active_clients"),
  trialEndsAt: timestamp("trial_ends_at", { withTimezone: true }),
  ...timestamps,
});

/**
 * Stripe webhook events already applied (Dec 13, 2026): Stripe retries and may deliver twice, so an
 * event id seen here is acknowledged and skipped. Platform-level, not agency data: read and written
 * only in the system scope.
 */
export const stripeWebhookEvents = pgTable("stripe_webhook_events", {
  id: text("id").primaryKey(),
  type: text("type").notNull(),
  organizationId: uuid("organization_id").references(() => organizations.id, { onDelete: "set null" }),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * One row per agency per day the usage meter ran (Dec 13, 2026). `identifier` (orgId + YYYY-MM-DD)
 * is the Stripe meter event identifier, so a re-run that day sends nothing new. Holds counts only.
 */
export const billingMeterReports = pgTable(
  "billing_meter_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    day: date("day").notNull(),
    metric: billingMetric("metric").notNull(),
    quantity: integer("quantity").notNull(),
    identifier: text("identifier").notNull(),
    reportedAt: timestamp("reported_at", { withTimezone: true }),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("billing_meter_reports_identifier_idx").on(t.identifier), index("billing_meter_reports_org_idx").on(t.organizationId)],
);

/**
 * Distributed rate limiting (Dec 14, 2026): one row per limiter key, a sliding-window counter
 * shared by every serverless instance (`src/lib/rate-limit.ts`). Platform bookkeeping, not agency
 * data: no organization_id, read and written only as the system. The key is a rule name plus a
 * SHA-256 of the subject, so no IP address, email or user id is stored in the clear.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    /** Start of the current window, epoch milliseconds. */
    windowStart: bigint("window_start", { mode: "number" }).notNull(),
    count: integer("count").notNull().default(0),
    prevCount: integer("prev_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("rate_limits_expires_idx").on(t.expiresAt)],
);

/**
 * Cron heartbeat (Dec 14, 2026): one row per scheduled run, written by `withCronHeartbeat`.
 * `summary` holds counts and status codes only, never PHI, names or record ids. No
 * organization_id: a run covers every agency. Read and written only as the system.
 */
export const cronRuns = pgTable(
  "cron_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    cronName: text("cron_name").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ok: boolean("ok"),
    httpStatus: integer("http_status"),
    durationMs: integer("duration_ms"),
    summaryJson: jsonb("summary_json").$type<Record<string, number>>(),
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
  },
  (t) => [index("cron_runs_name_started_idx").on(t.cronName, t.startedAt)],
);

export const payFrequency = pgEnum("pay_frequency", ["weekly", "biweekly", "semimonthly", "monthly"]);

/**
 * The agency's pay schedule, with history (Sept 29, 2026: "pay periods can change anytime"). Each row
 * rules from `effectiveFrom` until the next row begins; the last period of the old schedule ends the
 * day before. Weekly and biweekly periods count from `anchorDate`; semimonthly is the 1st–15th and
 * 16th–end of month; monthly is the calendar month.
 */
export const paySchedules = pgTable("pay_schedules", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  effectiveFrom: date("effective_from").notNull(),
  frequency: payFrequency("frequency").notNull(),
  anchorDate: date("anchor_date").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
});

/**
 * Cancellation reasons, editable in Schedule settings. A fixed list in code would be simpler, but
 * an agency that keeps its own reasons is the reason the reference makes them editable, and the
 * reason is what shows up later when someone asks why the units were not delivered.
 */
export const cancellationReasons = pgTable("cancellation_reasons", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  label: text("label").notNull(),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});
export type CancellationReason = typeof cancellationReasons.$inferSelect;

// ---------- staff ----------

export const staff = pgTable(
  "staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    dob: date("dob").notNull(),
    gender: gender("gender").notNull(),
    /** AES-256-GCM ciphertext of the 9-digit SSN. Never logged or returned to the client except via `revealSsn`. */
    ssnEncrypted: text("ssn_encrypted").notNull(),
    ssnLast4: text("ssn_last4").notNull(),
    /** Hourly pay rate in dollars. Admin only. */
    payRate: numeric("pay_rate", { precision: 8, scale: 2 }).notNull(),
    /** Exempt from overtime: every hour pays at the regular rate (Sept 29, 2026). */
    overtimeExempt: boolean("overtime_exempt").notNull().default(false),
    /** Handwritten style the PDF stamps this person's signature in: classic | bold | natural. */
    signatureStyle: text("signature_style").notNull().default("classic"),
    /** Language the caregiver dictates shift notes in (Dec 14, 2026): a code from src/lib/languages.ts. The note itself is always English. */
    preferredLanguage: varchar("preferred_language", { length: 10 }).default("en"),
    address1: text("address1").notNull(),
    address2: text("address2"),
    city: text("city").notNull(),
    state: text("state").notNull().default("MN"),
    zip: text("zip").notNull(),
    /** Approximate home point for drive-time estimates (Dec 12, 2026): the home ZIP's centroid, filled lazily on the server. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    email: text("email"),
    phone: text("phone"),
    /** The caregiver agreed to work texts (Dec 14, 2026): only the zero-PHI missed-punch rescue text uses it. */
    smsConsent: boolean("sms_consent").notNull().default(false),
    smsConsentAt: timestamp("sms_consent_at", { withTimezone: true }),
    npi: text("npi"),
    umpi: text("umpi"),
    hireDate: date("hire_date").notNull(),
    /** Job title. Access level lives on `users.role`. */
    title: text("title").notNull(),
    active: boolean("active").notNull().default(true),
    /** The person's ID in the payroll system: ADP File #, Gusto employee ID, or QuickBooks employee ID (Dec 12, 2026). */
    payrollExternalId: text("payroll_external_id"),
    ...timestamps,
  },
  (t) => [
    check("staff_has_rendering_id", sql`${t.npi} is not null or ${t.umpi} is not null`),
    check("staff_ssn_last4", sql`${t.ssnLast4} ~ '^[0-9]{4}$'`),
    index("staff_last_name_idx").on(t.lastName),
  ],
);

/**
 * Pay rate history (Sept 29, 2026). A rate rules from `effectiveFrom` until the next one, so a raise in
 * the middle of a pay period pays the old rate before it and the new rate after. `staff.payRate` stays
 * the rate in effect today, for the screens that only need that.
 */
export const staffPayRates = pgTable(
  "staff_pay_rates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    rate: numeric("rate", { precision: 8, scale: 2 }).notNull(),
    effectiveFrom: date("effective_from").notNull(),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("staff_pay_rates_staff_idx").on(t.staffId, t.effectiveFrom)],
);

/**
 * Pay-period close (Dec 12, 2026). A batch is the locked snapshot of one pay period's payroll for one
 * provider: approving it freezes every caregiver's hours and pay into `payroll_batch_lines`, so a
 * re-download serves exactly what was exported even after notes change. Only one non-void batch may
 * exist per period and provider: `idempotency_key` is `start|end|provider` while active and is
 * rewritten when the batch is voided. `external_batch_id` / `external_line_id` are reserved for the
 * Phase 2 push to Gusto and QuickBooks over OAuth, which sets status `pushed`.
 */
export const payrollBatches = pgTable(
  "payroll_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    provider: text("provider").notNull(),
    status: text("status").notNull().default("locked"),
    includeHeld: boolean("include_held").notNull().default(false),
    totalRegularHours: numeric("total_regular_hours", { precision: 8, scale: 2 }).notNull().default("0"),
    totalOvertimeHours: numeric("total_overtime_hours", { precision: 8, scale: 2 }).notNull().default("0"),
    totalGrossPay: numeric("total_gross_pay", { precision: 10, scale: 2 }).notNull().default("0"),
    heldVisitCount: integer("held_visit_count").notNull().default(0),
    /** ADP's company code and batch ID as they were at lock, so a re-download is byte for byte the same file. */
    companyCode: text("company_code"),
    providerBatchId: text("provider_batch_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    externalBatchId: text("external_batch_id"),
    lockedAt: timestamp("locked_at", { withTimezone: true }).notNull().defaultNow(),
    lockedBy: uuid("locked_by").references(() => users.id),
    exportedAt: timestamp("exported_at", { withTimezone: true }),
    exportedBy: uuid("exported_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("payroll_batches_period_idx").on(t.periodStart, t.periodEnd), uniqueIndex("payroll_batches_org_idem_idx").on(t.organizationId, t.idempotencyKey)],
);
export type PayrollBatch = typeof payrollBatches.$inferSelect;

export const payrollBatchLines = pgTable(
  "payroll_batch_lines",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    batchId: uuid("batch_id").notNull().references(() => payrollBatches.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    staffName: text("staff_name").notNull(),
    /** Kept apart as well, because Gusto's import wants first and last name in their own columns. */
    firstName: text("first_name").notNull().default(""),
    lastName: text("last_name").notNull().default(""),
    title: text("title"),
    payrollExternalId: text("payroll_external_id"),
    regularHours: numeric("regular_hours", { precision: 8, scale: 2 }).notNull(),
    overtimeHours: numeric("overtime_hours", { precision: 8, scale: 2 }).notNull(),
    hourlyRate: numeric("hourly_rate", { precision: 8, scale: 2 }).notNull(),
    grossPay: numeric("gross_pay", { precision: 10, scale: 2 }).notNull(),
    readyVisitCount: integer("ready_visit_count").notNull().default(0),
    heldVisitCount: integer("held_visit_count").notNull().default(0),
    /** QuickBooks TimeActivity id for this caregiver's regular hours (Dec 12, 2026). Set means sent: a retry skips it. */
    externalLineId: text("external_line_id"),
    /** QuickBooks TimeActivity id for the overtime hours, which go as their own entry. */
    externalOvertimeLineId: text("external_overtime_line_id"),
    /** Why the last push of this line failed, sanitized: HTTP status and intuit_tid only. Cleared on success. */
    syncError: text("sync_error"),
    /**
     * When this caregiver's hours for the period reached payroll (Dec 14, 2026): every QuickBooks entry
     * for the line accepted, or the line exported in a CSV. A caregiver with a pushed line is never
     * pushed again for the period, so the catch-up push sends only who is still waiting.
     */
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    pushedBy: uuid("pushed_by").references(() => users.id),
    /**
     * The notes this line paid (Dec 14, 2026). A caregiver can have more than one line in a period: when
     * held notes clear after they were pushed, a catch-up line carries only the new hours, and these ids
     * say which notes those were. Null on lines frozen before this column existed.
     */
    visitIds: text("visit_ids").array(),
    ...timestamps,
  },
  (t) => [index("payroll_batch_lines_batch_idx").on(t.batchId)],
);
export type PayrollBatchLine = typeof payrollBatchLines.$inferSelect;

/**
 * Connected payroll accounts (Dec 12, 2026, Phase 2 foundation). One row per provider (QuickBooks
 * Online, Gusto). Tokens are AES-256-GCM ciphertext from `encryptField` and are redacted from every
 * audit snapshot (`REDACT` in audited.ts). Disconnecting revokes at the provider and nulls both tokens;
 * the row stays so who connected and disconnected, and when, remains on record.
 */
export const payrollConnections = pgTable(
  "payroll_connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    provider: text("provider").notNull(),
    environment: text("environment").notNull(),
    externalCompanyId: text("external_company_id"),
    externalCompanyName: text("external_company_name"),
    scopes: text("scopes").array().notNull().default([]),
    accessTokenEncrypted: text("access_token_encrypted"),
    refreshTokenEncrypted: text("refresh_token_encrypted"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
    status: text("status").notNull().default("disconnected"),
    connectedBy: uuid("connected_by").references(() => users.id),
    connectedAt: timestamp("connected_at", { withTimezone: true }),
    disconnectedBy: uuid("disconnected_by").references(() => users.id),
    disconnectedAt: timestamp("disconnected_at", { withTimezone: true }),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    lastError: text("last_error"),
    /**
     * The provider's active employees as last synced (Dec 12, 2026): id and display name only, for the
     * inline matching menu on the payroll page. No email, no other personal field.
     */
    employeeRoster: jsonb("employee_roster").$type<{ id: string; name: string }[]>(),
    ...timestamps,
  },
  (t) => [uniqueIndex("payroll_connections_provider_idx").on(t.organizationId, t.provider)],
);
export type PayrollConnection = typeof payrollConnections.$inferSelect;

// ---------- auth ----------

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    email: text("email").notNull(),
    /** Optional sign-in name (e.g. mustafa.ali), lowercase, never contains "@". Email always works too. */
    username: text("username"),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull(),
    staffId: uuid("staff_id").references(() => staff.id),
    active: boolean("active").notNull().default(true),
    /** Consecutive failed sign-ins; reset on success. Five in a row locks the account for a while. */
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    /** When this login finished (or skipped) the first-run onboarding. Null shows it on next page load. */
    onboardedAt: timestamp("onboarded_at", { withTimezone: true }),
    /** Two-step verification (Dec 12, 2026): the authenticator secret, AES-256-GCM via crypto.ts. Never select into a page. */
    totpSecretEncrypted: text("totp_secret_encrypted"),
    totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
    /** The last 30-second step a code was accepted for, so one code cannot be used twice. */
    totpLastStep: integer("totp_last_step"),
    /** SHA-256 of each unused recovery code; a used one is removed. */
    totpRecoveryHashes: text("totp_recovery_hashes").array(),
    /**
     * EVVora founder / platform staff (Dec 13, 2026): opens /admin/agencies across every agency.
     * Never set from an agency's Settings or staff Login tab: only `npm run db:platform-admin` or an
     * existing platform admin can grant it.
     */
    isPlatformAdmin: boolean("is_platform_admin").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("users_email_idx").on(sql`lower(${t.email})`), uniqueIndex("users_username_idx").on(sql`lower(${t.username})`)],
);

export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Last page load or idle-banner ping (src/lib/session-policy.ts). Written at most every 2 minutes by page loads. */
    lastActivityAt: timestamp("last_activity_at", { withTimezone: true }).notNull().defaultNow(),
    /** Set when a caregiver's shift session locks after 2 hours idle. A locked session signs nobody in. */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    /** Caregiver app only: SHA-256 of a secret the phone keeps behind Face ID. Presenting it unlocks an idle-locked shift session (never past its 12 hours). */
    unlockSecretHash: text("unlock_secret_hash"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * Staff passkeys (Dec 12, 2026): Face ID / Touch ID sign-in. Only the public key is stored; the
 * private key never leaves the device. Revoked rows are kept so the audit trail still reads.
 */
export const userPasskeys = pgTable(
  "user_passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    credentialId: text("credential_id").notNull(),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull().default(0),
    transports: text("transports").array(),
    deviceLabel: text("device_label"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
  },
  (t) => [uniqueIndex("user_passkeys_credential_idx").on(t.credentialId), index("user_passkeys_user_idx").on(t.userId)],
);

/**
 * Short-lived sign-in state (Dec 12, 2026): a WebAuthn challenge, or a password that was right
 * and now waits for its two-step code. The browser holds a random token in an httpOnly cookie;
 * only its SHA-256 is stored. Single use, minutes long.
 */
export const authChallenges = pgTable(
  "auth_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    challenge: text("challenge"),
    /** A new authenticator secret during setup, encrypted, until the first code proves it. */
    pendingSecretEncrypted: text("pending_secret_encrypted"),
    keepLoggedIn: boolean("keep_logged_in").notNull().default(true),
    method: text("method"),
    next: text("next"),
    attempts: integer("attempts").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("auth_challenges_token_idx").on(t.tokenHash),
    check("auth_challenges_kind_chk", sql`${t.kind} in ('passkey_login', 'passkey_register', 'mfa')`),
  ],
);

/** Computers that skip the two-step code for 30 days ("Don't ask again on this computer"). */
export const trustedDevices = pgTable(
  "trusted_devices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    label: text("label"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("trusted_devices_token_idx").on(t.tokenHash), index("trusted_devices_user_idx").on(t.userId)],
);

// One-time password-reset tokens (Sept 30, 2026). Only the SHA-256 of the token is stored; the
// plain token lives in the emailed link and nowhere else. Rows are single-use and short-lived.
export const passwordResets = pgTable(
  "password_resets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("password_resets_user_idx").on(t.userId), index("password_resets_hash_idx").on(t.tokenHash)],
);

// ---------- people served ----------

export const people = pgTable(
  "people",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    preferredName: text("preferred_name"),
    /** Handwritten style the PDF stamps this client's signature in: classic | bold | natural. */
    signatureStyle: text("signature_style").notNull().default("classic"),
    dob: date("dob").notNull(),
    /** Sex recorded at birth. Nullable: rows created before this existed have none. */
    sexAtBirth: gender("sex_at_birth"),
    /** Language the client reads (Dec 16, 2026): a code from src/lib/languages.ts. Decides whether a Share summary may be sent in Somali. */
    preferredLanguage: varchar("preferred_language", { length: 10 }).notNull().default("en"),
    /** PMI number (PMI #), 8 digits. Goes to the aggregator and 837P loop 2010BA/NM109. */
    pmi: text("pmi").notNull(),
    waiverProgram: waiverProgram("waiver_program").notNull(),
    county: text("county").notNull(),
    caseManagerName: text("case_manager_name").notNull(),
    caseManagerPhone: text("case_manager_phone"),
    caseManagerEmail: text("case_manager_email"),
    guardianName: text("guardian_name"),
    guardianRelationship: text("guardian_relationship"),
    guardianPhone: text("guardian_phone"),
    guardianEmail: text("guardian_email"),
    /** Storage path of the client's photo, or null. The bytes live in stored_files. */
    photoPath: text("photo_path"),
    /** Bumped on every upload so a replaced photo is not served from cache. */
    photoUpdatedAt: timestamp("photo_updated_at", { withTimezone: true }),
    emergencyContactName: text("emergency_contact_name"),
    emergencyContactRelationship: text("emergency_contact_relationship"),
    emergencyContactPhone: text("emergency_contact_phone"),
    emergencyContactEmail: text("emergency_contact_email"),
    /** Consultation Services provider (waiver service supporting self-directed plans). */
    consultProviderName: text("consult_provider_name"),
    consultContactName: text("consult_contact_name"),
    consultPhone: text("consult_phone"),
    consultEmail: text("consult_email"),
    /** Scrypt hash of the client's signing code. The person enters it to co-sign a shift note. */
    signatureCodeHash: text("signature_code_hash"),
    /**
     * The code, encrypted with DATA_ENCRYPTION_KEY, so an admin can read it back when the client
     * forgets. The hash above is still what verification uses. Never select this into a page;
     * go through `revealClientCode`, which is audited.
     */
    signatureCodeEncrypted: text("signature_code_encrypted"),
    signatureCodeSetAt: timestamp("signature_code_set_at", { withTimezone: true }),
    /** When the current code was last texted to the person, and where it went. */
    signatureCodeSentAt: timestamp("signature_code_sent_at", { withTimezone: true }),
    signatureCodeSentTo: text("signature_code_sent_to"),
    /** The person agreed to receive text messages. Required before the app texts a signing code. */
    smsConsent: boolean("sms_consent").notNull().default(false),
    smsConsentAt: timestamp("sms_consent_at", { withTimezone: true }),
    address1: text("address1"),
    address2: text("address2"),
    city: text("city"),
    state: text("state").default("MN"),
    zip: text("zip"),
    /** Approximate service point for drive-time estimates (Dec 12, 2026): verified EVV clock-in GPS, else the ZIP centroid. Filled lazily on the server. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    phone: text("phone"),
    email: text("email"),
    status: personStatus("status").notNull().default("intake"),
    /** The system this client was imported from on /clients/migrate (caretap, hhaexchange, csv), and when. */
    importSource: text("import_source"),
    importedAt: timestamp("imported_at", { withTimezone: true }),
    serviceStartDate: date("service_start_date"),
    /** Staff administer or assist with medications for this person (245D.05). Shows the Medical tab. */
    medicationSupport: boolean("medication_support").notNull().default(false),
    /** Per-person activity statements staff can pick on a note. Empty means use the default library with the person's name. */
    activityLibrary: text("activity_library").array().notNull().default(sql`'{}'::text[]`),
    dischargedOn: date("discharged_on"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("people_pmi_idx").on(t.organizationId, t.pmi),
    index("people_last_name_idx").on(t.lastName),
    check("people_pmi_format", sql`${t.pmi} ~ '^[0-9]{8}$'`),
  ],
);

// ---------- sites and programs ----------

export const sites = pgTable("sites", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  name: text("name").notNull(),
  type: siteType("type").notNull(),
  licenseNumber: text("license_number"),
  address1: text("address1"),
  address2: text("address2"),
  city: text("city"),
  state: text("state").default("MN"),
  zip: text("zip"),
  phone: text("phone"),
  active: boolean("active").notNull().default(true),
  ...timestamps,
});

/** A licensed service line delivered from a site. `serviceTypeId` is a key into src/lib/services.ts. */
export const programs = pgTable(
  "programs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id),
    serviceTypeId: text("service_type_id").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("programs_site_idx").on(t.siteId)],
);

// ---------- service agreements (authorizations) ----------

export const serviceAgreements = pgTable(
  "service_agreements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    programId: uuid("program_id").references(() => programs.id),
    /** DHS service agreement / authorization number. */
    agreementNumber: text("agreement_number").notNull(),
    /** HCPCS procedure code, e.g. H2014. */
    serviceCode: text("service_code").notNull(),
    /** Up to four two-character modifiers, e.g. ["UC","U3"]. */
    modifiers: text("modifiers").array().notNull().default(sql`'{}'::text[]`),
    authorizedUnits: integer("authorized_units").notNull(),
    unitRate: numeric("unit_rate", { precision: 10, scale: 2 }).notNull(),
    /** Minutes per unit, e.g. 15. Drives unit computation from clock times. */
    unitMinutes: integer("unit_minutes").notNull().default(15),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    authorizingCounty: text("authorizing_county").notNull(),
    /**
     * Units already used before EVVora (Dec 12, 2026): an authorization imported from another system
     * mid-year keeps its remaining balance. Every units-used count adds this to the completed notes.
     */
    priorUnitsUsed: integer("prior_units_used").notNull().default(0),
    status: agreementStatus("status").notNull().default("active"),
    /** Uploaded service agreement PDF, relative to the uploads directory. */
    documentPath: text("document_path"),
    documentName: text("document_name"),
    /** Archived agreements are kept, and listed apart, so an old year's paperwork stops crowding the current one. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id),
    /**
     * Renewal pending (Dec 14, 2026): the county has been asked to renew and is late, as counties
     * usually are. While set, care may continue past the end date for the grace window in
     * `src/lib/renewal-bridge.ts`, and past the units without an override. Notes from the gap wait
     * at billing until the renewal is entered; nothing is billed against dates the county has not
     * authorized. Cleared when the renewal is entered.
     */
    renewalRequestedOn: date("renewal_requested_on"),
    renewalMarkedBy: uuid("renewal_marked_by").references(() => users.id),
    renewalNote: text("renewal_note"),
    ...timestamps,
  },
  (t) => [
    index("agreements_person_idx").on(t.personId),
    check("agreements_units_positive", sql`${t.authorizedUnits} > 0`),
    check("agreements_date_order", sql`${t.endDate} >= ${t.startDate}`),
  ],
);

// ---------- visits ----------

export interface VisitTask {
  code: string;
  label: string;
  completed: boolean;
  /** Outcome status from the shift companion (Dec 11, 2026); `completed` is true for met and partial. */
  status?: "planned" | "met" | "partial" | "not_met";
}

/**
 * The visit record is shaped for the HHAeXchange aggregator and the 837P claim
 * line from birth. Identifiers are snapshotted onto the row at clock-in so a
 * later change to a person or staff record never rewrites history.
 */
export const visits = pgTable(
  "visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id),
    serviceAgreementId: uuid("service_agreement_id")
      .notNull()
      .references(() => serviceAgreements.id),
    programId: uuid("program_id").references(() => programs.id),

    // Snapshotted identifiers
    providerTaxId: text("provider_tax_id").notNull(),
    pmi: text("pmi").notNull(),
    serviceCode: text("service_code").notNull(),
    modifiers: text("modifiers").array().notNull().default(sql`'{}'::text[]`),
    renderingIdType: staffIdType("rendering_id_type").notNull(),
    renderingId: text("rendering_id").notNull(),

    /** CMS place-of-service code: 12 home, 99 other, 04 homeless shelter, 14 group home, etc. */
    placeOfService: text("place_of_service").notNull(),
    units: integer("units").notNull().default(0),

    clockInAt: timestamp("clock_in_at", { withTimezone: true }).notNull(),
    clockOutAt: timestamp("clock_out_at", { withTimezone: true }),
    /** Null only when the phone had no GPS fix at clock-in (`gpsPending`); EVV review flags those. */
    clockInLat: doublePrecision("clock_in_lat"),
    clockInLng: doublePrecision("clock_in_lng"),
    clockInAccuracyM: doublePrecision("clock_in_accuracy_m"),
    clockOutLat: doublePrecision("clock_out_lat"),
    clockOutLng: doublePrecision("clock_out_lng"),
    clockOutAccuracyM: doublePrecision("clock_out_accuracy_m"),

    /**
     * The mobile shift companion (Dec 11, 2026). Each punch carries the device's idempotency key so a
     * retried or queued punch never makes a second visit or closes one twice; `recordedOffline` marks
     * a punch captured with no signal and synced later (its times are the device's, not the sync's);
     * `gpsPending` marks a punch the phone could not place.
     */
    clockInKey: text("clock_in_key"),
    clockOutKey: text("clock_out_key"),
    recordedOffline: boolean("recorded_offline").notNull().default(false),
    gpsPending: boolean("gps_pending").notNull().default(false),

    /** True when any timestamp or location was keyed in rather than captured live. */
    manualEntry: boolean("manual_entry").notNull().default(false),
    /** Set when someone confirms the paper or verbal evidence behind a manual entry is on file. */
    manualEvidenceAt: timestamp("manual_evidence_at", { withTimezone: true }),
    manualEvidenceBy: uuid("manual_evidence_by").references(() => users.id),
    manualEntryReason: text("manual_entry_reason"),

    tasks: jsonb("tasks").$type<VisitTask[]>().notNull().default([]),
    shiftNote: text("shift_note"),

    /** Structured documentation captured with the note. */
    interactionLevel: interactionLevel("interaction_level"),
    skills: text("skills").array().notNull().default(sql`'{}'::text[]`),
    /** Daily activities the caregiver selected from the person's activity library. */
    activities: text("activities").array().notNull().default(sql`'{}'::text[]`),
    /** Staff attestation and supervisor approval of the documentation. */
    staffSignedAt: timestamp("staff_signed_at", { withTimezone: true }),
    /** The signer's signature style at the moment they signed, so a later preference change never alters a signed note. */
    staffSignatureStyle: text("staff_signature_style"),
    clientSignatureStyle: text("client_signature_style"),
    /** Set automatically when the caregiver submits. A supervisor can return the note instead. */
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id),
    returnedAt: timestamp("returned_at", { withTimezone: true }),
    returnedBy: uuid("returned_by").references(() => users.id),
    returnReason: text("return_reason"),
    /** Scheduled shift this visit fulfilled, when one existed. */
    shiftId: uuid("shift_id"),
    /** When and where the note was last saved, from the device that saved it. */
    noteSavedAt: timestamp("note_saved_at", { withTimezone: true }),
    noteSavedBy: uuid("note_saved_by").references(() => users.id),
    noteSavedLat: doublePrecision("note_saved_lat"),
    noteSavedLng: doublePrecision("note_saved_lng"),

    /** Set when the person entered their signing code after reading the shift note. */
    clientSignedAt: timestamp("client_signed_at", { withTimezone: true }),
    /** Why the visit was closed without a client signature, when it was. */
    clientUnsignedReason: text("client_unsigned_reason"),
    /**
     * How the client signed (Dec 9, 2026): "pin" (their private code on the caregiver's phone),
     * "passkey_biometric" (Face ID / Touch ID on their own phone), "sms_link" or "unable".
     * Null on notes signed before this existed, which were all signed with the code.
     */
    clientSignMethod: text("client_sign_method"),
    /** The passkey credential that signed, when the method is passkey_biometric. */
    clientSignCredentialId: text("client_sign_credential_id"),
    /** SHA-256 of the canonical note fields the client signed (`noteHash` in src/lib/client-sign). */
    clientSignedNoteHash: text("client_signed_note_hash"),
    /** What happened, when something did (Sept 29, 2026). Null prints "None reported". */
    incidentNote: text("incident_note"),
    /**
     * Billing lock (Oct 19, 2026): set when a biller approves a claim holding this note. A locked
     * note is never overwritten; later changes are `note_addenda`. The snapshot taken at the lock
     * is in `note_versions`. Cleared only when the claim is taken back before it left EVVora.
     */
    lockedAt: timestamp("locked_at", { withTimezone: true }),
    lockedBy: uuid("locked_by").references(() => users.id),
    /** For a manual note: the address a supervisor chose or typed for each end of the visit, beside the point it resolved to. */
    clockInAddress: text("clock_in_address"),
    clockOutAddress: text("clock_out_address"),
    /**
     * Audit Protection (Dec 9, 2026), written when the caregiver signs: the highest text overlap of
     * this narrative with their recent notes (`src/lib/note-similarity.ts`), which note it matched,
     * whether the warning fired, and when the caregiver confirmed it reflects this visit anyway.
     */
    maxSimilarityPct: integer("max_similarity_pct"),
    matchedSessionId: uuid("matched_session_id"),
    auditProtectionTriggered: boolean("audit_protection_triggered").notNull().default(false),
    similarityAttestedAt: timestamp("similarity_attested_at", { withTimezone: true }),

    /**
     * Rate snapshots (Dec 14, 2026): the agreement's billable rate per unit and the caregiver's hourly
     * pay rate in effect on the visit date, frozen by the `visits_rate_snapshot` trigger the moment the
     * visit is completed (or inserted completed). Once set they never change, so a raise, a new
     * agreement rate or a DWRS update moves no historical revenue, labor or margin on /owner.
     */
    unitRateSnapshot: numeric("unit_rate_snapshot", { precision: 10, scale: 2 }),
    payRateSnapshot: numeric("pay_rate_snapshot", { precision: 8, scale: 2 }),
    ratesLockedAt: timestamp("rates_locked_at", { withTimezone: true }),

    status: visitStatus("status").notNull().default("in_progress"),
    evvStatus: evvStatus("evv_status").notNull().default("pending"),

    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    updatedBy: uuid("updated_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("visits_person_idx").on(t.personId),
    index("visits_staff_idx").on(t.staffId),
    index("visits_agreement_idx").on(t.serviceAgreementId),
    index("visits_clock_in_idx").on(t.clockInAt),
    uniqueIndex("visits_clock_in_key_idx").on(t.clockInKey),
    uniqueIndex("visits_clock_out_key_idx").on(t.clockOutKey),
    check("visits_manual_reason", sql`${t.manualEntry} = false or ${t.manualEntryReason} is not null`),
    check("visits_completed_has_clock_out", sql`${t.status} <> 'completed' or ${t.clockOutAt} is not null`),
    check("visits_clock_order", sql`${t.clockOutAt} is null or ${t.clockOutAt} >= ${t.clockInAt}`),
    check("visits_pos_format", sql`${t.placeOfService} ~ '^[0-9]{2}$'`),
  ],
);

/** Every change to a visit after creation. Exported to the aggregator alongside the visit. */
export const visitEdits = pgTable(
  "visit_edits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id, { onDelete: "cascade" }),
    editedBy: uuid("edited_by")
      .notNull()
      .references(() => users.id),
    editedAt: timestamp("edited_at", { withTimezone: true }).notNull().defaultNow(),
    reason: text("reason").notNull(),
    /** { field: { from, to } } */
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull(),
  },
  (t) => [index("visit_edits_visit_idx").on(t.visitId)],
);

// ---------- client documents ----------

/**
 * The kinds of client document this agency keeps, and which of them every client record must hold.
 * Seeded with the Minnesota 245D minimum (locked as required); the agency adds its own and sets how
 * often each renews. Types are deactivated, never deleted, so old files keep their label.
 */
export const documentTypes = pgTable("document_types", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  /** Stable handle. For the seeded types it equals the legacy `document_category` value. */
  key: text("key").notNull(),
  label: text("label").notNull(),
  /** Counts toward "on file" on every client's checklist. */
  required: boolean("required").notNull().default(true),
  /** The 245D minimum: stays required and cannot be removed. */
  locked: boolean("locked").notNull().default(false),
  /** Months until a document of this type must be replaced; null means once, at intake. */
  renewMonths: integer("renew_months"),
  sortOrder: integer("sort_order").notNull().default(0),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("document_types_org_key_idx").on(t.organizationId, t.key)]);

/** Support plans, abuse prevention plans, treatment goals, and other files staff need while serving a person. */
export const clientDocuments = pgTable(
  "client_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    /** Legacy bucket, kept for old rows and exports; `documentTypeId` is what the checklist reads. */
    category: documentCategory("category").notNull(),
    documentTypeId: uuid("document_type_id").references(() => documentTypes.id),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    filePath: text("file_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    effectiveOn: date("effective_on"),
    note: text("note"),
    /** Archived files leave the checklist and the list but stay on the record and can be restored. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id),
    /** The document's text, read by the model at upload so the file can be searched. Null until read. */
    extractedText: text("extracted_text"),
    extractedAt: timestamp("extracted_at", { withTimezone: true }),
    /** One line saying what the model took the document to be, shown beside the file. */
    extractionSummary: text("extraction_summary"),
    extractionModel: text("extraction_model"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [index("client_documents_person_idx").on(t.personId)],
);

// ---------- caregiver assignments and credentials ----------

/** Which caregivers serve which people. `orientedOn` records 245D.09, subd. 4a orientation to that person's needs. */
export const assignments = pgTable(
  "assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    active: boolean("active").notNull().default(true),
    orientedOn: date("oriented_on"),
    ...timestamps,
  },
  (t) => [uniqueIndex("assignments_pair_idx").on(t.staffId, t.personId), index("assignments_person_idx").on(t.personId)],
);

/** Training, certifications, and clearances per staff member (245D.09, 245C). */
/**
 * Files kept on a staff member: the background study, certificates, tax and employment forms.
 * A document can hang off one credential row so the certificate sits beside the training it proves.
 * Bytes live in stored_files, like every other upload; this row is the index.
 */
export const staffDocuments = pgTable(
  "staff_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    category: staffDocumentCategory("category").notNull(),
    title: text("title").notNull(),
    fileName: text("file_name").notNull(),
    filePath: text("file_path").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    /** The credential this file is evidence for, when it is. Cleared, not cascaded, if that row goes. */
    credentialId: uuid("credential_id").references((): AnyPgColumn => staffCredentials.id, { onDelete: "set null" }),
    note: text("note"),
    /** The document's text, read by the model at upload so the file can be searched. Null until read. */
    extractedText: text("extracted_text"),
    extractedAt: timestamp("extracted_at", { withTimezone: true }),
    /** One line saying what the model took the document to be, shown beside the file. */
    extractionSummary: text("extraction_summary"),
    extractionModel: text("extraction_model"),
    uploadedBy: uuid("uploaded_by")
      .notNull()
      .references(() => users.id),
    ...timestamps,
  },
  (t) => [index("staff_documents_staff_idx").on(t.staffId), index("staff_documents_credential_idx").on(t.credentialId)],
);
export type StaffDocument = typeof staffDocuments.$inferSelect;

export const staffCredentials = pgTable(
  "staff_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    type: credentialType("type").notNull(),
    title: text("title").notNull(),
    completedOn: date("completed_on").notNull(),
    expiresOn: date("expires_on"),
    hours: numeric("hours", { precision: 5, scale: 1 }),
    /** The trainer or instructor. A training record without one does not satisfy the licensor. */
    instructor: text("instructor"),
    /** Months until this record is due again, when the agency chooses (evaluations: 3 or 12). */
    renewMonths: integer("renew_months"),
    note: text("note"),
    ...timestamps,
  },
  (t) => [index("credentials_staff_idx").on(t.staffId), check("credentials_date_order", sql`${t.expiresOn} is null or ${t.expiresOn} >= ${t.completedOn}`)],
);

// ---------- life plan goals ----------

/** Outcomes from the support plan, tracked with yes/no questions answered in every visit note. */
export const goals = pgTable(
  "goals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description"),
    /** Short category used for the icon: social, daily_living, health, community, employment, communication, other. */
    category: text("category").notNull().default("other"),
    /** The outcome as the support plan addendum states it — a paragraph, not a line (Sept 22, 2026). */
    outcome: text("outcome"),
    /** Supports and methods: what staff do, when, and how (from the addendum). */
    supports: text("supports"),
    /** How progress is measured and how often it is reviewed. */
    measurement: text("measurement"),
    status: goalStatus("status").notNull().default("active"),
    startDate: date("start_date"),
    targetDate: date("target_date"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("goals_person_idx").on(t.personId)],
);

export const goalQuestions = pgTable(
  "goal_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    goalId: uuid("goal_id")
      .notNull()
      .references(() => goals.id, { onDelete: "cascade" }),
    prompt: text("prompt").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("goal_questions_goal_idx").on(t.goalId)],
);

export const goalResponses = pgTable(
  "goal_responses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    visitId: uuid("visit_id")
      .notNull()
      .references(() => visits.id, { onDelete: "cascade" }),
    questionId: uuid("question_id")
      .notNull()
      .references(() => goalQuestions.id, { onDelete: "cascade" }),
    response: goalResponse("response").notNull(),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("goal_responses_visit_question_idx").on(t.visitId, t.questionId), index("goal_responses_question_idx").on(t.questionId)],
);

/**
 * A supervisor's periodic judgement of a goal. Goals without yes/no questions are measured only
 * this way; goals with questions get both. Insert-only: the history is the point.
 */
/**
 * The progress log under an outcome (Sept 22, 2026, user's pick "D"): one row each time a visit
 * addressed it (with the caregiver's one line, or none) and for entries a coordinator adds by hand.
 * Reviews stay in `goal_reviews`; the log on screen merges the two.
 */
/**
 * Per-role ability overrides (Sept 28, 2026): one row per role and ability the agency has changed
 * from the default in `src/lib/abilities.ts`. No row means the default. Administrator has no rows.
 */
export const roleAbilities = pgTable(
  "role_abilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    role: text("role").notNull(),
    ability: text("ability").notNull(),
    allowed: boolean("allowed").notNull(),
    updatedBy: uuid("updated_by").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("role_abilities_role_ability_idx").on(t.organizationId, t.role, t.ability)],
);

export const goalEntries = pgTable(
  "goal_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    goalId: uuid("goal_id").notNull().references(() => goals.id, { onDelete: "cascade" }),
    /** The visit that addressed the outcome; null for an entry added by hand. */
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "cascade" }),
    body: text("body"),
    recordedBy: uuid("recorded_by").references(() => users.id),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("goal_entries_goal_idx").on(t.goalId, t.recordedAt), index("goal_entries_visit_idx").on(t.visitId)],
);

export const goalReviews = pgTable(
  "goal_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    goalId: uuid("goal_id").notNull().references(() => goals.id, { onDelete: "cascade" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }).notNull().defaultNow(),
    /** on_track | needs_attention | met | not_met */
    assessment: text("assessment").notNull(),
    note: text("note").notNull(),
  },
  (t) => [index("goal_reviews_goal_idx").on(t.goalId, t.reviewedAt)],
);
export type GoalReview = typeof goalReviews.$inferSelect;

/**
 * Semi-annual / annual progress reviews (Dec 9, 2026). The numbers are compiled from notes, the MAR
 * and outcome answers on screen; this row holds only what a coordinator wrote or chose — summaries,
 * recommendations, the clinical and coordination note, external notes and the print flags — plus,
 * once finalized, a frozen snapshot of the compiled numbers so the exported PDF never drifts.
 * A finalized row is never edited: saving again starts a new draft for the same window.
 */
export const progressReviews = pgTable(
  "progress_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    /** semi_annual | annual */
    kind: text("kind").notNull().default("semi_annual"),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    /** draft | final */
    status: text("status").notNull().default("draft"),
    /** The coordinator's edits: see `ProgressReviewDraft` in src/lib/progress-review.ts. */
    draft: jsonb("draft").notNull().default({}),
    /** The compiled numbers as they stood when the review was finalized. */
    snapshot: jsonb("snapshot"),
    authorUserId: uuid("author_user_id").references(() => users.id),
    finalizedAt: timestamp("finalized_at", { withTimezone: true }),
    finalizedBy: uuid("finalized_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("progress_reviews_person_idx").on(t.personId, t.periodStart, t.periodEnd)],
);
export type ProgressReview = typeof progressReviews.$inferSelect;

// ---------- scheduling ----------

export const shifts = pgTable(
  "shifts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id),
    serviceAgreementId: uuid("service_agreement_id")
      .notNull()
      .references(() => serviceAgreements.id),
    startAt: timestamp("start_at", { withTimezone: true }).notNull(),
    endAt: timestamp("end_at", { withTimezone: true }).notNull(),
    status: shiftStatus("status").notNull().default("scheduled"),
    note: text("note"),
    /** Why a cancelled shift was cancelled, and who called it off. The reference keeps a cancelled
     *  event on the schedule in red rather than deleting it, and so do we: the cancellation is the
     *  record, and a deleted row cannot answer "why was nobody there on Tuesday". */
    cancelledBy: text("cancelled_by"),
    cancelReasonId: uuid("cancel_reason_id"),
    cancelNote: text("cancel_note"),
    /** Shifts created together by "repeat weekly" share a series id. */
    seriesId: uuid("series_id"),
    createdBy: uuid("created_by").references(() => users.id),
    /** Set once the "shift starting in 15 minutes" push went out, so the cron sends it once. */
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
    /** Missed-punch rescue pings (Dec 14, 2026): set before the push goes out, so each is sent once. */
    lateClockInRescueSentAt: timestamp("late_clock_in_rescue_sent_at", { withTimezone: true }),
    lateClockOutRescueSentAt: timestamp("late_clock_out_rescue_sent_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [index("shifts_staff_start_idx").on(t.staffId, t.startAt), index("shifts_person_start_idx").on(t.personId, t.startAt), check("shifts_time_order", sql`${t.endAt} > ${t.startAt}`)],
);

/**
 * A weekly visit carried over from the old system (Dec 12, 2026), waiting for its client to go live.
 * Activating a ready client on /clients/migrate turns each template into scheduled shifts; until
 * then nothing reaches the schedule, so an unbillable visit cannot be booked for a client in intake.
 */
export const migrationShiftTemplates = pgTable(
  "migration_shift_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    /** 0 = Sunday. */
    weekday: integer("weekday").notNull(),
    /** Central wall-clock times, "HH:MM". An end at or before the start runs past midnight. */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** Set once the template has been turned into shifts. */
    stagedAt: timestamp("staged_at", { withTimezone: true }),
    seriesId: uuid("series_id"),
    ...timestamps,
  },
  (t) => [index("migration_shift_templates_person_idx").on(t.personId), check("migration_shift_templates_weekday", sql`${t.weekday} between 0 and 6`)],
);

/** A first-to-claim offer of an open shift to every eligible caregiver (Dec 12, 2026). */
export const shiftOfferStatus = pgEnum("shift_offer_status", ["open", "claimed", "withdrawn", "expired"]);

export const shiftOffers = pgTable(
  "shift_offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    shiftId: uuid("shift_id").notNull().references(() => shifts.id, { onDelete: "cascade" }),
    offeredStaffIds: uuid("offered_staff_ids").array().notNull(),
    claimedByStaffId: uuid("claimed_by_staff_id").references(() => staff.id),
    status: shiftOfferStatus("status").notNull().default("open"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("shift_offers_shift_idx").on(t.shiftId, t.status)],
);

// ---------- native caregiver app (Dec 13, 2026) ----------

/**
 * An Expo push token for one phone. The app registers it after sign-in; shift reminders and
 * open-shift broadcasts go to every active token of a caregiver. A push never carries PHI: its text
 * comes only from `src/lib/mobile/push.ts`, which knows two fixed sentences.
 */
export const devicePushTokens = pgTable(
  "device_push_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "cascade" }),
    expoPushToken: text("expo_push_token").notNull(),
    platform: text("platform").notNull(),
    active: boolean("active").notNull().default(true),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [uniqueIndex("device_push_tokens_token_idx").on(t.expoPushToken), index("device_push_tokens_staff_idx").on(t.staffId, t.active)],
);
export type DevicePushToken = typeof devicePushTokens.$inferSelect;

/**
 * One row per record the phone queued and later synced (`POST /api/mobile/evv/sync`). The unique
 * (user, client event id) pair is what makes a replay answer "already done" instead of acting twice,
 * and the row keeps when the phone says the punch happened against when the server received it:
 * the EVV audit trail of an offline punch. No narrative or code is stored here.
 */
export const mobileSyncEvents = pgTable(
  "mobile_sync_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientEventId: text("client_event_id").notNull(),
    kind: text("kind").notNull(),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    offline: boolean("offline").notNull().default(false),
    status: text("status").notNull(),
    message: text("message"),
    ...timestamps,
  },
  (t) => [uniqueIndex("mobile_sync_events_client_idx").on(t.userId, t.clientEventId), index("mobile_sync_events_visit_idx").on(t.visitId)],
);

/**
 * What a caregiver's phone sent while the office was changing the same visit (Dec 14, 2026). When
 * an offline clock-out or note arrives after the office voided, closed or edited that visit, the
 * sync route never overwrites the office's version: the caregiver's times, note and duties are kept
 * here, the phone is told `conflict`, and an admin task points the office at it. The client's
 * signing code is never stored, only whether one was entered.
 */
export const mobileSyncConflicts = pgTable(
  "mobile_sync_conflicts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").references(() => staff.id),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "set null" }),
    clientEventId: text("client_event_id").notNull(),
    kind: text("kind").notNull(),
    /** voided | closed | edited_by_office | signed_locked */
    reason: text("reason").notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    offline: boolean("offline").notNull().default(false),
    /** What the caregiver sent: narrative, duties, GPS, the signature mode (never the code). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("mobile_sync_conflicts_client_idx").on(t.userId, t.clientEventId), index("mobile_sync_conflicts_visit_idx").on(t.visitId)],
);

/**
 * Voice clips a caregiver recorded on the phone during a visit (Dec 14, 2026). The audio lives in
 * `stored_files`; this row is the index. Additive only: a clip never changes the note or the times.
 */
export const visitVoiceClips = pgTable(
  "visit_voice_clips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").references(() => staff.id),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientEventId: text("client_event_id").notNull(),
    filePath: text("file_path").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    durationMs: integer("duration_ms"),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull(),
    offline: boolean("offline").notNull().default(false),
    ...timestamps,
  },
  (t) => [uniqueIndex("visit_voice_clips_client_idx").on(t.userId, t.clientEventId), index("visit_voice_clips_visit_idx").on(t.visitId)],
);

// ---------- medications (245D.05) ----------

export const medications = pgTable(
  "medications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    dose: text("dose").notNull(),
    route: text("route").notNull().default("oral"),
    /** Human frequency, e.g. "Twice daily". */
    frequency: text("frequency").notNull(),
    /** Scheduled clock times, 24h "HH:MM", one administration expected per time per day. */
    times: text("times").array().notNull().default(sql`'{}'::text[]`),
    instructions: text("instructions"),
    prescriber: text("prescriber"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("medications_person_idx").on(t.personId)],
);

export const medicationAdministrations = pgTable(
  "medication_administrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    medicationId: uuid("medication_id")
      .notNull()
      .references(() => medications.id, { onDelete: "cascade" }),
    personId: uuid("person_id")
      .notNull()
      .references(() => people.id),
    scheduledDate: date("scheduled_date").notNull(),
    scheduledTime: text("scheduled_time").notNull(),
    status: medAdminStatus("status").notNull(),
    givenAt: timestamp("given_at", { withTimezone: true }),
    recordedBy: uuid("recorded_by")
      .notNull()
      .references(() => users.id),
    staffId: uuid("staff_id").references(() => staff.id),
    visitId: uuid("visit_id").references(() => visits.id),
    note: text("note"),
    ...timestamps,
  },
  (t) => [uniqueIndex("med_admin_slot_idx").on(t.medicationId, t.scheduledDate, t.scheduledTime), index("med_admin_person_date_idx").on(t.personId, t.scheduledDate)],
);

// ---------- audit log ----------

/** Postgres bytea. PGlite hands back Uint8Array, postgres-js hands back Buffer; storage.ts normalizes. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });

/** Uploaded files (service agreement letters, support plans). Stored in the database so every host is stateless and files are private behind login. */
export const storedFiles = pgTable(
  "stored_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    path: text("path").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("stored_files_path_idx").on(t.path)],
);

/**
 * Rendered note PDFs, keyed by a hash of their content (Sept 28, 2026, user: "it takes forever to
 * prepare the note"). Rendering costs seconds on a cold serverless instance and the in-memory
 * cache dies with the instance, so a finished PDF is kept here and served by any instance. An edit
 * changes the key, so nothing stale is ever served; old rows are pruned as new ones are written.
 */
export const renderedPdfs = pgTable(
  "rendered_pdfs",
  {
    key: text("key").primaryKey(),
    organizationId: tenantId(),
    bytes: bytea("bytes").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
);


export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    action: auditAction("action").notNull(),
    tableName: text("table_name").notNull(),
    recordId: text("record_id"),
    before: jsonb("before"),
    after: jsonb("after"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_record_idx").on(t.tableName, t.recordId), index("audit_at_idx").on(t.at)],
);

/**
 * The administrative record behind a person: the tables the Profile tab is a checklist of.
 *
 * Each one is a list rather than a column on `people`, because every one of them is genuinely
 * plural — a person has two emergency contacts, loses a waiver and gains another, is served at
 * home on weekdays and in the community at weekends.
 */

/** Emergency contacts. Replaces the single contact that used to live on `people`. */
export const clientContacts = pgTable(
  "client_contacts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    relationship: text("relationship").notNull(),
    phone: text("phone"),
    email: text("email"),
    /** Ring this one first. */
    isPrimary: boolean("is_primary").notNull().default(false),
    /** True where the contact can make decisions, which changes who has to sign what. */
    isLegalRepresentative: boolean("is_legal_representative").notNull().default(false),
    /** Language this contact reads (Dec 16, 2026): a code from src/lib/languages.ts. */
    preferredLanguage: varchar("preferred_language", { length: 10 }).notNull().default("en"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("client_contacts_person_idx").on(t.personId)],
);

/** Who pays, and in what order. */
export const clientFundingSources = pgTable(
  "client_funding_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    payer: text("payer").notNull(),
    waiver: waiverProgram("waiver"),
    memberId: text("member_id"),
    /** The billing payer this coverage routes to (Oct 19, 2026). Null: waiver coverage defaults to the agency's Medicaid FFS payer. */
    payerId: uuid("payer_id"),
    /** X12 individual relationship code of the client to the subscriber; 18 = self. */
    relationshipToSubscriber: text("relationship_to_subscriber").notNull().default("18"),
    priority: fundingPriority("priority").notNull().default("primary"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("client_funding_person_idx").on(t.personId)],
);

/** Where this person is served, and the place-of-service code that goes on the claim. */
export const clientLocations = pgTable(
  "client_locations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    type: locationType("type").notNull().default("home"),
    label: text("label"),
    address1: text("address1"),
    address2: text("address2"),
    city: text("city"),
    state: text("state").notNull().default("MN"),
    zip: text("zip"),
    /** CMS place of service, e.g. 12 for the person's home. */
    posCode: text("pos_code").notNull().default("12"),
    isDefault: boolean("is_default").notNull().default(false),
    /** Geocoded point for the EVV geofence comparison. Null until someone sets it. */
    lat: doublePrecision("lat"),
    lng: doublePrecision("lng"),
    /** Safe at Home / protected address: EVV records the visit without comparing coordinates. */
    protectedAddress: boolean("protected_address").notNull().default(false),
    /** Registered telephone line for IVR clock-ins from this location. */
    ivrPhone: text("ivr_phone"),
    ...timestamps,
  },
  (t) => [index("client_locations_person_idx").on(t.personId)],
);

/**
 * When a person is available to be scheduled. One row per weekday window, so a day can hold more
 * than one. The date range and time zone describe the whole schedule and are written identically
 * on every row, because the editor always saves the set together.
 */
/**
 * When a caregiver can work. Same shape as client availability, kept as its own table because the
 * two are edited from different records and the schedule reads them for different rows.
 */
export const staffAvailability = pgTable(
  "staff_availability",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    staffId: uuid("staff_id").notNull().references(() => staff.id, { onDelete: "cascade" }),
    /** 0 = Sunday, matching Date.getDay() and the shift weekday picker. */
    weekday: integer("weekday").notNull(),
    /** 24h "HH:MM". */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    startDate: date("start_date"),
    endDate: date("end_date"),
    timeZone: text("time_zone").notNull().default("America/Chicago"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("staff_availability_staff_idx").on(t.staffId)],
);
export type StaffAvailability = typeof staffAvailability.$inferSelect;

export const clientAvailability = pgTable(
  "client_availability",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    /** 0 = Sunday, matching Date.getDay() and the shift weekday picker. */
    weekday: integer("weekday").notNull(),
    /** 24h "HH:MM". */
    startTime: text("start_time").notNull(),
    endTime: text("end_time").notNull(),
    /** The window these hours apply from and until. */
    startDate: date("start_date"),
    endDate: date("end_date"),
    /** IANA zone the times are written in. */
    timeZone: text("time_zone").notNull().default("America/Chicago"),
    notes: text("notes"),
    ...timestamps,
  },
  (t) => [index("client_availability_person_idx").on(t.personId)],
);

/** Diagnoses, with the ICD-10 code a payer will ask for. */
export const clientDiagnoses = pgTable(
  "client_diagnoses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    icdCode: text("icd_code").notNull(),
    description: text("description").notNull(),
    diagnosedOn: date("diagnosed_on"),
    /** The one that justifies the service, printed first wherever diagnoses are listed. */
    isPrimary: boolean("is_primary").notNull().default(false),
    /** Archived: resolved or no longer relevant. Leaves the list, stays on the record (Sept 29, 2026). */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archivedBy: uuid("archived_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("client_diagnoses_person_idx").on(t.personId)],
);

// ---------- claims (Oct 19, 2026) ----------

/**
 * Claims go out as 837P files through the clearinghouse (Waystar), which forwards them to MN-ITS.
 * A batch is one file; a claim is one client × service agreement inside it; a claim line is one
 * note. A note is billed once: it stays out of "Ready to send" while any claim line holding it
 * belongs to a claim that is not void, rejected or denied.
 */
export const claimBatchMethod = pgEnum("claim_batch_method", ["clearinghouse", "download"]);
export const claimStatus = pgEnum("claim_status", ["sent", "accepted", "rejected", "paid", "denied", "void"]);

export const claimBatches = pgTable("claim_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  method: claimBatchMethod("method").notNull(),
  /** mock or waystar; for a download, the clearinghouse the file was built for. */
  clearinghouse: text("clearinghouse").notNull(),
  /** ISA13 / GS06. Unique per organisation. */
  controlNumber: integer("control_number").notNull(),
  usage: text("usage").notNull(),
  /** The 837P exactly as sent or downloaded. PHI: served only by the batch file route. */
  fileText: text("file_text").notNull(),
  claimCount: integer("claim_count").notNull(),
  lineCount: integer("line_count").notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  externalId: text("external_id"),
  message: text("message"),
  /** AK9-01 of the 999 that answered this file: A, E, P or R. */
  ack999: text("ack_999"),
  ack999At: timestamp("ack_999_at", { withTimezone: true }),
  sentBy: uuid("sent_by").references(() => users.id),
  voidedAt: timestamp("voided_at", { withTimezone: true }),
  voidedBy: uuid("voided_by").references(() => users.id),
  ...timestamps,
}, (t) => [uniqueIndex("claim_batches_control_idx").on(t.organizationId, t.controlNumber)]);

export const claims = pgTable("claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  batchId: uuid("batch_id").notNull().references(() => claimBatches.id),
  personId: uuid("person_id").notNull().references(() => people.id),
  serviceAgreementId: uuid("service_agreement_id").notNull().references(() => serviceAgreements.id),
  /** CLM01: comes back on the 277CA and the 835, so status updates find the claim by it. */
  patientControlNumber: text("patient_control_number").notNull(),
  total: numeric("total", { precision: 12, scale: 2 }).notNull(),
  currentVersionId: uuid("current_version_id"),
  payerId: uuid("payer_id"),
  status: claimStatus("status").notNull().default("sent"),
  statusMessage: text("status_message"),
  statusAt: timestamp("status_at", { withTimezone: true }),
  payerClaimNumber: text("payer_claim_number"),
  paidAmount: numeric("paid_amount", { precision: 12, scale: 2 }),
  /**
   * Where the claim is in the clearinghouse's acknowledgments (Dec 10, 2026): null until the file's
   * 999 arrives, then "999_accepted" | "999_rejected", then "277_accepted" | "277_rejected".
   */
  ackStage: text("ack_stage"),
  ackAt: timestamp("ack_at", { withTimezone: true }),
  /** CLM05-3 of the version last sent: 1 original, 7 corrected, 8 void. */
  frequencyCode: text("frequency_code").notNull().default("1"),
  ...timestamps,
}, (t) => [uniqueIndex("claims_pcn_idx").on(t.patientControlNumber), index("claims_batch_idx").on(t.batchId), index("claims_person_idx").on(t.personId)]);

export const claimLines = pgTable("claim_lines", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  claimId: uuid("claim_id").notNull().references(() => claims.id, { onDelete: "cascade" }),
  claimVersionId: uuid("claim_version_id"),
  visitId: uuid("visit_id").notNull().references(() => visits.id),
  lineNumber: integer("line_number").notNull(),
  serviceCode: text("service_code").notNull(),
  modifiers: text("modifiers").array().notNull().default(sql`'{}'::text[]`),
  units: integer("units").notNull(),
  amount: numeric("amount", { precision: 12, scale: 2 }).notNull(),
  serviceDate: date("service_date").notNull(),
  ...timestamps,
}, (t) => [index("claim_lines_claim_idx").on(t.claimId), index("claim_lines_visit_idx").on(t.visitId)]);

// ---------- billing foundation (Oct 19, 2026, Phase 1) ----------

/**
 * A payer the agency bills. Routing and claim rules do not live here: `profileKey`/`profileVersion`
 * name a versioned payer profile in `src/billing/profiles`, reviewed in code. The clearinghouse's
 * payer ID stays null until Waystar supplies it; a null ID blocks submission, it is never guessed.
 */
export const payers = pgTable("payers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  key: text("key").notNull(),
  name: text("name").notNull(),
  /** medicaid_ffs | mco | other */
  kind: text("kind").notNull(),
  profileKey: text("profile_key").notNull(),
  profileVersion: text("profile_version").notNull(),
  clearinghousePayerId: text("clearinghouse_payer_id"),
  isDefault: boolean("is_default").notNull().default(false),
  active: boolean("active").notNull().default(true),
  ...timestamps,
}, (t) => [uniqueIndex("payers_org_key_idx").on(t.organizationId, t.key)]);

/** The agency as a billing provider. One row per organisation; seeded from `organizations`. */
export const billingProviders = pgTable("billing_providers", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
  legalName: text("legal_name").notNull(),
  taxId: text("tax_id").notNull(),
  npi: text("npi"),
  umpi: text("umpi"),
  taxonomy: text("taxonomy"),
  address1: text("address1"),
  address2: text("address2"),
  city: text("city"),
  state: text("state"),
  zip: text("zip"),
  phone: text("phone"),
  /** Pay-to address, when payments go somewhere other than the billing address. */
  payToAddress1: text("pay_to_address1"),
  payToCity: text("pay_to_city"),
  payToState: text("pay_to_state"),
  payToZip: text("pay_to_zip"),
  ...timestamps,
}, (t) => [uniqueIndex("billing_providers_org_idx").on(t.organizationId)]);

/** What a note said at the moment it was locked. Insert-only. */
export const noteVersions = pgTable("note_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  visitId: uuid("visit_id").notNull().references(() => visits.id),
  versionNo: integer("version_no").notNull(),
  reason: text("reason").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  /** sha256 of the canonical snapshot; claim versions cite it. */
  hash: text("hash").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("note_versions_visit_no_idx").on(t.visitId, t.versionNo)]);

/** A change to a locked note, recorded beside it rather than over it. Insert-only. */
export const noteAddenda = pgTable("note_addenda", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  visitId: uuid("visit_id").notNull().references(() => visits.id),
  body: text("body").notNull(),
  authorId: uuid("author_id").notNull().references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("note_addenda_visit_idx").on(t.visitId)]);

/**
 * Every version of a claim, frozen. `snapshot` holds every input the 837P was built from
 * (provider, payer, client, coverage, diagnoses, lines in cents, note version hashes), so a later
 * change to a rate, a name or a note never changes what was sent. Insert-only.
 */
export const claimVersions = pgTable("claim_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  claimId: uuid("claim_id").notNull().references(() => claims.id),
  versionNo: integer("version_no").notNull(),
  /** CLM05-3: 1 original, 7 replacement, 8 void. */
  frequencyCode: text("frequency_code").notNull().default("1"),
  replacesVersionId: uuid("replaces_version_id"),
  payerId: uuid("payer_id").references(() => payers.id),
  profileKey: text("profile_key").notNull(),
  profileVersion: text("profile_version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  snapshotHash: text("snapshot_hash").notNull(),
  totalCents: integer("total_cents").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("claim_versions_claim_no_idx").on(t.claimId, t.versionNo)]);

export const unitState = pgEnum("authorization_unit_state", ["reserved", "billed", "released"]);

/**
 * Units drawn against an authorization. Reserved at biller approval, billed once the claim is
 * delivered, released when it is taken back, voided or rejected. A visit can hold only one live
 * row (the partial unique index), which is what stops two approvals billing the same note.
 */
export const authorizationUnits = pgTable("authorization_units", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  serviceAgreementId: uuid("service_agreement_id").notNull().references(() => serviceAgreements.id),
  visitId: uuid("visit_id").notNull().references(() => visits.id),
  claimVersionId: uuid("claim_version_id").references(() => claimVersions.id),
  units: integer("units").notNull(),
  state: unitState("state").notNull().default("reserved"),
  ...timestamps,
}, (t) => [
  index("authorization_units_agreement_idx").on(t.serviceAgreementId),
  uniqueIndex("authorization_units_live_visit_idx").on(t.visitId).where(sql`${t.state} <> 'released'`),
]);

// ---------- inferred types ----------

export type Organization = typeof organizations.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type StaffPayRate = typeof staffPayRates.$inferSelect;
export type PaySchedule = typeof paySchedules.$inferSelect;
export type User = typeof users.$inferSelect;
export type Person = typeof people.$inferSelect;
export type Site = typeof sites.$inferSelect;
export type Program = typeof programs.$inferSelect;
export type ServiceAgreement = typeof serviceAgreements.$inferSelect;
export type Visit = typeof visits.$inferSelect;
export type VisitEdit = typeof visitEdits.$inferSelect;
export type AuditEntry = typeof auditLog.$inferSelect;
export type Assignment = typeof assignments.$inferSelect;
export type ClientDocument = typeof clientDocuments.$inferSelect;
export type DocumentType = typeof documentTypes.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type GoalQuestion = typeof goalQuestions.$inferSelect;
export type GoalResponse = typeof goalResponses.$inferSelect;
export type Shift = typeof shifts.$inferSelect;
export type Medication = typeof medications.$inferSelect;
export type MedicationAdministration = typeof medicationAdministrations.$inferSelect;
export type DocumentCategory = (typeof documentCategory.enumValues)[number];
export type StaffCredential = typeof staffCredentials.$inferSelect;
export type CredentialType = (typeof credentialType.enumValues)[number];
export type ClientContact = typeof clientContacts.$inferSelect;
export type ClientFundingSource = typeof clientFundingSources.$inferSelect;
export type ClientLocation = typeof clientLocations.$inferSelect;
export type ClientAvailability = typeof clientAvailability.$inferSelect;
export type ClientDiagnosis = typeof clientDiagnoses.$inferSelect;
export type LocationType = (typeof locationType.enumValues)[number];
export type FundingPriority = (typeof fundingPriority.enumValues)[number];

// =====================================================================================
// Electronic Visit Verification (EVV) — canonical domain, isolated from the aggregator.
//
// Every table here carries `organization_id`: the host app is one organisation per database
// today, but the EVV domain is tenant-scoped on its own so a shared database later needs no
// restructuring and every query can be proven isolated. Nothing here uses HHAeXchange field
// names; the Minnesota adapter translates. The `visits` table (the 245D note) stays the source
// of truth for documentation; an EVV visit links to it and never replaces it.
// =====================================================================================

export const evvVisitStatus = pgEnum("evv_visit_status", ["planned", "in_progress", "awaiting_clock_in", "completed", "voided"]);
export const evvComplianceStatus = pgEnum("evv_compliance_status", ["COMPLIANT", "NONCOMPLIANT", "INCOMPLETE", "EXEMPT_LIVE_IN", "PENDING_REVIEW"]);
export const evvBillingReadiness = pgEnum("evv_billing_readiness", ["not_ready", "ready", "ready_with_warnings", "hold"]);
export const evvVerificationMethod = pgEnum("evv_verification_method", ["mobile", "ivr", "fob", "live_in", "manual", "imported", "other"]);
export const evvLocationType = pgEnum("evv_location_type", ["home", "community", "alternate", "protected"]);
export const evvLocationState = pgEnum("evv_location_state", ["captured", "inside_geofence", "outside_geofence", "community", "unavailable", "permission_denied", "accuracy_insufficient", "protected_address", "registered_location", "not_applicable"]);
export const evvEventType = pgEnum("evv_event_type", ["clock_in", "clock_out", "correction", "submission", "acknowledgment", "void", "review"]);
export const evvExceptionStatus = pgEnum("evv_exception_status", ["open", "acknowledged", "resolved", "waived"]);
export const evvSubmissionStatus = pgEnum("evv_submission_status", ["queued", "transmitting", "submitted", "accepted", "accepted_with_warning", "rejected", "retry_scheduled", "correction_required", "resubmitted", "permanently_failed", "blocked"]);
export const evvRejectionCategory = pgEnum("evv_rejection_category", ["transient", "authentication", "validation", "duplicate", "not_found", "configuration", "unknown"]);
export const evvUnitType = pgEnum("evv_unit_type", ["fifteen_minute", "hourly", "daily", "per_visit"]);

/** Per-tenant provider enrollment data the aggregator and DHS evaluate compliance against. */
export const evvProviderProfiles = pgTable(
  "evv_provider_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    legalName: text("legal_name").notNull(),
    federalTaxId: text("federal_tax_id").notNull(),
    /** Minnesota Medicaid (MHCP) provider ID. */
    medicaidProviderId: text("medicaid_provider_id"),
    /** Identifier HHAeXchange assigns the provider once enrolled. Null until onboarding completes. */
    hhaxProviderId: text("hhax_provider_id"),
    /** "third_party" (EVVora submits to the aggregator) or "hhax_direct" (provider uses HHAX's own tools). */
    evvSystem: text("evv_system").notNull().default("third_party"),
    /** Production submission is enabled only when this is true AND the environment is configured. */
    productionEnabled: boolean("production_enabled").notNull().default(false),
    /**
     * HHAX `office.qualifier`: "FederalTaxID" for a single-office agency (the tax ID again), or the
     * office-level "NPI" / "UMPI" when the agency has several locations or auto-placement.
     */
    officeQualifier: text("office_qualifier").notNull().default("FederalTaxID"),
    /** HHAX `office.identifier` when the qualifier is NPI or UMPI. Ignored for FederalTaxID. */
    officeIdentifier: text("office_identifier"),
    timeZone: text("time_zone").notNull().default("America/Chicago"),
    state: text("state").notNull().default("MN"),
    ...timestamps,
  },
  (t) => [uniqueIndex("evv_provider_profiles_org_idx").on(t.organizationId)],
);
export type EvvProviderProfile = typeof evvProviderProfiles.$inferSelect;

/** Every NPI / UMPI the tax ID is associated with. DHS evaluates compliance across all of them. */
export const evvProviderIdentifiers = pgTable(
  "evv_provider_identifiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    type: staffIdType("type").notNull(),
    value: text("value").notNull(),
    label: text("label"),
    effectiveFrom: date("effective_from"),
    effectiveTo: date("effective_to"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [uniqueIndex("evv_provider_identifiers_unique").on(t.organizationId, t.type, t.value), index("evv_provider_identifiers_org_idx").on(t.organizationId)],
);
export type EvvProviderIdentifier = typeof evvProviderIdentifiers.$inferSelect;

/** Payers and MCOs the provider bills; the aggregator wants the payer on every visit. */
export const evvPayers = pgTable(
  "evv_payers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    /** "medicaid_ffs" | "mco" | "other" */
    kind: text("kind").notNull().default("medicaid_ffs"),
    /** The payer's identifier at the aggregator, once known. */
    externalPayerId: text("external_payer_id"),
    isDefault: boolean("is_default").notNull().default(false),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("evv_payers_org_idx").on(t.organizationId)],
);
export type EvvPayer = typeof evvPayers.$inferSelect;

/**
 * State policy knobs. One row per (organisation, state). Nothing about compliance tolerance is
 * hardcoded: geofence distance, what "real time" means, the monthly deadline, and plausibility
 * bounds are all here so a DHS bulletin changes a row, not a release.
 */
export const evvPolicies = pgTable(
  "evv_policies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    state: text("state").notNull().default("MN"),
    geofenceMeters: integer("geofence_meters").notNull().default(500),
    /** GPS accuracy above this (metres) is treated as insufficient to place the caregiver. */
    maxAccuracyMeters: integer("max_accuracy_meters").notNull().default(200),
    /** Device time vs. server receipt beyond this many minutes is "not verified in real time". */
    realTimeToleranceMinutes: integer("real_time_tolerance_minutes").notNull().default(60),
    /** Device timestamps this far in the future relative to the server are implausible. */
    maxFutureSkewMinutes: integer("max_future_skew_minutes").notNull().default(10),
    /** Visits longer than this are implausible and go to review. */
    maxVisitMinutes: integer("max_visit_minutes").notNull().default(24 * 60),
    minVisitMinutes: integer("min_visit_minutes").notNull().default(1),
    /** Day of the month by which the previous month's visits and corrections must be submitted. */
    submissionDeadlineDay: integer("submission_deadline_day").notNull().default(14),
    /** How many days before the deadline the queue starts flagging visits. */
    deadlineWarningDays: integer("deadline_warning_days").notNull().default(5),
    /** Allow a live-in caregiver's daily entry to be captured outside real time. */
    liveInNonRealTimeAllowed: boolean("live_in_non_real_time_allowed").notNull().default(true),
    /** Hold billing (rather than warn) on noncompliant visits. */
    billingHoldOnNoncompliant: boolean("billing_hold_on_noncompliant").notNull().default(false),
    /** DHS minimum share of EVV visits captured electronically in real time (percent). 80 since July 1, 2026. */
    complianceThresholdPercent: integer("compliance_threshold_percent").notNull().default(80),
    /** Retry schedule for aggregator submissions. */
    maxSubmissionAttempts: integer("max_submission_attempts").notNull().default(8),
    retryBaseSeconds: integer("retry_base_seconds").notNull().default(60),
    retryMaxSeconds: integer("retry_max_seconds").notNull().default(6 * 3600),
    /** Acknowledgments older than this without a result are "stuck". */
    ackTimeoutHours: integer("ack_timeout_hours").notNull().default(48),
    /** Missed-punch rescue pings (Dec 14, 2026): nudge a caregiver to punch live before the visit becomes a manual edit. */
    rescuePingsEnabled: boolean("rescue_pings_enabled").notNull().default(true),
    /** Minutes after a shift's start with no clock-in before the rescue push goes out. */
    lateClockInMinutes: integer("late_clock_in_minutes").notNull().default(10),
    /** Minutes after a shift's end with the visit still open before the rescue push goes out. */
    lateClockOutMinutes: integer("late_clock_out_minutes").notNull().default(10),
    /** Also text the caregiver (zero-PHI) when Twilio is configured under a BAA and they consented. */
    rescueSmsFallback: boolean("rescue_sms_fallback").notNull().default(false),
    sourceUrl: text("source_url"),
    sourceNote: text("source_note"),
    ...timestamps,
  },
  (t) => [uniqueIndex("evv_policies_org_state_idx").on(t.organizationId, t.state)],
);
export type EvvPolicy = typeof evvPolicies.$inferSelect;

/**
 * Which service code + modifier combinations require EVV. Versioned: a change inserts a new row
 * with `supersedes_id` pointing at the old one rather than editing history.
 */
export const evvServiceRules = pgTable(
  "evv_service_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    state: text("state").notNull().default("MN"),
    /** Null = applies to every payer in the state. */
    payerId: uuid("payer_id").references(() => evvPayers.id, { onDelete: "set null" }),
    serviceCode: text("service_code").notNull(),
    /** Every modifier here must be present on the visit for the rule to match. */
    requiredModifiers: text("required_modifiers").array().notNull().default(sql`'{}'::text[]`),
    /** Any modifier here present on the visit means the rule does not match. */
    excludedModifiers: text("excluded_modifiers").array().notNull().default(sql`'{}'::text[]`),
    /** Whether "any modifiers" match (true) or the visit must carry exactly the required set (false). */
    allowAdditionalModifiers: boolean("allow_additional_modifiers").notNull().default(true),
    label: text("label").notNull(),
    requiresEvv: boolean("requires_evv").notNull().default(true),
    unitType: evvUnitType("unit_type").notNull().default("fifteen_minute"),
    sharedCare: boolean("shared_care").notNull().default(false),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    active: boolean("active").notNull().default(true),
    version: integer("version").notNull().default(1),
    supersedesId: uuid("supersedes_id").references((): AnyPgColumn => evvServiceRules.id),
    sourceUrl: text("source_url"),
    sourceLabel: text("source_label"),
    sourceEffectiveDate: date("source_effective_date"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("evv_service_rules_org_code_idx").on(t.organizationId, t.serviceCode), index("evv_service_rules_active_idx").on(t.organizationId, t.active)],
);
export type EvvServiceRule = typeof evvServiceRules.$inferSelect;

/** A properly documented live-in caregiver relationship. Effective-dated; only this makes a visit EXEMPT_LIVE_IN. */
export const evvLiveInRelationships = pgTable(
  "evv_live_in_relationships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    personId: uuid("person_id").notNull().references(() => people.id),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    effectiveFrom: date("effective_from").notNull(),
    effectiveTo: date("effective_to"),
    /** Where the documentation lives (a staff document id, or a description). Required. */
    documentationRef: text("documentation_ref").notNull(),
    approvedBy: uuid("approved_by").references(() => users.id),
    note: text("note"),
    active: boolean("active").notNull().default(true),
    ...timestamps,
  },
  (t) => [index("evv_live_in_org_person_staff_idx").on(t.organizationId, t.personId, t.staffId), check("evv_live_in_date_order", sql`${t.effectiveTo} is null or ${t.effectiveTo} >= ${t.effectiveFrom}`)],
);
export type EvvLiveInRelationship = typeof evvLiveInRelationships.$inferSelect;

/** One shared-care service occurrence: one caregiver, several clients, explicit unit allocation. */
export const evvSharedCareGroups = pgTable(
  "evv_shared_care_groups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    /** "equal" | "manual" — how units were split across the clients. */
    allocationMethod: text("allocation_method").notNull().default("equal"),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [index("evv_shared_care_org_idx").on(t.organizationId)],
);

/**
 * The canonical EVV visit: the current projection of a visit's state. Every change to it is
 * also written as a row in evv_visit_versions, and the events that caused it live in
 * evv_events — this row is never the only record of what happened.
 */
export const evvVisits = pgTable(
  "evv_visits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),

    // Provider identifiers, snapshotted so a later profile edit does not rewrite history.
    providerMedicaidId: text("provider_medicaid_id"),
    providerTaxId: text("provider_tax_id").notNull(),
    billingIdType: staffIdType("billing_id_type"),
    billingId: text("billing_id"),

    personId: uuid("person_id").notNull().references(() => people.id),
    memberId: text("member_id").notNull(),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    serviceAgreementId: uuid("service_agreement_id").references(() => serviceAgreements.id),
    shiftId: uuid("shift_id").references(() => shifts.id),
    /** The 245D note this visit documents, when one exists. Its signature state is not EVV state. */
    visitId: uuid("visit_id").references(() => visits.id),
    sharedCareGroupId: uuid("shared_care_group_id").references(() => evvSharedCareGroups.id),
    /** Units allotted to this client when part of a shared-care group. Null = not shared. */
    sharedCareUnitsAllocated: integer("shared_care_units_allocated"),

    serviceCode: text("service_code").notNull(),
    modifiers: text("modifiers").array().notNull().default(sql`'{}'::text[]`),
    payerId: uuid("payer_id").references(() => evvPayers.id),
    /** Which rule decided EVV is required (null when no rule matched → not required). */
    serviceRuleId: uuid("service_rule_id").references(() => evvServiceRules.id),
    evvRequired: boolean("evv_required").notNull().default(true),

    scheduledStartAt: timestamp("scheduled_start_at", { withTimezone: true }),
    scheduledEndAt: timestamp("scheduled_end_at", { withTimezone: true }),
    clockInAt: timestamp("clock_in_at", { withTimezone: true }),
    clockOutAt: timestamp("clock_out_at", { withTimezone: true }),
    clockInEventId: uuid("clock_in_event_id"),
    clockOutEventId: uuid("clock_out_event_id"),
    /** Minnesota date of service (the clock-in's local date), YYYY-MM-DD. */
    serviceDate: date("service_date"),
    timeZone: text("time_zone").notNull().default("America/Chicago"),
    durationMinutes: integer("duration_minutes"),
    units: integer("units"),
    unitType: evvUnitType("unit_type"),

    locationType: evvLocationType("location_type"),
    verificationMethod: evvVerificationMethod("verification_method"),
    liveIn: boolean("live_in").notNull().default(false),
    liveInRelationshipId: uuid("live_in_relationship_id").references(() => evvLiveInRelationships.id),
    sharedCare: boolean("shared_care").notNull().default(false),
    manualEntry: boolean("manual_entry").notNull().default(false),
    corrected: boolean("corrected").notNull().default(false),
    /** Set when the row was created by the backfill from historical `visits`; never treated as verified. */
    imported: boolean("imported").notNull().default(false),

    status: evvVisitStatus("status").notNull().default("planned"),
    complianceStatus: evvComplianceStatus("compliance_status").notNull().default("INCOMPLETE"),
    complianceReasons: text("compliance_reasons").array().notNull().default(sql`'{}'::text[]`),
    complianceEvaluatedAt: timestamp("compliance_evaluated_at", { withTimezone: true }),
    billingReadiness: evvBillingReadiness("billing_readiness").notNull().default("not_ready"),
    billingReasons: text("billing_reasons").array().notNull().default(sql`'{}'::text[]`),
    /** Rolled up from the latest submission so the queue can filter without a join. */
    submissionStatus: evvSubmissionStatus("submission_status"),
    externalReferenceId: text("external_reference_id"),
    /** Whether the aggregator still needs to hear about the latest version. */
    resubmissionRequired: boolean("resubmission_required").notNull().default(false),
    /** The EVVMSID HHAX assigned (returned on the transaction status). We send our own "~"-prefixed one too. */
    aggregatorVisitId: text("aggregator_visit_id"),
    /**
     * The DHS reason and action for the latest manual entry or edit (Appendix B, 200–222 / 101–126).
     * Sent as `editVisit` on every submission of a manual or corrected visit; null on a clean visit.
     */
    editReasonCode: text("edit_reason_code"),
    editActionCode: text("edit_action_code"),
    editNote: text("edit_note"),

    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedBy: uuid("voided_by").references(() => users.id),
    voidReason: text("void_reason"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewedBy: uuid("reviewed_by").references(() => users.id),

    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("evv_visits_org_idx").on(t.organizationId),
    index("evv_visits_org_service_date_idx").on(t.organizationId, t.serviceDate),
    index("evv_visits_org_staff_idx").on(t.organizationId, t.staffId),
    index("evv_visits_org_person_idx").on(t.organizationId, t.personId),
    index("evv_visits_org_compliance_idx").on(t.organizationId, t.complianceStatus),
    index("evv_visits_org_submission_idx").on(t.organizationId, t.submissionStatus),
    index("evv_visits_external_ref_idx").on(t.organizationId, t.externalReferenceId),
    index("evv_visits_visit_idx").on(t.visitId),
    index("evv_visits_status_idx").on(t.organizationId, t.status),
    check("evv_visits_clock_order", sql`${t.clockOutAt} is null or ${t.clockInAt} is null or ${t.clockOutAt} >= ${t.clockInAt}`),
    check("evv_visits_void_reason", sql`${t.status} <> 'voided' or ${t.voidReason} is not null`),
  ],
);
export type EvvVisit = typeof evvVisits.$inferSelect;

/** Immutable snapshot of an EVV visit at each version. Insert-only. */
export const evvVisitVersions = pgTable(
  "evv_visit_versions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    version: integer("version").notNull(),
    /** The full visit row at this version, minus nothing: it is the record. */
    snapshot: jsonb("snapshot").notNull(),
    /** What produced this version: "clock_in" | "clock_out" | "correction" | "void" | "reconcile" | "import" | "evaluate". */
    cause: text("cause").notNull(),
    causedByEventId: uuid("caused_by_event_id"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("evv_visit_versions_unique").on(t.evvVisitId, t.version), index("evv_visit_versions_org_idx").on(t.organizationId)],
);

/**
 * Immutable EVV events: what a device or a person asserted, when. Insert-only; never updated,
 * never deleted. Coordinates are encrypted at rest (`location_encrypted`); the derived
 * classification next to them is what the compliance engine reads.
 */
export const evvEvents = pgTable(
  "evv_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    /** Client-generated UUID for the event; the unit of idempotency across offline syncs. */
    eventId: uuid("event_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    type: evvEventType("type").notNull(),
    /** What the device's clock said when the caregiver pressed the button. Never overwritten. */
    deviceCapturedAt: timestamp("device_captured_at", { withTimezone: true }),
    /** The device's UTC offset at capture, in minutes (Central Daylight = -300). */
    deviceUtcOffsetMinutes: integer("device_utc_offset_minutes"),
    /** When the server received it. Differs from device time whenever the event was offline. */
    serverReceivedAt: timestamp("server_received_at", { withTimezone: true }).notNull().defaultNow(),
    /** The moment the event is taken to have happened, in UTC (device time unless implausible). */
    effectiveAt: timestamp("effective_at", { withTimezone: true }),
    /** AES-256-GCM of {lat,lng,accuracy}. Null when no fix was captured. */
    locationEncrypted: text("location_encrypted"),
    accuracyMeters: doublePrecision("accuracy_meters"),
    /** "gps" | "network" | "ivr" | "fob" | "manual" | "none" */
    locationSource: text("location_source"),
    locationType: evvLocationType("location_type"),
    locationState: evvLocationState("location_state").notNull().default("not_applicable"),
    distanceFromHomeMeters: doublePrecision("distance_from_home_meters"),
    /** Registered IVR line or FOB identifier, when those methods are used. */
    registeredLocationRef: text("registered_location_ref"),
    verificationMethod: evvVerificationMethod("verification_method").notNull(),
    deviceId: text("device_id"),
    offline: boolean("offline").notNull().default(false),
    /** True when the event reached the server later than the policy's real-time tolerance. */
    delayed: boolean("delayed").notNull().default(false),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    actorStaffId: uuid("actor_staff_id").references(() => staff.id),
    /** Non-PHI metadata the client sent (app version, OS, connectivity). Never coordinates. */
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    /** SHA-256 over the immutable fields, so tampering with a stored row is detectable. */
    integrityHash: text("integrity_hash").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("evv_events_org_event_idx").on(t.organizationId, t.eventId),
    uniqueIndex("evv_events_org_idem_idx").on(t.organizationId, t.idempotencyKey),
    index("evv_events_visit_idx").on(t.evvVisitId),
    index("evv_events_org_staff_idx").on(t.organizationId, t.actorStaffId),
  ],
);
export type EvvEvent = typeof evvEvents.$inferSelect;

/** A correction to an EVV visit: original and corrected values kept side by side, forever. */
export const evvCorrections = pgTable(
  "evv_corrections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    priorVersion: integer("prior_version").notNull(),
    resultingVersion: integer("resulting_version").notNull(),
    /** { field: { from, to } } for every changed field. */
    changes: jsonb("changes").$type<Record<string, { from: unknown; to: unknown }>>().notNull(),
    reasonCode: text("reason_code").notNull(),
    explanation: text("explanation").notNull(),
    correctedBy: uuid("corrected_by").notNull().references(() => users.id),
    correctedAt: timestamp("corrected_at", { withTimezone: true }).notNull().defaultNow(),
    makesNoncompliant: boolean("makes_noncompliant").notNull().default(true),
    resubmissionRequired: boolean("resubmission_required").notNull().default(true),
    eventId: uuid("event_id"),
    /** The DHS edit reason and action recorded with this correction (Appendix B). */
    dhsReasonCode: text("dhs_reason_code"),
    dhsActionCode: text("dhs_action_code"),
  },
  (t) => [index("evv_corrections_visit_idx").on(t.evvVisitId), index("evv_corrections_org_idx").on(t.organizationId)],
);
export type EvvCorrection = typeof evvCorrections.$inferSelect;

/** Something a person needs to look at. Opened by the engine, closed by a reviewer, never deleted. */
export const evvExceptions = pgTable(
  "evv_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    /** A reason code from the compliance engine or the ingestion service. */
    type: text("type").notNull(),
    /** "info" | "warning" | "error" */
    severity: text("severity").notNull().default("warning"),
    detail: text("detail"),
    status: evvExceptionStatus("status").notNull().default("open"),
    assignedTo: uuid("assigned_to").references(() => users.id),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolutionNote: text("resolution_note"),
    ...timestamps,
  },
  (t) => [index("evv_exceptions_org_status_idx").on(t.organizationId, t.status), index("evv_exceptions_visit_idx").on(t.evvVisitId), index("evv_exceptions_assigned_idx").on(t.assignedTo)],
);
export type EvvException = typeof evvExceptions.$inferSelect;

/** Internal reviewer comments on a visit. */
export const evvVisitComments = pgTable(
  "evv_visit_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    authorUserId: uuid("author_user_id").notNull().references(() => users.id),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("evv_visit_comments_visit_idx").on(t.evvVisitId)],
);

/** One submission of one visit version to one aggregator. Resubmissions chain through `resubmission_of`. */
export const evvSubmissions = pgTable(
  "evv_submissions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").notNull().references(() => evvVisits.id),
    /** "hhax_mn" today; the adapter key. */
    aggregator: text("aggregator").notNull(),
    /** "mock" | "sandbox" | "production" */
    environment: text("environment").notNull(),
    visitVersion: integer("visit_version").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    status: evvSubmissionStatus("status").notNull().default("queued"),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
    acknowledgedAt: timestamp("acknowledged_at", { withTimezone: true }),
    lastSuccessAt: timestamp("last_success_at", { withTimezone: true }),
    externalReferenceId: text("external_reference_id"),
    transportResult: text("transport_result"),
    rejectionCategory: evvRejectionCategory("rejection_category"),
    vendorRejectionCode: text("vendor_rejection_code"),
    rejectionMessage: text("rejection_message"),
    /** Warnings the aggregator returned with an acceptance. */
    warnings: jsonb("warnings").$type<string[]>(),
    resubmissionOf: uuid("resubmission_of").references((): AnyPgColumn => evvSubmissions.id),
    /** "create" | "update" | "void" */
    operation: text("operation").notNull().default("create"),
    /** HHAX transaction id from the POST/PUT/DELETE; the status is read from it later. */
    transactionId: text("transaction_id"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("evv_submissions_idem_idx").on(t.organizationId, t.idempotencyKey),
    index("evv_submissions_visit_idx").on(t.evvVisitId),
    index("evv_submissions_org_status_idx").on(t.organizationId, t.status),
    index("evv_submissions_due_idx").on(t.status, t.nextAttemptAt),
    index("evv_submissions_external_idx").on(t.organizationId, t.externalReferenceId),
  ],
);
export type EvvSubmission = typeof evvSubmissions.$inferSelect;

/** Every attempt at delivery, whether or not it got through. Insert-only, no PHI. */
export const evvSubmissionAttempts = pgTable(
  "evv_submission_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    submissionId: uuid("submission_id").notNull().references(() => evvSubmissions.id),
    attempt: integer("attempt").notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    outcome: text("outcome").notNull(),
    transportResult: text("transport_result"),
    rejectionCategory: evvRejectionCategory("rejection_category"),
    vendorCode: text("vendor_code"),
    message: text("message"),
    /** SHA-256 of the outbound payload, so an attempt can be tied to bytes without storing PHI. */
    payloadHash: text("payload_hash"),
  },
  (t) => [index("evv_submission_attempts_submission_idx").on(t.submissionId)],
);

/**
 * The caregiver record at the aggregator. HHAX rejects a visit whose caregiver it has never been sent
 * (101017), so a caregiver is posted before their first visit and again whenever the fields HHAX
 * holds change — never when they have not ("data that is unchanged should not be resent").
 */
export const evvCaregiverSyncs = pgTable(
  "evv_caregiver_syncs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").notNull().references(() => staff.id),
    aggregator: text("aggregator").notNull(),
    environment: text("environment").notNull(),
    /** The external id we sent (≤ 20 characters). */
    externalId: text("external_id").notNull(),
    /** SHA-256 of the last payload HHAX accepted; a different hash means it must be sent again. */
    payloadHash: text("payload_hash"),
    /** "synced" | "rejected" | "blocked" */
    status: text("status").notNull(),
    transactionId: text("transaction_id"),
    vendorCode: text("vendor_code"),
    message: text("message"),
    attemptCount: integer("attempt_count").notNull().default(0),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("evv_caregiver_syncs_unique").on(t.organizationId, t.staffId, t.aggregator, t.environment)],
);
export type EvvCaregiverSync = typeof evvCaregiverSyncs.$inferSelect;

/**
 * Append-only EVV audit trail, hash-chained per visit: each row's hash covers the previous row's
 * hash, so a deleted or edited row breaks the chain. Details never carry coordinates or names.
 */
export const evvAuditEvents = pgTable(
  "evv_audit_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: uuid("organization_id").notNull().references(() => organizations.id, { onDelete: "cascade" }),
    evvVisitId: uuid("evv_visit_id").references(() => evvVisits.id),
    action: text("action").notNull(),
    actorUserId: uuid("actor_user_id").references(() => users.id),
    details: jsonb("details").$type<Record<string, unknown>>(),
    previousHash: text("previous_hash"),
    hash: text("hash").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    /** Insertion order, so the chain is unambiguous even when two rows share a timestamp. */
    seq: bigserial("seq", { mode: "number" }).notNull(),
  },
  (t) => [index("evv_audit_events_visit_idx").on(t.evvVisitId, t.seq), index("evv_audit_events_org_idx").on(t.organizationId, t.at)],
);
export type EvvAuditEvent = typeof evvAuditEvents.$inferSelect;

/**
 * Direct messages between signed-in users (Oct 2026): the in-app Slack-shaped inbox so staff can
 * reach management without texting PHI around. A message body may name a client, so every write
 * goes through `audited` like any other PHI table. Threads are derived from the sender/recipient
 * pair; `readAt` is set when the recipient opens the thread.
 */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    senderId: uuid("sender_id").notNull().references(() => users.id),
    /** Set for a direct message; null when the message belongs to a channel thread. */
    recipientId: uuid("recipient_id").references(() => users.id),
    /** Set when the message is posted in a channel thread (Oct 16, 2026); null for a direct message. */
    threadId: uuid("thread_id").references((): AnyPgColumn => chatThreads.id),
    body: text("body").notNull(),
    /**
     * What the message is (Oct 18, 2026): "text"; "voice", a recorded note whose body is the written
     * transcript and whose audio is its attachment; or "swap", a shift swap request (`shift_swaps`).
     */
    kind: text("kind").notNull().default("text"),
    readAt: timestamp("read_at", { withTimezone: true }),
    /**
     * A bilingual message (Dec 14, 2026): `body` is the English the sender wrote, `translatedBody` the
     * verified translation sent beside it, in `translationLang` (a code from src/lib/languages.ts).
     * `lockedTerms` are the care terms (names, times, codes, EVV) carried through verbatim.
     */
    translatedBody: text("translated_body"),
    translationLang: varchar("translation_lang", { length: 10 }),
    lockedTerms: text("locked_terms").array(),
    ...timestamps,
  },
  (t) => [
    index("messages_sender_idx").on(t.senderId, t.createdAt),
    index("messages_recipient_idx").on(t.recipientId, t.readAt, t.createdAt),
    index("messages_thread_idx").on(t.threadId, t.createdAt),
  ],
);
export type Message = typeof messages.$inferSelect;

/**
 * On-demand translations of a message into English (Dec 14, 2026): "Translate to English" on a bubble,
 * "Translate transcript" on a voice note. Kept so the second person to ask does not translate again.
 */
export const messageTranslations = pgTable(
  "message_translations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
    targetLang: varchar("target_lang", { length: 10 }).notNull().default("en"),
    text: text("text").notNull(),
    lockedTerms: text("locked_terms").array().notNull().default(sql`'{}'::text[]`),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("message_translations_msg_lang_idx").on(t.messageId, t.targetLang)],
);

/**
 * Caregiver self-onboarding (Dec 14, 2026). A link is either "personal" (one invite, one packet) or
 * "kiosk" (the walk-in office QR: every scan starts its own packet). Only the token's SHA-256 is
 * stored; the link itself is shown once.
 */
export const staffOnboardingLinks = pgTable(
  "staff_onboarding_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    kind: text("kind").notNull().default("personal"),
    tokenHash: text("token_hash").notNull(),
    /** Language the link opens in; null lets the caregiver choose on tap 1. */
    language: varchar("language", { length: 10 }),
    /** Who the office meant it for, as typed ("Fadumo Hassan"). Never shown on the public page. */
    inviteeName: text("invitee_name"),
    inviteePhone: text("invitee_phone"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_onboarding_links_token_idx").on(t.tokenHash), index("staff_onboarding_links_org_idx").on(t.organizationId)],
);

/**
 * One caregiver's onboarding packet: four steps (ID, credentials, the fraud acknowledgment, W-4 and
 * direct deposit), then the office approves it, which creates the staff record. The packet keeps
 * what the staff table has no column for (W-4 answers, bank account) encrypted at rest.
 */
export const staffOnboardingPackets = pgTable(
  "staff_onboarding_packets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    linkId: uuid("link_id").notNull().references(() => staffOnboardingLinks.id, { onDelete: "cascade" }),
    /** SHA-256 of the packet's own resume token (a kiosk scan mints one, so a second scan never shares a packet). */
    tokenHash: text("token_hash").notNull(),
    /** started | submitted | approved | declined */
    status: text("status").notNull().default("started"),
    language: varchar("language", { length: 10 }),
    openedAt: timestamp("opened_at", { withTimezone: true }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    dob: date("dob"),
    gender: gender("gender"),
    address1: text("address1"),
    city: text("city"),
    state: text("state"),
    zip: text("zip"),
    phone: text("phone"),
    email: text("email"),
    licenseLast4: text("license_last4"),
    idFilePath: text("id_file_path"),
    idDoneAt: timestamp("id_done_at", { withTimezone: true }),
    /** [{ path, fileName, contentType, kind: "netstudy" | "credential", label }] */
    files: jsonb("files").$type<OnboardingFile[]>().notNull().default([]),
    netstudySubmittedOn: date("netstudy_submitted_on"),
    credentialsDoneAt: timestamp("credentials_done_at", { withTimezone: true }),
    ackVersion: text("ack_version"),
    ackLanguage: varchar("ack_language", { length: 10 }),
    ackTranslation: text("ack_translation"),
    ackSignedName: text("ack_signed_name"),
    ackSignedAt: timestamp("ack_signed_at", { withTimezone: true }),
    ssnEncrypted: text("ssn_encrypted"),
    ssnLast4: text("ssn_last4"),
    /** { filingStatus, multipleJobs, dependentsAmount, otherIncome, deductions, extraWithholding } */
    w4: jsonb("w4").$type<OnboardingW4 | null>(),
    bankRouting: text("bank_routing"),
    bankAccountEncrypted: text("bank_account_encrypted"),
    bankAccountLast4: text("bank_account_last4"),
    bankAccountType: text("bank_account_type"),
    payDoneAt: timestamp("pay_done_at", { withTimezone: true }),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: uuid("approved_by").references(() => users.id),
    staffId: uuid("staff_id").references(() => staff.id),
    /**
     * The English application (Dec 17, 2026): About you, availability, two IDs and the background
     * study disclosures, then a signature. `formVersion` 2 marks a packet made by this flow; the
     * columns above it from the first flow stay for packets already sent.
     */
    formVersion: integer("form_version").notNull().default(1),
    aboutDoneAt: timestamp("about_done_at", { withTimezone: true }),
    availabilityDoneAt: timestamp("availability_done_at", { withTimezone: true }),
    documentsDoneAt: timestamp("documents_done_at", { withTimezone: true }),
    earliestStartDate: date("earliest_start_date"),
    targetHours: text("target_hours"),
    /** [{ day, enabled, startHour, endHour }], Mon first; an end at or before the start runs overnight. */
    weeklyAvailability: jsonb("weekly_availability").$type<DayAvailability[] | null>(),
    hasValidLicenseAndVehicle: boolean("has_valid_license_and_vehicle"),
    /** The one optional answer. */
    umpiOrNpi: text("umpi_or_npi"),
    /** { driverLicense?, passport?, ssn? }: metadata only, the bytes are encrypted in stored_files. */
    idDocuments: jsonb("id_documents").$type<IdDocuments>().notNull().default({}),
    knownByOtherName: boolean("known_by_other_name"),
    otherNames: jsonb("other_names").$type<string[]>().notNull().default([]),
    livedOutOfState5Yrs: boolean("lived_out_of_state_5yrs"),
    priorStateResidences: jsonb("prior_state_residences").$type<PriorResidence[]>().notNull().default([]),
    bgStudyConsent: boolean("bg_study_consent").notNull().default(false),
    bgStudyConsentAt: timestamp("bg_study_consent_at", { withTimezone: true }),
    /** draw | type */
    signatureType: text("signature_type"),
    /** A drawn signature's PNG data URL, or the typed name; encrypted at rest. */
    signatureData: text("signature_data"),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("staff_onboarding_packets_token_idx").on(t.tokenHash), index("staff_onboarding_packets_link_idx").on(t.linkId), index("staff_onboarding_packets_status_idx").on(t.organizationId, t.status)],
);
export interface OnboardingFile { path: string; fileName: string; contentType: string; kind: "netstudy" | "credential"; label: string }
export interface OnboardingW4 { filingStatus: "single" | "married_joint" | "head"; multipleJobs: boolean; dependentsAmount: number; otherIncome: number; deductions: number; extraWithholding: number }

/**
 * Channels and threads (Oct 16, 2026, the user's Slack-style reference). A channel is a standing
 * room ("scheduling", "on-call"); conversations inside it are named threads, and every message in a
 * thread is a row in `messages` with `threadId` set. Every channel has a member list. An open channel
 * is also visible to office staff (`all_clients`), who may read and post in it; a private (locked)
 * channel is members only. Caregivers only ever see channels they were added to.
 */
export const chatChannels = pgTable("chat_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
  /**
   * Set on a client's own channel (Oct 16, 2026): one per person, created with the client. Its
   * members are never stored — they are whoever has an active assignment to this person, read live
   * from `assignments`, so assigning or unassigning a caregiver adds or removes them at once.
   */
  personId: uuid("person_id").references(() => people.id),
  name: text("name").notNull(),
  /** Icon key from the small set the channel form offers. */
  icon: text("icon").notNull().default("chat"),
  /** Tile tint: one of the app's soft status tints. */
  tint: text("tint").notNull().default("primary"),
  isPrivate: boolean("is_private").notNull().default(false),
  createdBy: uuid("created_by").references(() => users.id),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  ...timestamps,
}, (t) => [uniqueIndex("chat_channels_person_idx").on(t.personId)]);
export type ChatChannel = typeof chatChannels.$inferSelect;

export const chatChannelMembers = pgTable(
  "chat_channel_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    channelId: uuid("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    addedBy: uuid("added_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [uniqueIndex("chat_channel_members_idx").on(t.channelId, t.userId), index("chat_channel_members_user_idx").on(t.userId)],
);

export const chatThreads = pgTable(
  "chat_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    channelId: uuid("channel_id").notNull().references(() => chatChannels.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    startedBy: uuid("started_by").references(() => users.id),
    /** Set when the thread is a reply to one message ("Reply in thread", Oct 18, 2026): one thread per message. */
    parentMessageId: uuid("parent_message_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps,
  },
  (t) => [index("chat_threads_channel_idx").on(t.channelId, t.lastMessageAt), uniqueIndex("chat_threads_parent_idx").on(t.parentMessageId)],
);
export type ChatThread = typeof chatThreads.$inferSelect;

/** How far each person has read each thread. Bookkeeping, not PHI: upserted directly, not audited. */
export const chatReads = pgTable(
  "chat_reads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    threadId: uuid("thread_id").notNull().references(() => chatThreads.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("chat_reads_idx").on(t.threadId, t.userId)],
);

/** Someone @-mentioned in a message. Drives the @me tab. */
export const messageMentions = pgTable(
  "message_mentions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    ...timestamps,
  },
  (t) => [index("message_mentions_user_idx").on(t.userId, t.createdAt)],
);

/** A file sent with a message. Bytes live in stored_files; served only to people who can read the message. */
export const messageAttachments = pgTable(
  "message_attachments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
    path: text("path").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    ...timestamps,
  },
  (t) => [index("message_attachments_message_idx").on(t.messageId)],
);

/** An emoji reaction on a message, one per person per emoji (Oct 18, 2026). */
export const messageReactions = pgTable(
  "message_reactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id),
    emoji: text("emoji").notNull(),
    ...timestamps,
  },
  (t) => [uniqueIndex("message_reactions_idx").on(t.messageId, t.userId, t.emoji)],
);

/**
 * A caregiver asking to hand a shift to a colleague (Oct 18, 2026). It is posted as a message
 * (`messages.kind = "swap"`) and someone who manages the schedule approves or declines it in the
 * chat; approving moves the shift to the colleague after the same assigned-and-oriented check the
 * scheduler uses.
 */
export const shiftSwaps = pgTable(
  "shift_swaps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    messageId: uuid("message_id").notNull().references(() => messages.id, { onDelete: "cascade" }),
    shiftId: uuid("shift_id").notNull().references(() => shifts.id),
    fromStaffId: uuid("from_staff_id").notNull().references(() => staff.id),
    toStaffId: uuid("to_staff_id").notNull().references(() => staff.id),
    requestedBy: uuid("requested_by").notNull().references(() => users.id),
    /** pending | approved | declined | withdrawn */
    status: text("status").notNull().default("pending"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    ...timestamps,
  },
  (t) => [uniqueIndex("shift_swaps_message_idx").on(t.messageId), index("shift_swaps_shift_idx").on(t.shiftId)],
);

/**
 * Conversations a person pinned to the top of Messages (Dec 10, 2026): up to three circles above
 * the list. `kind` is dm (target = the other user's id) or channel (target = the channel id).
 * A pin is a preference, not PHI; it still goes through `audited` like every other Messages write.
 */
export const chatPins = pgTable(
  "chat_pins",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    targetId: uuid("target_id").notNull(),
    position: integer("position").notNull().default(0),
    ...timestamps,
  },
  (t) => [uniqueIndex("chat_pins_idx").on(t.userId, t.kind, t.targetId)],
);

// ---------- client passkeys (Dec 9, 2026) ----------
// Clients co-sign notes with Face ID / Touch ID on their own phone through WebAuthn passkeys.
// Nothing biometric reaches EVVora: the phone keeps the face or fingerprint and only ever sends a
// signature made with the private key it holds. We store the matching public key.

export const clientPasskeys = pgTable(
  "client_passkeys",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    /** base64url credential id from the authenticator. */
    credentialId: text("credential_id").notNull(),
    /** base64url COSE public key. */
    publicKey: text("public_key").notNull(),
    /** Signature counter; a lower value than stored means a cloned key or a replay. */
    counter: integer("counter").notNull().default(0),
    transports: text("transports").array(),
    deviceLabel: text("device_label"),
    createdBy: uuid("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: uuid("revoked_by").references(() => users.id),
  },
  (t) => [uniqueIndex("client_passkeys_credential_idx").on(t.credentialId), index("client_passkeys_person_idx").on(t.personId)],
);

/**
 * One row per enrollment link or signing request. The link carries a random token; only its
 * SHA-256 is stored. `challenge` is the current WebAuthn challenge for that link, replaced each
 * time the phone asks for options. Single use: `used_at` is set in the same transaction that
 * stores the passkey or signs the note.
 */
export const clientSignChallenges = pgTable(
  "client_sign_challenges",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id").notNull().references(() => organizations.id),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    visitId: uuid("visit_id").references(() => visits.id, { onDelete: "cascade" }),
    purpose: text("purpose").notNull(),
    tokenHash: text("token_hash").notNull(),
    challenge: text("challenge").notNull(),
    noteHash: text("note_hash"),
    /** Wrong signing-code attempts when a client enrolls from a signing link. */
    attempts: integer("attempts").notNull().default(0),
    createdBy: uuid("created_by").references(() => users.id),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("client_sign_challenges_token_idx").on(t.tokenHash),
    index("client_sign_challenges_visit_idx").on(t.visitId),
    check("client_sign_challenges_purpose_chk", sql`${t.purpose} in ('register', 'sign_visit')`),
  ],
);

/**
 * Admin tasks (Dec 9, 2026). Work the app raises for the office on its own, starting with the note
 * similarity pattern: 2 or more of a caregiver's last 7 signed notes at 80% or higher overlap. One
 * open task per kind and subject (`dedupe_key`), updated in place rather than repeated.
 */
export const adminTasks = pgTable(
  "admin_tasks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    kind: text("kind").notNull(),
    /** "needs_review" or "blocker": the dot on the list. */
    severity: text("severity").notNull().default("needs_review"),
    status: text("status").notNull().default("open"),
    dedupeKey: text("dedupe_key").notNull(),
    title: text("title").notNull(),
    summary: text("summary").notNull(),
    staffId: uuid("staff_id").references(() => staff.id),
    personId: uuid("person_id").references(() => people.id),
    /** The note that tripped the rule most recently. */
    visitId: uuid("visit_id").references(() => visits.id),
    hits: integer("hits").notNull().default(0),
    resolutionNote: text("resolution_note"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedBy: uuid("resolved_by").references(() => users.id),
    ...timestamps,
  },
  (t) => [
    index("admin_tasks_status_idx").on(t.status),
    uniqueIndex("admin_tasks_open_key_idx").on(t.organizationId, t.dedupeKey).where(sql`${t.status} = 'open'`),
    check("admin_tasks_status_chk", sql`${t.status} in ('open', 'resolved')`),
  ],
);

// ---------- pre-claim scrubbing and remittances (Dec 9, 2026) ----------

/**
 * A biller's decision to bill fewer units than a note worked, because the service agreement has
 * fewer left ("Split & bill"). The note, its clock times and payroll keep the full hours; only the
 * claim line is capped. One row per note; removing it restores the full units.
 */
export const billingUnitCaps = pgTable("billing_unit_caps", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
  billedUnits: integer("billed_units").notNull(),
  workedUnits: integer("worked_units").notNull(),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
}, (t) => [uniqueIndex("billing_unit_caps_visit_idx").on(t.visitId)]);

/**
 * Insert-only trail of billing decisions: scrub results at export, time trims, unit caps, 837P and
 * payroll exports, remittance uploads and rebills. Who, when, before, after and why. Never updated.
 * Carries record ids only; names and PMIs stay in the clinical tables.
 */
export const billingEvents = pgTable("billing_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  actorUserId: uuid("actor_user_id").references(() => users.id),
  action: text("action").notNull(),
  visitId: uuid("visit_id"),
  claimId: uuid("claim_id"),
  before: jsonb("before"),
  after: jsonb("after"),
  reason: text("reason"),
  ...timestamps,
}, (t) => [index("billing_events_org_idx").on(t.organizationId, t.createdAt)]);

/** An uploaded 835 remittance file. The raw text is PHI and is never logged. */
export const remittances = pgTable("remittances", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  fileName: text("file_name").notNull(),
  fileHash: text("file_hash").notNull(),
  rawText: text("raw_text").notNull(),
  payerName: text("payer_name"),
  checkNumber: text("check_number"),
  paidDate: date("paid_date"),
  totalPaid: numeric("total_paid", { precision: 12, scale: 2 }),
  claimCount: integer("claim_count").notNull().default(0),
  uploadedBy: uuid("uploaded_by").references(() => users.id),
  ...timestamps,
}, (t) => [uniqueIndex("remittances_hash_idx").on(t.organizationId, t.fileHash)]);

/** One CLP loop of an 835: what the payer decided about one claim, with its CARC and RARC codes. */
export const remittanceClaims = pgTable("remittance_claims", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  remittanceId: uuid("remittance_id").notNull().references(() => remittances.id, { onDelete: "cascade" }),
  claimId: uuid("claim_id").references(() => claims.id),
  patientControlNumber: text("patient_control_number").notNull(),
  payerClaimNumber: text("payer_claim_number"),
  /** CLP02: 1 primary, 2 secondary, 3 tertiary, 4 denied, 22 reversal. */
  statusCode: text("status_code").notNull(),
  charged: numeric("charged", { precision: 12, scale: 2 }).notNull(),
  paid: numeric("paid", { precision: 12, scale: 2 }).notNull(),
  /** [{ group: "CO", reason: "16", amountCents }] from claim and service level CAS segments. */
  adjustments: jsonb("adjustments").$type<{ group: string; reason: string; amountCents: number }[]>().notNull().default([]),
  /** RARC codes from LQ*HE and MOA. */
  remarks: text("remarks").array().notNull().default(sql`'{}'::text[]`),
  serviceDate: date("service_date"),
  ...timestamps,
}, (t) => [index("remittance_claims_claim_idx").on(t.claimId)]);

/**
 * A denial worked by a person: the EVV edit reason chosen, the corrected claim staged (frequency 7)
 * and who signed off. Insert-only; a second workup on the same claim is a new row.
 */
export const denialWorkups = pgTable("denial_workups", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  claimId: uuid("claim_id").notNull().references(() => claims.id),
  remittanceClaimId: uuid("remittance_claim_id").references(() => remittanceClaims.id),
  dhsReasonCode: text("dhs_reason_code"),
  frequencyCode: text("frequency_code").notNull().default("7"),
  claimVersionId: uuid("claim_version_id").references(() => claimVersions.id),
  note: text("note"),
  signedOffBy: uuid("signed_off_by").notNull().references(() => users.id),
  signedOffAt: timestamp("signed_off_at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
}, (t) => [index("denial_workups_claim_idx").on(t.claimId)]);

// ---------- live Waystar claims: acknowledgments, exclusions (Dec 10, 2026) ----------

/**
 * The trail of one claim through the clearinghouse: submitted, 999, 277CA, 835, corrected and
 * resent. Insert-only. `message` carries codes and file names, never names or PMIs.
 */
export const claimStatusEvents = pgTable("claim_status_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  claimId: uuid("claim_id").notNull().references(() => claims.id, { onDelete: "cascade" }),
  batchId: uuid("batch_id").references(() => claimBatches.id),
  /** submit | 999 | 277CA | 835 | corrected */
  source: text("source").notNull(),
  status: text("status").notNull(),
  message: text("message"),
  fileName: text("file_name"),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  ...timestamps,
}, (t) => [index("claim_status_events_claim_idx").on(t.claimId, t.at)]);

/** Every response file read from the clearinghouse, once. The text itself is PHI and kept only for 835s (in `remittances`). */
export const clearinghouseFiles = pgTable("clearinghouse_files", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  clearinghouse: text("clearinghouse").notNull(),
  name: text("name").notNull(),
  /** 999 | 277 | 835 | unknown */
  kind: text("kind").notNull(),
  fileHash: text("file_hash").notNull(),
  claimsMatched: integer("claims_matched").notNull().default(0),
  message: text("message"),
  ...timestamps,
}, (t) => [uniqueIndex("clearinghouse_files_name_idx").on(t.organizationId, t.clearinghouse, t.name)]);

/** A note a biller took out of the claim queue on purpose. Deleting the row puts it back. */
export const billingExclusions = pgTable("billing_exclusions", {
  id: uuid("id").primaryKey().defaultRandom(),
  organizationId: uuid("organization_id").notNull().references(() => organizations.id),
  visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(),
  createdBy: uuid("created_by").references(() => users.id),
  ...timestamps,
}, (t) => [uniqueIndex("billing_exclusions_visit_idx").on(t.visitId)]);

/**
 * EVVora AI summaries a person chose to keep (Dec 10, 2026): what "Save summary" writes and the
 * History panel lists. Only what someone saves is kept; a conversation itself stays in the tab.
 * Private to the person who saved it. May name clients, so it is PHI: writes go through `audited`.
 */
export const assistantSummaries = pgTable(
  "assistant_summaries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    /** The question asked, used as the title. */
    title: text("title").notNull(),
    /** briefing | progress_review | incident_report | appeal | answer */
    kind: text("kind").notNull().default("answer"),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("assistant_summaries_user_idx").on(t.userId, t.createdAt)],
);

/**
 * Incidents flagged on a service record (Dec 16, 2026). One report per visit, built from the
 * caregiver's incident attestation (`visits.incident_note`); the notices are the people the agency
 * has to tell within the deadline. Labels hold plain wording, never statute numbers.
 */
export const incidentReports = pgTable(
  "incident_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    visitId: uuid("visit_id").notNull().references(() => visits.id, { onDelete: "cascade" }),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    reportedByStaffId: uuid("reported_by_staff_id").references(() => staff.id),
    /** INC-2026-041: per agency, per year, in order of creation. */
    incidentCode: text("incident_code").notNull(),
    /** serious_injury | maltreatment | eumr | medication_error | other */
    category: text("category").notNull().default("other"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    summary: text("summary").notNull(),
    /** open | all_logged | closed */
    status: text("status").notNull().default("open"),
    ...timestamps,
  },
  (t) => [uniqueIndex("incident_reports_visit_idx").on(t.visitId), uniqueIndex("incident_reports_code_idx").on(t.organizationId, t.incidentCode), index("incident_reports_person_idx").on(t.personId)],
);

export const incidentNotices = pgTable(
  "incident_notices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    incidentId: uuid("incident_id").notNull().references(() => incidentReports.id, { onDelete: "cascade" }),
    /** maarc | legal_rep | case_manager | licensing_review */
    noticeType: text("notice_type").notNull(),
    title: text("title").notNull(),
    /** Plain timing or channel: "Due within 24 hours", "Phone call", "County portal". */
    channelHint: text("channel_hint").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    loggedAt: timestamp("logged_at", { withTimezone: true }),
    loggedByUserId: uuid("logged_by_user_id").references(() => users.id),
    method: text("method"),
    referenceCode: text("reference_code"),
    /** The notice as it stood before the last log, so Undo restores it exactly. */
    previousSnapshot: jsonb("previous_snapshot").$type<Record<string, unknown>>(),
    sortOrder: integer("sort_order").notNull().default(0),
    ...timestamps,
  },
  (t) => [index("incident_notices_incident_idx").on(t.incidentId)],
);

/** Supervisor updates recorded after the notices went out. Insert-only. */
export const incidentFollowUps = pgTable(
  "incident_follow_ups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    incidentId: uuid("incident_id").notNull().references(() => incidentReports.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    userId: uuid("user_id").notNull().references(() => users.id),
    ...timestamps,
  },
  (t) => [index("incident_follow_ups_incident_idx").on(t.incidentId)],
);

/**
 * Share summary (Dec 16, 2026): a read-only care summary sent to a county case manager or a legal
 * guardian. The link's token is shown once and only its SHA-256 is kept; the 4-digit PIN is kept
 * twice, as a scrypt hash for checking and AES-GCM ciphertext so the coordinator can read it back
 * (every reveal is logged). Sections are chosen per link; the document is drawn from live records.
 */
export interface ShareScopes { units: boolean; goals: boolean; notes: boolean; signOff: boolean }
export const clientShareLinks = pgTable(
  "client_share_links",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    personId: uuid("person_id").notNull().references(() => people.id, { onDelete: "cascade" }),
    createdByUserId: uuid("created_by_user_id").notNull().references(() => users.id),
    tokenHash: text("token_hash").notNull(),
    pinHash: text("pin_hash").notNull(),
    pinEncrypted: text("pin_encrypted"),
    /** case_manager | legal_guardian */
    recipientRole: text("recipient_role").notNull(),
    recipientName: text("recipient_name").notNull(),
    /** Where the link and PIN went: email and/or phone, as typed. */
    recipientEmail: text("recipient_email"),
    recipientPhone: text("recipient_phone"),
    /** en | so */
    language: varchar("language", { length: 10 }).notNull().default("en"),
    scopes: jsonb("scopes").$type<ShareScopes>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull().default(sql`now() + interval '7 days'`),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    failedPinAttempts: integer("failed_pin_attempts").notNull().default(0),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    pinRotatedAt: timestamp("pin_rotated_at", { withTimezone: true }),
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signedByName: text("signed_by_name"),
    /** SHA-256 of the exact document the recipient approved, and that document, so the signature can be checked later. */
    signedDigest: text("signed_digest"),
    signedPayload: jsonb("signed_payload").$type<Record<string, unknown>>(),
    ...timestamps,
  },
  (t) => [uniqueIndex("client_share_links_token_idx").on(t.tokenHash), index("client_share_links_person_idx").on(t.personId)],
);

/** What happened on a share link: opened, PIN right or wrong, PDF downloaded, signed. Insert-only. */
export const clientShareViews = pgTable(
  "client_share_views",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    organizationId: tenantId(),
    shareLinkId: uuid("share_link_id").notNull().references(() => clientShareLinks.id, { onDelete: "cascade" }),
    /** opened | pin_verified | pin_failed | pdf_downloaded | signed */
    eventType: text("event_type").notNull(),
    viewerLabel: text("viewer_label"),
    /** SHA-256 prefix of the viewer's address; the address itself is never stored. */
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("client_share_views_link_idx").on(t.shareLinkId)],
);
