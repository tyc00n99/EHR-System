/**
 * The county case manager renewal request (Dec 14, 2026). Built only from the record: the client,
 * the agreement, the units used and booked, and the burn rate those units imply. Nothing is
 * inferred or written by a model, so every figure on the draft can be traced to a row.
 *
 * Pure: the same input gives the same draft on the server (PDF) and in the browser (email).
 */
import { authorizationPace } from "@/lib/auth-pace";
import { recommendedRenewalUnits, unitsAndHours } from "@/lib/auth-runway";

export interface RenewalInput {
  agency: string;
  client: { name: string; pmi: string; waiver: string | null; county: string | null; caseManager: string | null };
  agreement: { agreementNumber: string; serviceCode: string; modifiers: string[]; serviceLabel: string; startDate: string; endDate: string; authorizedUnits: number; unitsUsed: number; scheduledUnits: number; unitMinutes?: number };
  today: string;
  /** The coordinator's edit; the recommendation when absent. */
  requestedUnits?: number | null;
}

export interface RenewalDraft {
  rows: { label: string; value: string }[];
  dailyBurn: number | null;
  runsOutOn: string | null;
  recommendedUnits: number | null;
  requestedUnits: number | null;
  subject: string;
  body: string;
}

const DAY = 86_400_000;
const ms = (iso: string) => Date.parse(`${iso}T12:00:00Z`);
export const renewalDay = (iso: string) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(ms(iso)));

/** Should the record offer a renewal draft: running out early, or ending within 45 days. */
export function renewalDue(a: { startDate: string; endDate: string; authorizedUnits: number; unitsUsed: number }, today: string): boolean {
  const pace = authorizationPace(a, today);
  const days = Math.round((ms(a.endDate) - ms(today)) / DAY);
  return (pace.tone === "hot" && pace.runsOutOn !== null) || pace.unitsLeft <= 0 || days <= 45;
}

export function buildRenewalDraft(input: RenewalInput): RenewalDraft {
  const { client: c, agreement: a, today } = input;
  const unitMinutes = a.unitMinutes ?? 15;
  const daysIn = Math.round((Math.min(ms(today), ms(a.endDate)) - ms(a.startDate)) / DAY) + 1;
  const dailyBurn = daysIn >= 1 && a.unitsUsed > 0 ? Math.round((a.unitsUsed / daysIn) * 10) / 10 : null;
  const pace = authorizationPace(a, today);
  let runsOutOn = pace.runsOutOn;
  if (!runsOutOn && dailyBurn && pace.unitsLeft > 0 && ms(today) >= ms(a.startDate)) {
    const out = new Date(ms(today) + Math.ceil(pace.unitsLeft / dailyBurn) * DAY).toISOString().slice(0, 10);
    if (out <= a.endDate) runsOutOn = out;
  }
  if (pace.unitsLeft <= 0) runsOutOn = runsOutOn ?? today;
  const recommendedUnits = recommendedRenewalUnits({ startDate: a.startDate, endDate: a.endDate, usedUnits: a.unitsUsed, unitMinutes }, today);
  const requestedUnits = input.requestedUnits != null && input.requestedUnits > 0 ? Math.round(input.requestedUnits) : recommendedUnits;
  const code = `${a.serviceCode}${a.modifiers.length ? ` ${a.modifiers.join(" ")}` : ""}`;

  const rows = [
    { label: "Client", value: c.name },
    { label: "PMI #", value: c.pmi },
    { label: "Waiver program", value: c.waiver || "Not recorded" },
    { label: "Service agreement #", value: a.agreementNumber },
    { label: "Service", value: `${a.serviceLabel} (${code})` },
    { label: "Current period", value: `${renewalDay(a.startDate)} to ${renewalDay(a.endDate)}` },
    { label: "Authorized units", value: unitsAndHours(a.authorizedUnits, unitMinutes) },
    { label: "Units used", value: unitsAndHours(a.unitsUsed, unitMinutes) },
    { label: "Units scheduled", value: unitsAndHours(a.scheduledUnits, unitMinutes) },
    { label: "Daily burn rate", value: dailyBurn == null ? "No units used yet" : `${dailyBurn.toLocaleString("en-US")} units per day` },
    { label: "Projected exhaustion", value: runsOutOn ? renewalDay(runsOutOn) : "Not before the end date" },
    { label: "Requested units", value: requestedUnits == null ? "To be decided" : `${unitsAndHours(requestedUnits, unitMinutes)}${recommendedUnits != null && requestedUnits === recommendedUnits ? ", actual burn rate plus 10%" : ""}` },
  ];

  const subject = `Service authorization renewal request, ${c.name}, PMI ${c.pmi}`;
  const greeting = c.caseManager ? `Hello ${c.caseManager},` : "Hello,";
  const body = [
    greeting,
    "",
    `${input.agency} is requesting a renewal of the service authorization below for ${c.name}.`,
    "",
    ...rows.map((r) => `${r.label}: ${r.value}`),
    "",
    runsOutOn
      ? `At the current rate of service the authorized units run out around ${renewalDay(runsOutOn)}, ${runsOutOn < a.endDate ? "before the agreement ends" : "at the end of the agreement"}.`
      : `The current agreement ends ${renewalDay(a.endDate)}.`,
    "Please let us know if you need anything further to process this request.",
    "",
    "Thank you,",
    input.agency,
  ].join("\n");

  return { rows, dailyBurn, runsOutOn, recommendedUnits, requestedUnits, subject, body };
}
