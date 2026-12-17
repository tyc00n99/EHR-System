import { APPLICATION_STEPS as STEPS, type ApplicationStep } from "./onboarding-application";

/**
 * The Team page's compact onboarding strip (Dec 16, 2026): what one in-progress row says, how the
 * collapsed line reads, and how the one "Phone or email" box is understood. Client-safe and pure.
 */

export interface StripRow {
  name: string;
  status: "waiting" | "started" | "submitted";
  done: Record<ApplicationStep, boolean>;
}

const STEP_WORD: Record<ApplicationStep, string> = {
  about: "About you",
  availability: "Availability",
  documents: "IDs and background study",
  sign: "Review and sign",
};

/** Percent through the four steps, and the words for where the caregiver is now. */
export function rowProgress(r: StripRow): { pct: number; step: string } {
  const n = STEPS.filter((s) => r.done[s]).length;
  const pct = Math.round((n / STEPS.length) * 100);
  if (r.status === "submitted") return { pct: 100, step: "Ready to approve" };
  if (r.status === "waiting") return { pct: 0, step: "Link not opened yet" };
  const next = STEPS.find((s) => !r.done[s]);
  return { pct, step: next ? `On ${STEP_WORD[next]}` : "Finishing up" };
}

export function stripSummary(rows: StripRow[]): { count: number; dot: string; label: string; preview: string } {
  const count = rows.length;
  return {
    count,
    dot: count > 0 ? "#B85A3F" : "#B4AEA7",
    label: `${count} in progress`,
    preview: rows.slice(0, 3).map((r) => `${r.name} (${rowProgress(r).pct}%)`).join(", ") + (count > 3 ? `, ${count - 3} more` : ""),
  };
}

export type Contact = { kind: "email"; value: string } | { kind: "phone"; value: string };

/** One box takes either: anything with an @ is an email, otherwise it must read as a phone number. */
export function parseContact(raw: string): Contact | { error: string } {
  const v = raw.trim();
  if (!v) return { error: "Enter a phone number or an email." };
  if (v.includes("@")) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v) && v.length <= 254 ? { kind: "email", value: v.toLowerCase() } : { error: "That email does not look right." };
  }
  const digits = v.replace(/\D/g, "");
  if (!/^[\d\s().+-]+$/.test(v) || digits.length < 10 || digits.length > 15) return { error: "Enter a 10-digit phone number or an email." };
  return { kind: "phone", value: v };
}
