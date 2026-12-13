/**
 * Zero-PHI outbound email (Dec 13, 2026). Email goes through Resend, which has no BAA with us, so
 * nothing that identifies a client or describes their care may be in a message: no PMI, no SSN,
 * no client name, no clinical wording. Today the only email is the password-reset link; this guard
 * makes sure a future one cannot quietly add PHI. Links are not scanned (a reset token is random),
 * everything else is. Pure, tested.
 */
export type PhiCategory = "pmi" | "ssn" | "client_name" | "clinical";

export class ZeroPhiViolation extends Error {
  constructor(readonly category: PhiCategory) {
    super(`Outbound email blocked: it would carry ${category === "client_name" ? "a client's name" : category === "pmi" ? "a PMI number" : category === "ssn" ? "an SSN" : "clinical information"}.`);
    this.name = "ZeroPhiViolation";
  }
}

const URL_RE = /https?:\/\/\S+/gi;
const PMI_RE = /(?<![\w-])\d{8}(?![\w-])/;
const SSN_RE = /(?<![\w-])(\d{3}-\d{2}-\d{4}|\d{9})(?![\w-])/;
const CLINICAL_RE = new RegExp(
  [
    "diagnos\\w*", "icd-?10", "medications?", "dosage", "\\d+(\\.\\d+)?\\s?(mg|mcg|ml)\\b", "prescri\\w*", "seizure\\w*",
    "incident report", "behavior(al)? (plan|incident)", "progress (note|review)", "service note", "daily service note",
    "treatment plan", "support plan", "date of birth", "\\bdob\\b", "\\bpmi\\b", "\\bssn\\b", "social security",
    "medicaid", "\\bma id\\b", "\\bcadi\\b", "\\bwaiver\\b",
  ].join("|"),
  "i",
);

const stripHtml = (html: string) => html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ");
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Throws ZeroPhiViolation when the message would carry PHI. `clientNames` are full names to refuse. */
export function assertZeroPhiEmail(subject: string, text: string, html?: string | null, opts: { clientNames?: Iterable<string> } = {}): void {
  const body = `${subject}\n${text}\n${html ? stripHtml(html) : ""}`.replace(URL_RE, " ");
  if (SSN_RE.test(body)) throw new ZeroPhiViolation("ssn");
  if (PMI_RE.test(body)) throw new ZeroPhiViolation("pmi");
  if (CLINICAL_RE.test(body)) throw new ZeroPhiViolation("clinical");
  const hay = ` ${norm(body).replace(/[^\p{L}\p{N}' ]+/gu, " ")} `;
  for (const raw of opts.clientNames ?? []) {
    const name = norm(raw).replace(/[^\p{L}\p{N}' ]+/gu, " ");
    if (name.includes(" ") && name.length >= 5 && hay.includes(` ${name} `)) throw new ZeroPhiViolation("client_name");
  }
}
