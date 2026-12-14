/**
 * A payer profile: the payer-specific mapping, validation and routing rules for a claim, kept in
 * code so every change is reviewed and versioned. A claim version records the profile key and
 * version it was built with, so an old claim can always be explained by the rules in force then.
 */
export interface PayerProfile {
  key: string;
  /** Bumped on any rule change. Old versions stay importable so old claims can be rebuilt. */
  version: string;
  name: string;
  /** What the billing screen calls the payer: "MN-ITS", "UCare". */
  short: string;
  /**
   * Days after the remittance date to send a corrected claim or appeal. Shown as the "Appeal
   * cutoff" on a denial. UNVERIFIED for every payer until checked against its provider manual.
   */
  appealWindowDays: number;
  /** The env var holding Waystar's payer ID for this payer, when the payers row has none. */
  waystarPayerIdEnv: string;
  kind: "medicaid_ffs" | "mco" | "other";
  /** False until the rules are checked against the payer's companion guide. */
  verified: boolean;
  sources: string[];
  /** SBR09 claim filing indicator. */
  claimFilingIndicator: string;
  /** Where the subscriber member ID comes from. */
  memberIdSource: "pmi" | "coverage";
  /** True when the payer's members are always their own subscriber (no 2000C patient loop). */
  subscriberMustBePatient: boolean;
  billingProviderSecondaryId: { loop: "2010BB"; qualifier: "G2"; value: "umpi" } | null;
  includePriorAuthorization: boolean;
  maxDiagnosisPointers: number;
  /** CLM05-3 values this payer accepts: 1 original, 7 replacement, 8 void. */
  frequencyCodes: ("1" | "7" | "8")[];
  /**
   * What a missing or unaccepted EVV aggregator record does to a note on this payer: hold it,
   * flag it, or ignore it. DHS announced prepayment validation ("no HHAX record, no payment")
   * for Q4 2026; until its match rules are published this stays a warning.
   */
  evvAggregatorRecord: "block" | "warn" | "off";
  /**
   * The last date of service this payer covers, when its Minnesota contract has ended (UCare's MA
   * and waiver contracts ended 09/30/2026). A later date of service is held: the member moved plans.
   */
  lastDateOfService?: string;
  /** Questions that must be answered before `verified` can become true. */
  openQuestions: string[];
}
