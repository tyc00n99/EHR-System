/**
 * Cron heartbeat and zero-PHI alerting.
 *
 * Every scheduled route is wrapped in `withCronHeartbeat(name, handler)`: one `cron_runs` row per
 * authorised run (start, finish, ok, HTTP status, duration, and a summary that holds numbers only),
 * a failure streak worked out from the newest rows, and one alert when a job fails twice in a row.
 *
 * What may leave this file: the job's name, a timestamp, the consecutive failure count and the HTTP
 * status. Never a response body, an error message, a client or staff id, or an agency id. The summary
 * keeps numeric leaves under plain key paths only (an id-shaped key such as a uuid never passes), so
 * even a route that answered with names (rotate-client-codes lists who was texted) stores counts.
 *
 * The table is platform bookkeeping with no organisation column; it is read and written in the system
 * scope only, and row-level security with no policy keeps tenants out of it (migration 0074).
 */
import { and, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb, runAsSystem, schema, type Db } from "@/db";
import { assertZeroPhiEmail } from "@/lib/zero-phi-email";

/** The scheduled jobs and how often vercel.json runs each, in minutes (0 = not scheduled). */
export const CRON_JOBS = {
  "evv-submit": { label: "EVV submission queue", everyMinutes: 15 },
  "evv-reconcile": { label: "EVV reconciliation", everyMinutes: 360 },
  "billing-poll": { label: "Waystar status poll", everyMinutes: 180 },
  "shift-reminders": { label: "Shift reminders and rescue pings", everyMinutes: 5 },
  "rotate-client-codes": { label: "Signing code rotation", everyMinutes: 7 * 24 * 60 },
  "billing-meter": { label: "Stripe daily meter", everyMinutes: 24 * 60 },
  claims: { label: "Waystar status poll (older name)", everyMinutes: 0 },
} as const;
export type CronName = keyof typeof CRON_JOBS;
export const CRON_NAMES = Object.keys(CRON_JOBS) as CronName[];

/** A run that never finished (the function was killed) counts as failed once it is this old. */
export const STALE_RUN_MS = 10 * 60_000;
/** Alert on exactly this many failures in a row, once per streak. */
export const ALERT_AFTER = 2;

/* ------------------------------------------------------------------ pure parts */

/** Same rule as requireCron: the CRON_SECRET as a bearer token or ?key=. */
export function cronAuthorized(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  const given = auth?.startsWith("Bearer ") ? auth.slice(7) : new URL(req.url).searchParams.get("key");
  return Boolean(secret) && given === secret;
}

const PLAIN_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const MAX_SUMMARY_KEYS = 40;

/**
 * Reduces a JSON body to numbers: numeric leaves summed per key path (array positions dropped, so
 * `agencies[].submitted` adds up across agencies), and `ok: false` anywhere counted as `notOk`.
 * Strings, ids and anything under a key that is not a plain word are dropped.
 */
export function summarizeCronBody(body: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  const add = (key: string, n: number) => {
    if (!(key in out) && Object.keys(out).length >= MAX_SUMMARY_KEYS) return;
    out[key] = (out[key] ?? 0) + n;
  };
  const walk = (v: unknown, path: string, depth: number) => {
    if (depth > 6 || v == null) return;
    if (typeof v === "number") { if (Number.isFinite(v) && path) add(path, v); return; }
    if (typeof v === "boolean") { if (path.endsWith("ok") && v === false) add("notOk", 1); return; }
    if (Array.isArray(v)) {
      if (path) add(`${path}Count`, v.length);
      for (const item of v) walk(item, path, depth + 1);
      return;
    }
    if (typeof v === "object") {
      for (const [k, child] of Object.entries(v as Record<string, unknown>)) {
        if (!PLAIN_KEY.test(k)) continue;
        walk(child, path ? `${path}.${k}` : k, depth + 1);
      }
    }
  };
  walk(body, "", 0);
  return out;
}

/** A run failed when it answered 4xx/5xx or any agency inside it failed. */
export function runFailed(status: number, summary: Record<string, number>): boolean {
  if (status >= 400) return true;
  if ((summary.notOk ?? 0) > 0) return true;
  return Object.entries(summary).some(([k, n]) => (k === "failed" || k.endsWith(".failed")) && n > 0);
}

