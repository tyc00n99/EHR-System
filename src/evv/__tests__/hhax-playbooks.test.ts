/**
 * HHAeXchange fix playbooks and the monthly cutoff (Dec 14, 2026): every Appendix E/F code the MN
 * adapter validates maps to a plain-English playbook, codes are found inside raw error strings, and
 * unknown codes give no playbook rather than a guess.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { closingMonthFor, cutoffMode, ordinal } from "@/evv/cutoff";
import { hhaxCodesIn, PLAYBOOKS, playbookForRejection, type HhaxFixKind } from "@/evv/hhax-playbooks";

const EXPECTED: Record<string, HhaxFixKind> = {
  "101004": "open_evv_settings", "101005": "open_evv_settings", "101025": "open_evv_settings",
  "101001": "open_evv_settings", "101002": "open_evv_settings", "101003": "open_evv_settings", "101006": "open_evv_settings",
  "101007": "open_evv_settings", "101008": "open_evv_settings", "101009": "open_evv_settings",
  "101026": "open_evv_settings", "101027": "open_evv_settings", "101028": "open_evv_settings",
  "101010": "open_client_record",
  "101030": "sync_caregiver_and_retry", "101031": "sync_caregiver_and_retry", "101032": "sync_caregiver_and_retry", "101033": "sync_caregiver_and_retry", "102029": "sync_caregiver_and_retry",
  "101035": "sync_agreement_code_retry", "101039": "sync_agreement_code_retry",
  "101044": "confirm_dhs_edit_codes", "101047": "confirm_dhs_edit_codes", "101049": "confirm_dhs_edit_codes", "101050": "confirm_dhs_edit_codes",
  "101053": "confirm_dhs_edit_codes", "101057": "confirm_dhs_edit_codes", "101078": "confirm_dhs_edit_codes", "101079": "confirm_dhs_edit_codes", "101082": "confirm_dhs_edit_codes",
  "101064": "inline_client_address", "101065": "inline_client_address", "101066": "inline_client_address", "101067": "inline_client_address",
  "102010": "inline_staff_umpi", "102012": "inline_staff_umpi", "102013": "inline_staff_umpi", "102023": "inline_staff_umpi", "102025": "inline_staff_umpi",
  "101999": "retry_transient", "102999": "retry_transient",
};

test("every mapped Appendix E/F code has the expected fix and plain copy", () => {
  for (const [code, kind] of Object.entries(EXPECTED)) {
    const p = playbookForRejection({ vendorCode: code });
    assert.ok(p, `no playbook for ${code}`);
    assert.equal(p.code, code);
    assert.equal(p.fixKind, kind, code);
    const words = p.title.split(/\s+/).length;
    assert.ok(words >= 4 && words <= 7, `${code} title has ${words} words: ${p.title}`);
    assert.ok(p.explanation.length > 20 && !p.explanation.includes("·"), code);
    assert.ok(p.ctaLabel.length > 0, code);
    if (kind === "open_evv_settings") assert.equal(p.settingsHref, "/settings?tab=evv");
    if (kind === "inline_staff_umpi") assert.ok(p.fields && p.fields.length > 0);
  }
  assert.deepEqual(Object.keys(PLAYBOOKS).sort(), Object.keys(EXPECTED).sort());
});

test("staff playbooks ask for the field HHAX named", () => {
  assert.equal(playbookForRejection({ vendorCode: "102010" })?.fields?.[0], "dob");
  assert.equal(playbookForRejection({ vendorCode: "102025" })?.fields?.[0], "zip");
  assert.equal(playbookForRejection({ vendorCode: "102012" })?.fields?.[0], "lastName");
});

test("codes are found inside raw error strings when the vendor code is missing", () => {
  assert.equal(playbookForRejection({ vendorCode: null, message: "Outbound validation failed: 101064 client service address line 1 missing, 101067 ZIP" })?.code, "101064");
  assert.equal(playbookForRejection({ message: 'Caregiver record: Caregiver record incomplete: 102010 date of birth missing' })?.fixKind, "inline_staff_umpi");
  assert.equal(playbookForRejection({ message: JSON.stringify({ errors: [{ code: "101035", message: "Procedure code not found" }] }) })?.fixKind, "sync_agreement_code_retry");
  assert.equal(playbookForRejection({ codes: ["101057"] })?.code, "101057");
  assert.deepEqual(hhaxCodesIn("101057 and 101057 then 102025; not 1010570 or 9101057"), ["101057", "102025"]);
});

test("an unknown vendor code falls back to a known code in the message", () => {
  assert.equal(playbookForRejection({ vendorCode: "101088", message: "101088 date error; 101050 end before start" })?.code, "101050");
});

test("HTTP transient statuses retry; unknown codes give null", () => {
  for (const s of ["429", "500", "503", "408", "0"]) assert.equal(playbookForRejection({ vendorCode: s })?.fixKind, "retry_transient", s);
  assert.equal(playbookForRejection({ vendorCode: null, message: "Network timeout talking to HHAeXchange" })?.fixKind, "retry_transient");
  assert.equal(playbookForRejection({ vendorCode: "101088", message: "Date error" }), null);
  assert.equal(playbookForRejection({ vendorCode: "400", message: "Bad request" }), null);
  assert.equal(playbookForRejection({}), null);
  assert.equal(playbookForRejection({ vendorCode: "  ", message: "" }), null);
});

test("returned playbooks are copies, so a caller cannot change the catalog", () => {
  const p = playbookForRejection({ vendorCode: "102010" })!;
  p.fields!.push("zip");
  assert.equal(playbookForRejection({ vendorCode: "102010" })!.fields!.length, 2);
});

test("the closing month is last month until its deadline, then this month", () => {
  assert.deepEqual(closingMonthFor("2026-12-09", 14), { month: "2026-11", from: "2026-11-01", to: "2026-11-30", deadline: "2026-12-14", daysLeft: 5 });
  assert.equal(closingMonthFor("2026-12-14", 14).daysLeft, 0);
  assert.deepEqual(closingMonthFor("2026-12-15", 14), { month: "2026-12", from: "2026-12-01", to: "2026-12-31", deadline: "2027-01-14", daysLeft: 30 });
  assert.equal(closingMonthFor("2027-01-03", 14).month, "2026-12");
  assert.equal(closingMonthFor("2026-03-01", 14).to, "2026-02-28");
});

test("the strip warns near the cutoff, confirms a clean month, and stays quiet otherwise", () => {
  const base = { approaching: 0, daysLeft: 10, unsubmitted: 0, rejected: 0, awaitingPoll: 0, complete: 20, accepted: 20 };
  assert.equal(cutoffMode(base), "clear");
  assert.equal(cutoffMode({ ...base, daysLeft: 4, unsubmitted: 2, accepted: 18 }), "warn");
  assert.equal(cutoffMode({ ...base, daysLeft: 9, rejected: 1, accepted: 19 }), "quiet");
  assert.equal(cutoffMode({ ...base, approaching: 3, accepted: 17, unsubmitted: 3 }), "warn");
  assert.equal(cutoffMode({ ...base, awaitingPoll: 2, accepted: 18 }), "quiet");
  assert.equal(cutoffMode({ ...base, complete: 0, accepted: 0 }), "quiet");
  assert.equal(ordinal(14), "14th"); assert.equal(ordinal(1), "1st"); assert.equal(ordinal(22), "22nd"); assert.equal(ordinal(13), "13th");
});
