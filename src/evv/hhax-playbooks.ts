/**
 * Plain-English fix playbooks for HHAeXchange rejections (Dec 14, 2026). Client-safe: no database,
 * no adapter, no secrets. One entry per Appendix E (caregiver) or Appendix F (visit) code that the
 * MN adapter validates locally or HHAX is known to return, each with the one action that clears it.
 *
 * The playbook only chooses what to offer. Every fix is a server action that re-checks permission,
 * writes through `audited`, and resubmits through the ordinary queue, so nothing here can mark a
 * visit accepted.
 */

export type HhaxFixKind =
  | "sync_caregiver_and_retry"
  | "inline_staff_umpi"
  | "sync_agreement_code_retry"
  | "inline_client_address"
  | "confirm_dhs_edit_codes"
  | "open_evv_settings"
  | "open_client_record"
  | "retry_transient";

/** Caregiver fields the inline staff fix can show. */
export type StaffFixField = "umpi" | "dob" | "firstName" | "lastName" | "state" | "zip";

export interface HhaxFixPlaybook {
  code: string;
  /** Plain English, four to seven words. */
  title: string;
  /** One sentence, no jargon. */
  explanation: string;
  fixKind: HhaxFixKind;
  ctaLabel: string;
  settingsHref?: string;
  /** For `inline_staff_umpi`: which caregiver fields to show. */
  fields?: StaffFixField[];
}

/** Every Appendix E/F code in a response body, error string or list, in the order they appear. */
export function hhaxCodesIn(body: unknown): string[] {
  const text = typeof body === "string" ? body : JSON.stringify(body ?? "");
  return [...new Set(text.match(/\b10[12]\d{3}\b/g) ?? [])];
}

const SETTINGS = "/settings?tab=evv";
const SYNC = "Sync caregiver & retry visit";
const RETRY = "Retry now";
const FIX_STAFF = "Save caregiver & retry";
const FIX_ADDRESS = "Save address & retry";
const SYNC_CODE = "Match agreement & retry";
const CODES = "Confirm DHS codes below";
const OPEN_SETTINGS = "Open EVV settings";

type Entry = Omit<HhaxFixPlaybook, "code">;

const caregiverMissing: Entry = { title: "Caregiver not on file in HHAeXchange", explanation: "HHAeXchange has no record of this caregiver yet, so the visit cannot attach to them.", fixKind: "sync_caregiver_and_retry", ctaLabel: SYNC };
const staffField = (title: string, explanation: string, fields: StaffFixField[]): Entry => ({ title, explanation, fixKind: "inline_staff_umpi", ctaLabel: FIX_STAFF, fields });
const address = (title: string, explanation: string): Entry => ({ title, explanation, fixKind: "inline_client_address", ctaLabel: FIX_ADDRESS });
const codes = (title: string, explanation: string): Entry => ({ title, explanation, fixKind: "confirm_dhs_edit_codes", ctaLabel: CODES });
const settings = (title: string, explanation: string): Entry => ({ title, explanation, fixKind: "open_evv_settings", ctaLabel: OPEN_SETTINGS, settingsHref: SETTINGS });
const transient: Entry = { title: "HHAeXchange had a temporary problem", explanation: "HHAeXchange could not process the visit right then, and nothing in the visit needs to change.", fixKind: "retry_transient", ctaLabel: RETRY };