export interface RunRow { startedAt: Date; finishedAt: Date | null; ok: boolean | null; httpStatus: number | null; alertedAt?: Date | null }

/** Outcome of one row: a fresh unfinished run is still going, a stale one counts as failed. */
function outcome(r: RunRow, now: number): "ok" | "failed" | "running" {
  if (r.ok === true) return "ok";
  if (r.ok === false) return "failed";
  return now - r.startedAt.getTime() > STALE_RUN_MS ? "failed" : "running";
}

/** Failures in a row, counting from the newest finished (or stale) run. Rows newest first. */
export function failureStreak(rows: RunRow[], now = Date.now()): number {
  let n = 0;
  for (const r of rows) {
    const o = outcome(r, now);
    if (o === "running") continue;
    if (o === "ok") break;
    n += 1;
  }
  return n;
}

export interface OpsAlert { cron: CronName; at: string; consecutiveFailures: number; httpStatus: number | null }

/** The whole alert. Four facts, nothing else; asserted zero-PHI before it is ever sent. */
export function buildOpsAlert(a: OpsAlert): { subject: string; text: string; json: OpsAlert } {
  const subject = `EVVora cron alert: ${a.cron} failed ${a.consecutiveFailures} times in a row`;
  const text = [
    `Scheduled job: ${a.cron}`,
    `Time (UTC): ${a.at}`,
    `Consecutive failures: ${a.consecutiveFailures}`,
    `Last HTTP status: ${a.httpStatus ?? "none"}`,
    "",
    "Open /admin/agencies, System & Cron Health, for the run history.",
  ].join("\n");
  assertZeroPhiEmail(subject, text);
  return { subject, text, json: { cron: a.cron, at: a.at, consecutiveFailures: a.consecutiveFailures, httpStatus: a.httpStatus } };
}

/* ------------------------------------------------------------------ database parts */

export async function startRun(db: Db, name: CronName, now = new Date()): Promise<string> {
  const [row] = await db.insert(schema.cronRuns).values({ cronName: name, startedAt: now }).returning({ id: schema.cronRuns.id });
  return row.id;
}

export async function finishRun(db: Db, id: string, r: { ok: boolean; httpStatus: number; durationMs: number; summary: Record<string, number> }, now = new Date()): Promise<void> {
  await db.update(schema.cronRuns)
    .set({ finishedAt: now, ok: r.ok, httpStatus: r.httpStatus, durationMs: r.durationMs, summaryJson: r.summary })
    .where(eq(schema.cronRuns.id, id));
}

async function recentRuns(db: Db, name: CronName, limit = 20) {
  return db.select().from(schema.cronRuns).where(eq(schema.cronRuns.cronName, name)).orderBy(desc(schema.cronRuns.startedAt)).limit(limit);
}

export type AlertSender = (alert: { subject: string; text: string; json: OpsAlert }) => Promise<boolean>;

/**
 * After a run is recorded: when the streak has just reached ALERT_AFTER and nothing in this streak
 * was alerted yet, send one alert and stamp the run. Returns the alert it sent, if any.
 */
export async function maybeAlert(db: Db, name: CronName, send: AlertSender = sendOpsAlert, now = Date.now()) {
  const rows = await recentRuns(db, name);
  const streak = failureStreak(rows, now);
  if (streak < ALERT_AFTER) return null;
  const inStreak = rows.filter((r) => outcome(r, now) === "failed").slice(0, streak);
  if (inStreak.some((r) => r.alertedAt)) return null;
  const newest = inStreak[0];
  const alert = buildOpsAlert({ cron: name, at: new Date(now).toISOString(), consecutiveFailures: streak, httpStatus: newest.httpStatus });
  const sent = await send(alert).catch(() => false);
  if (sent) await db.update(schema.cronRuns).set({ alertedAt: new Date(now) }).where(eq(schema.cronRuns.id, newest.id));
  return sent ? alert.json : null;
}

