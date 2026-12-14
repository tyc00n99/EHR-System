/**
 * The pure parts of the DHS audit packet (Dec 14, 2026): a caregiver's credentials read on the
 * dates they served, and the words the verification table prints. No database, no PDF library.
 * No middots anywhere: separators are commas.
 */

export interface PacketCredential { type: string; completedOn: string; expiresOn: string | null }

export interface CredentialLine {
  label: string;
  /** The date that counts, as the record shows it; null when nothing is on file. */
  onFile: string | null;
  status: "ok" | "gap" | "not_needed";
  detail: string;
}

const addYear = (iso: string) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCFullYear(d.getUTCFullYear() + 1); return d.toISOString().slice(0, 10); };

function verdict(label: string, onFile: string | null, dates: string[], ok: (d: string) => boolean, emptyDetail = "No dates of service need it"): CredentialLine {
  if (!dates.length) return { label, onFile, status: "not_needed", detail: emptyDetail };
  const bad = dates.filter((d) => !ok(d));
  if (!bad.length) return { label, onFile, status: "ok", detail: dates.length === 1 ? "Valid on the date of service" : `Valid on all ${dates.length} dates of service` };
  return { label, onFile, status: "gap", detail: `Not valid on ${bad.length} of ${dates.length} dates of service, first ${bad[0]}` };
}

/**
 * The credential snapshot for one caregiver: NetStudy 2.0 clearance, 245D orientation, annual
 * training, medication administration (only on dates whose shift covered the client's scheduled
 * doses) and orientation to this client. Read on each date of service, not today.
 */
export function credentialSnapshot(input: { dates: string[]; medDates: string[]; credentials: PacketCredential[]; hireDate: string; clientOrientedOn: string | null }): CredentialLine[] {
  const dates = [...new Set(input.dates)].sort();
  const medDates = [...new Set(input.medDates)].sort();
  const of = (t: string) => input.credentials.filter((c) => c.type === t).sort((a, b) => a.completedOn.localeCompare(b.completedOn));
  const last = dates.at(-1) ?? "9999-12-31";

  const netstudy = of("background_study_results")[0]?.completedOn ?? null;
  const orientation = of("orientation")[0]?.completedOn ?? null;
  const training = of("annual_training");
  const trainingOn = (d: string) => training.filter((c) => c.completedOn <= d).at(-1)?.completedOn ?? null;
  const meds = of("medication_admin");
  const medOn = (d: string) => meds.filter((c) => c.completedOn <= d && (!c.expiresOn || c.expiresOn >= d)).at(-1) ?? null;

  return [
    verdict("NetStudy 2.0 clearance", netstudy, dates, (d) => Boolean(netstudy && netstudy <= d)),
    verdict("245D orientation", orientation, dates, (d) => Boolean(orientation && orientation <= d)),
    verdict("Annual training", trainingOn(last), dates, (d) => addYear(trainingOn(d) ?? input.hireDate) >= d),
    verdict("Medication administration", (medOn(medDates.at(-1) ?? last) ?? meds.at(-1))?.completedOn ?? null, medDates, (d) => Boolean(medOn(d)), "No shift covered scheduled medications"),
    verdict("Orientation to this client", input.clientOrientedOn, dates, (d) => Boolean(input.clientOrientedOn && input.clientOrientedOn <= d)),
  ];
}

const EVV_METHOD: Record<string, string> = { mobile: "Mobile GPS", ivr: "IVR", fob: "FOB", live_in: "Live-in", manual: "Manual", imported: "Imported", other: "Other" };
export const evvMethodLabel = (m: string | null | undefined) => (m ? EVV_METHOD[m] ?? m : "No EVV record");

const SUBMISSION: Record<string, string> = {
  queued: "Queued", transmitting: "Sending", submitted: "Submitted", accepted: "Accepted", accepted_with_warning: "Accepted with warning", rejected: "Rejected",
  retry_scheduled: "Retrying", correction_required: "Correction needed", resubmitted: "Resubmitted", permanently_failed: "Failed", blocked: "Not sent",
};
export const submissionLabel = (s: string | null | undefined) => (s ? SUBMISSION[s] ?? s : "Not sent");

/** "0.1 mi from home", "Protected address", or a dash when nothing was measured. */
export function distanceLabel(meters: number | null | undefined, state: string | null | undefined): string {
  if (state === "protected_address") return "Protected address";
  if (meters == null) return "None";
  const miles = meters / 1609.344;
  return `${miles < 0.1 ? miles.toFixed(2) : miles.toFixed(1)} mi from home`;
}