export const PLAYBOOKS: Record<string, Entry> = {
  // Setup: the agency's own EVV configuration.
  "101001": settings("Agency is not set up in HHAeXchange", "HHAeXchange does not recognise the agency sending this visit; check the provider details in EVV settings."),
  "101002": settings("Agency tax ID not recognised", "The federal tax ID sent with the visit does not match an agency HHAeXchange knows."),
  "101003": settings("Agency is inactive in HHAeXchange", "HHAeXchange shows the agency as inactive, so it refuses new visits until that is fixed."),
  "101004": settings("Agency tax ID is incomplete", "The federal tax ID on file must be exactly nine digits."),
  "101005": settings("Office identifier is missing", "The office identifier HHAeXchange uses for the agency is blank in EVV settings."),
  "101006": settings("Office identifier not recognised", "HHAeXchange cannot match the office identifier in EVV settings to an office."),
  "101007": settings("Office identifier not recognised", "HHAeXchange cannot match the office identifier in EVV settings to an office."),
  "101008": settings("Office is inactive in HHAeXchange", "HHAeXchange shows this office as inactive, so it refuses visits sent under it."),
  "101009": settings("Office identifier type is wrong", "The kind of office identifier chosen in EVV settings does not match what HHAeXchange holds."),
  "101025": settings("Payer has no HHAeXchange ID", "The payer on this visit needs its HHAeXchange payer ID; Waiver Services fee-for-service is MIWS."),
  "101026": settings("Payer ID not recognised", "HHAeXchange does not recognise the payer ID set for this payer in EVV settings."),
  "101027": settings("Payer is inactive in HHAeXchange", "HHAeXchange shows this payer as inactive for the agency."),
  "101028": settings("Payer not linked to the agency", "HHAeXchange has not linked this payer to the agency yet."),

  // The client.
  "101010": { title: "Client's PMI is missing or unknown", explanation: "HHAeXchange cannot find a member with this client's PMI, so check the PMI on the client record.", fixKind: "open_client_record", ctaLabel: "Open client record" },

  // The visit's identity and the caregiver it belongs to.
  "101030": caregiverMissing,
  "101031": { ...caregiverMissing, title: "HHAeXchange cannot find this visit", explanation: "HHAeXchange has no visit with this ID, most often because the caregiver record never reached it on the first send." },
  "101032": caregiverMissing,
  "101033": caregiverMissing,
  "102029": { ...caregiverMissing, title: "Caregiver ID not accepted", explanation: "HHAeXchange did not accept the caregiver's ID, so the record needs to be sent again." },

  // The service code.
  "101035": { title: "Service code not on payer's list", explanation: "The service code and modifiers on this visit are not on HHAeXchange's list for this payer; match them to the client's active service agreement.", fixKind: "sync_agreement_code_retry", ctaLabel: SYNC_CODE },
  "101039": { title: "Modifiers don't match the agreement", explanation: "HHAeXchange accepts up to four two-letter modifiers, and these do not match the client's service agreement.", fixKind: "sync_agreement_code_retry", ctaLabel: SYNC_CODE },

  // The visit times and how they were captured.
  "101044": codes("Visit runs longer than 24 hours", "HHAeXchange refuses a visit longer than a day, so correct the clock-out time with a DHS reason."),
  "101047": codes("Visit start is in the future", "The clock-in time is later than now, so correct it with a DHS reason."),
  "101049": codes("Visit end is in the future", "The clock-out time is later than now, so correct it with a DHS reason."),
  "101050": codes("Visit ends before it starts", "The clock-out time is earlier than the clock-in time, so correct one of them with a DHS reason."),
  "101053": codes("Clock-out has no matching clock-in", "HHAeXchange needs a clock-in for every clock-out, so confirm the visit by hand with a DHS reason."),
  "101057": codes("Phone sent no GPS location", "The caregiver's phone did not record a location, so confirm the visit with DHS reason 208 or 209."),
  "101078": codes("Manual visit needs DHS reason", "A visit confirmed by hand must carry a DHS Appendix B reason and action code."),
  "101079": codes("DHS reason code not accepted", "The reason code is not one of the DHS Appendix B edit reasons, so choose one from the list."),
  "101082": codes("DHS action code not accepted", "The action code is not one of the DHS Appendix B edit actions, so choose one from the list."),

  // The client's service address.
  "101064": address("Client's street address is missing", "HHAeXchange needs the street address where the visit happened."),
  "101065": address("Client's city is missing", "HHAeXchange needs the city where the visit happened."),
  "101066": address("Client's state is missing", "HHAeXchange needs the two-letter state where the visit happened."),
  "101067": address("Client's ZIP code is incomplete", "HHAeXchange needs a five or nine digit ZIP code for the visit address."),

  // The caregiver record.
  "102010": staffField("Caregiver's date of birth is missing", "HHAeXchange needs the caregiver's date of birth before it accepts their visits.", ["dob", "umpi"]),
  "102012": staffField("Caregiver's last name is missing", "HHAeXchange needs the caregiver's last name before it accepts their visits.", ["lastName", "firstName"]),
  "102013": staffField("Caregiver's first name is missing", "HHAeXchange needs the caregiver's first name before it accepts their visits.", ["firstName", "lastName"]),
  "102023": staffField("Caregiver's home state is missing", "HHAeXchange needs the two-letter state on the caregiver's home address.", ["state", "zip"]),
  "102025": staffField("Caregiver's ZIP code is incomplete", "HHAeXchange needs a five or nine digit ZIP code on the caregiver's home address.", ["zip", "state"]),

  // Temporary problems on HHAeXchange's side.
  "101999": transient,
  "102999": transient,
};

/** HTTP statuses that mean try again later, when no Appendix code came back. */
const TRANSIENT_STATUS = /^(0|408|429|5\d\d)$/;

/**
 * The fix for a rejection: the vendor code when there is one, otherwise the first known Appendix
 * code in the message or the extra codes. A bare 408, 429 or 5xx is a retry. Unknown: null.
 */
export function playbookForRejection(input: { vendorCode?: string | null; message?: string | null; codes?: string[] }): HhaxFixPlaybook | null {
  const candidates = [input.vendorCode?.trim() ?? "", ...hhaxCodesIn(input.message ?? ""), ...(input.codes ?? [])].filter(Boolean);
  for (const code of candidates) {
    const entry = PLAYBOOKS[code];
    if (entry) return { code, ...entry, ...(entry.fields ? { fields: [...entry.fields] } : {}) };
  }
  const status = input.vendorCode?.trim() ?? "";
  if (TRANSIENT_STATUS.test(status)) return { code: status, ...transient };
  if (!candidates.length && /\b(timeout|timed out|network|ECONNRESET|temporarily unavailable)\b/i.test(input.message ?? "")) return { code: "network", ...transient };
  return null;
}
