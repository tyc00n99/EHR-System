import "server-only";
import { getDb, runAsSystem, schema } from "@/db";
import { assertZeroPhiEmail, ZeroPhiViolation } from "./zero-phi-email";

/**
 * Outbound email (Sept 30, 2026), used by the password-reset flow. Resend's REST API, no SDK —
 * the same shape as sms.ts with Twilio. Configure RESEND_API_KEY (and optionally MAIL_FROM) in
 * Vercel; without a key `emailConfigured()` is false and callers say so instead of failing.
 *
 * Resend is outside our BAAs, so every message passes `assertZeroPhiEmail` first (Dec 13, 2026):
 * no PMI, SSN, client name or clinical wording ever leaves through email.
 */
export function emailConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY);
}

/** Every client's full name (legal and preferred), read as the system: a name from any agency is refused. */
async function clientNames(): Promise<string[]> {
  const db = await getDb();
  const rows = await runAsSystem(() => db.select({ first: schema.people.firstName, preferred: schema.people.preferredName, last: schema.people.lastName }).from(schema.people));
  return rows.flatMap((r) => [`${r.first} ${r.last}`, ...(r.preferred ? [`${r.preferred} ${r.last}`] : [])]);
}

export async function sendEmail(input: { to: string; subject: string; text: string; html?: string }): Promise<{ ok: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) return { ok: false, error: "Email is not configured (RESEND_API_KEY)." };
  try {
    assertZeroPhiEmail(input.subject, input.text, input.html, { clientNames: await clientNames() });
  } catch (err) {
    if (err instanceof ZeroPhiViolation) {
      console.error("[email] blocked by the zero-PHI guard:", err.category);
      return { ok: false, error: err.message };
    }
    throw err;
  }
  const from = process.env.MAIL_FROM || "EVVora <onboarding@resend.dev>";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [input.to], subject: input.subject, text: input.text, ...(input.html ? { html: input.html } : {}) }),
    });
    if (!res.ok) {
      console.error("[email] send failed", res.status);
      return { ok: false, error: `Email send failed (${res.status}).` };
    }
    return { ok: true };
  } catch (err) {
    console.error("[email] send failed", err instanceof Error ? err.name : "error");
    return { ok: false, error: "Email send failed." };
  }
}