/** Webhook (JSON POST) and/or email. True when at least one channel took it. Logs no content. */
export async function sendOpsAlert(alert: { subject: string; text: string; json: OpsAlert }): Promise<boolean> {
  let delivered = false;
  const hook = process.env.OPS_ALERT_WEBHOOK_URL?.trim();
  if (hook) {
    try {
      const res = await fetch(hook, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: alert.subject, ...alert.json }), signal: AbortSignal.timeout(5000) });
      delivered ||= res.ok;
      if (!res.ok) console.error(`[cron-heartbeat] ops webhook answered ${res.status}`);
    } catch { console.error("[cron-heartbeat] ops webhook unreachable"); }
  }
  const to = process.env.OPS_ALERT_EMAIL?.trim();
  if (to && process.env.RESEND_API_KEY) {
    const { sendEmail } = await import("@/lib/email");
    const r = await sendEmail({ to, subject: alert.subject, text: alert.text }).catch(() => ({ ok: false }));
    delivered ||= r.ok;
    if (!r.ok) console.error("[cron-heartbeat] ops email not sent");
  }
  return delivered;
}

export interface CronHealthRow {
  name: CronName;
  label: string;
  everyMinutes: number;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  status: "ok" | "failed" | "running" | "never";
  httpStatus: number | null;
  durationMs: number | null;
  consecutiveFailures: number;
  overdue: boolean;
}

/** One line per job for the health endpoint and the founder console. */
export async function cronHealth(db: Db, now = Date.now()): Promise<CronHealthRow[]> {
  const rows = await db.select().from(schema.cronRuns)
    .where(and(inArray(schema.cronRuns.cronName, CRON_NAMES), isNotNull(schema.cronRuns.startedAt), sql`${schema.cronRuns.startedAt} > now() - interval '30 days'`))
    .orderBy(desc(schema.cronRuns.startedAt))
    .limit(500);
  return CRON_NAMES.map((name) => {
    const job = CRON_JOBS[name];
    const mine = rows.filter((r) => r.cronName === name);
    const last = mine[0];
    const lastDone = mine.find((r) => outcome(r, now) !== "running");
    // Overdue: scheduled, and nothing started within two intervals (plus five minutes of slack).
    const overdue = job.everyMinutes > 0 && (!last || now - last.startedAt.getTime() > (job.everyMinutes * 2 + 5) * 60_000);
    return {
      name,
      label: job.label,
      everyMinutes: job.everyMinutes,
      lastStartedAt: last?.startedAt.toISOString() ?? null,
      lastFinishedAt: lastDone?.finishedAt?.toISOString() ?? null,
      status: last ? outcome(last, now) : "never",
      httpStatus: lastDone?.httpStatus ?? null,
      durationMs: lastDone?.durationMs ?? null,
      consecutiveFailures: failureStreak(mine, now),
      overdue,
    };
  });
}

/* ------------------------------------------------------------------ the wrapper */

type Handler = (req: Request) => Promise<Response>;
export interface HeartbeatDeps { db?: () => Promise<Db>; send?: AlertSender }


/**
 * Wraps a cron route. Unauthorised calls are refused before anything is recorded, so the table only
 * ever holds real runs. Bookkeeping never breaks the job: if the table cannot be written the handler
 * still runs and its answer still goes back.
 */
export function withCronHeartbeat(name: CronName, handler: Handler, deps: HeartbeatDeps = {}): Handler {
  return async (req) => {
    if (!cronAuthorized(req)) return Response.json({ error: "Not authorised." }, { status: 401 });
    const started = Date.now();
    const getSys = deps.db ?? getDb;
    let db: Db | null = null;
    let runId: string | null = null;
    try { db = await getSys(); runId = await bookkeep(() => startRun(db!, name, new Date(started))); } catch { db = null; }

    let res: Response;
    try { res = await handler(req); }
    catch { res = Response.json({ error: { code: "CRON_FAILED", message: "The scheduled job failed." } }, { status: 500 }); }

    if (db && runId) {
      let summary: Record<string, number> = {};
      try { summary = summarizeCronBody(await res.clone().json()); } catch { /* not JSON: no summary */ }
      const ok = !runFailed(res.status, summary);
      const finished = runId;
      const sys = db;
      await bookkeep(async () => {
        await finishRun(sys, finished, { ok, httpStatus: res.status, durationMs: Date.now() - started, summary });
        if (!ok) await maybeAlert(sys, name, deps.send ?? sendOpsAlert);
      });
    }
    return res;
  };
}

async function bookkeep<T>(fn: () => Promise<T>): Promise<T | null> {
  try { return await runAsSystem(fn); }
  catch { console.error("[cron-heartbeat] could not record the run"); return null; }
}
