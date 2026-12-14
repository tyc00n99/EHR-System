# ASC X12 837P & 835 Reference (Minnesota AUC / MHCP / Waystar)

Standard: **ASC X12N 837P (005010X222A1)**, **Minnesota Uniform Companion Guide (AUC v18.0+)**, and MHCP / MN MCO remittance parsing (**999 / 277CA / 835**).

---

## `[VERIFY BEFORE GO-LIVE]` Checklist — Never Guess or Hardcode

Before sending live production claims through Waystar or any MN MCO, verify these items against the official clearinghouse, payer, and licensed TR3 documents — **never guess default values in code**:
1. **Waystar Clearinghouse IDs & Payer IDs:** Confirm `WAYSTAR_SUBMITTER_ID`, `WAYSTAR_RECEIVER_ID`, `CLAIM_PAYER_ID` (MN-ITS), and each MCO's `WAYSTAR_PAYER_ID_<PLAN>` (`BCMP`, `HPMP`, `MDMP`, `MOHP`, `HHMP`, `PWMP`, `SCMP`, `ICMP`) directly from Waystar's payer list.
2. **Each MCO's Provider Manual:** Confirm `SBR09` claim filing indicator (`MC` vs plan-specific), MCO timely filing cutoff, corrected-claim window, appeal window, and whether MCO Elderly Waiver claims require an MCO auth number in `2300 REF*G1` instead of an MMIS SA number.
3. **Licensed X12N 837P `005010X222A1` TR3 Edge Cases:** Reconcile `2000A PRV*BI` multi-location taxonomy codes, atypical provider `2010AA` vs `2010BB REF*G2` UMPI placement, and whether `2310B`/`2420A` rendering provider is required vs omitted when identical to billing provider on specific 245D waiver codes.
4. **Q4 2026 MN DHS EVV Prepayment Validation:** Confirm the exact DHS-published claim-to-`EVVMSID` matching criteria and effective Date of Service before enabling hard billing holds for prepayment EVV matching.

---

## 1. 837P Loop & Segment Structure for MN 245D Claims

| Loop | Segment | Key Rules for MN 245D Waiver Claims |
|---|---|---|
| **Envelope** | `ISA` / `GS` / `ST` / `BHT` | `ISA06`/`GS02` = clearinghouse submitter ID; `ISA08`/`GS03` = clearinghouse receiver ID; `ST*837*0001*005010X222A1`; `BHT*0019*00*<ControlNum>*<YYYYMMDD>*<HHMM>*CH` |
| **1000A** | `NM1*41` / `PER*IC` | Submitter legal name (`NM1*41*2`) + phone (`PER*IC*<Name>*TE*<10-digit phone>`) |
| **1000B** | `NM1*40` | Receiver name and ID (`NM1*40*2*<Receiver>*46*<ReceiverID>`) |
| **2000A** | `HL*1**20*1` (+ `PRV*BI`) | Billing provider hierarchy; include `PRV*BI*PXC*<TaxonomyCode>` when enrolled with multiple location taxonomies in MMIS/MPSE `[VERIFY BEFORE GO-LIVE]` |
| **2010AA** | `NM1*85`, `N3`, `N4`, `REF*EI` | **NPI Provider:** `NM1*85*2*<LegalName>*****XX*<10-digit NPI>`. **Atypical 245D Provider (No NPI):** `NM1*85*2*<LegalName>` (omit `XX` and ID). Always send `REF*EI*<9-digit TIN>` and service address (`N3`/`N4`). |
| **2000B** | `HL*<n>*1*22*0`, `SBR` | Subscriber = client (`SBR*P*18*******MC`); confirm `SBR09` per MCO `[VERIFY BEFORE GO-LIVE]` |
| **2010BA** | `NM1*IL`, `N3`, `N4`, `DMG` | Client **PMI** must be **8 digits**: `NM1*IL*1*<Last>*<First>****MI*<8-digit PMI>`; complete address (`N3`/`N4`) and DOB/Sex (`DMG*D8*<YYYYMMDD>*<M\|F\|U>`) |
| **2010BB** | `NM1*PR` (+ **`REF*G2`**) | Payer: `NM1*PR*2*<PayerName>*****PI*<PayerID>`. **Atypical Provider UMPI:** Send 10-char **UMPI** as `REF*G2*<UMPI>`. |
| **2300** | `CLM`, `REF*G1`, `REF*F8`, `HI` | `CLM*<PCN>*<TotalCharge>***<POS>:B:<1\|7\|8>*Y*A*Y*Y` (`PCN` <= 20 chars returns on 277CA & 835). **`REF*G1*<MMIS SA Number>`** links the Service Agreement. **`REF*F8*<Original TCN>`** is mandatory ONLY when `CLM05-3` is `7` or `8`. `HI*ABK:<PrimaryICD10NoDots>*ABF:<Secondary...>` (up to 12 codes; dots stripped). |
| **2400** | `LX`, `SV1`, `DTP*472`, `REF*6R` | **One line per Date of Service:** `SV1*HC:<HCPCS>:<Mod1>:<Mod2>...*<LineCharge>*UN*<Units>***1`. `DTP*472*D8*<YYYYMMDD>` (single date, never `RD8` span). `REF*6R*<LineItemControlNumber>`. |
| **2310B / 2420A** | `NM1*82` (+ `REF*G2`) | **Mandated individually** for **PCA/CFSS (`T1019`)**, **EIDBI**, and **NEMT** (`2420A` per line when workers differ, or `2310B` claim-level). For **standard 245D agency waiver codes**, agencies commonly bill under organizational NPI/UMPI without separate individual DSP UMPIs — `[VERIFY BEFORE GO-LIVE]` against the MHCP service manual & Waystar guide before sending or requiring `2420A` on 245D waiver lines. |

---

## 2. Clearinghouse & Remittance Pipeline (`999` → `277CA` → `835`)

1. **`999` Implementation Acknowledgment:** X12 syntax/implementation validation. Rejected `999` (`AK9 = R`) means the batch failed translation and was never submitted for adjudication.
2. **`277CA` Claim Acknowledgment:** Payer front-end acceptance/rejection (`STC` status category codes). Front-end rejected claims have **no TCN** — fix and re-submit as **`Freq 1`**.
3. **`835` Remittance Advice:**
   - `BPR`: Check/EFT total paid (`BPR02`) and paid date (`BPR16`).
   - `TRN`: EFT trace / check number (`TRN02`).
   - `CLP`: `CLP01` = our `PCN`; `CLP02` status (`1` processed primary, `2` secondary, `3` tertiary, **`4` denied**, **`22` reversal**); `CLP03` billed; `CLP04` paid; **`CLP07` = Payer Claim Control Number (TCN / ICN)** required in `REF*F8` for replacements/voids.
   - `CAS`: Adjustment group (`CO`, `PR`, `OA`, `PI`) + CARC reason code + dollar amount (up to 6 triplets).
   - `LQ*HE` / `MOA` / `MIA`: RARC remark codes (`N56`, `N54`, `M62`, etc.).

---

## 3. MN DHS 245D Resubmission Rules & CARC/RARC Playbook

### 3-Way Resubmission Decision Matrix (`Minn. Rules 9505.0450` & MHCP Manual)
1. **Front-End Rejected (`999` / `277CA`):** No claim record exists in MMIS → fix error and send **`Freq 1`** (Original).
2. **Adjudicated Denied (`835` `CLP02 = 4`):** MHCP technically accepts `Freq 7` (+ `REF*F8`), **but DHS warns replacing denied claims can delay processing up to 90 days**. DHS advises fixing/copying and submitting as a **new `Freq 1` claim**.
3. **Adjudicated Paid / Partially Paid / `$0`-Paid:** **MUST** send **`Freq 7`** (Replacement) or **`Freq 8`** (Void) with **`2300 REF*F8`** = original `TCN` (`CLP07`) **within 6 months of the payment date** (`Minn. Rules 9505.0450`). Never re-send a paid claim as `Freq 1` (denies as `CO-18`).

| Code | Short Meaning | Posture | Field to Fix | Action in MN 245D / MHCP |
|---|---|---|---|---|
| **CARC `4`** | Modifier inconsistent with procedure | `CORRECT_RESUBMIT` | `modifier` | Align `SV1` modifiers with active MMIS SA line & DHS-3945; check `UN` ratio or `UC`/`U3`/`U4`/`TF`/`TG` |
| **CARC `5`** | Place of service inconsistent | `CORRECT_RESUBMIT` | `pos` | Verify POS (`12` Home vs `99` Community) matches service definition |
| **CARC `16`** | Missing/invalid claim information | `CORRECT_RESUBMIT` | *(per RARC)* | Inspect `LQ*HE` RARC (`M62`, `N290`, `N54`, etc.), fix named segment, resubmit |
| **CARC `18`** | Exact duplicate claim/service | `NO_ACTION` | — | Payer already holds/adjudicated this claim. Never resend paid claims as `Freq 1`. |
| **CARC `29`** | Timely filing limit expired | `APPEAL` | — | Check `12-mo` initial / `6-mo` paid-adjustment rule (`9505.0450`) or MCO cutoff; appeal with `277CA` acceptance proof |
| **CARC `31`** | Patient not identified as member | `CORRECT_RESUBMIT` | `member` | Verify 8-digit PMI, spelling, DOB, and active MA eligibility on DOS in MN-ITS |
| **CARC `45`** | Charge exceeds fee schedule | `NO_ACTION` | — | Contractual write-down to DWRS/MHCP allowed rate; do not resubmit |
| **CARC `50`** | Not medically necessary | `APPEAL` | — | Appeal with approved CSSP / CSSP Addendum + signed `§ 256B.4912` service notes |
| **CARC `96`** | Non-covered charge(s) | `APPEAL` | — | Confirm waiver program covers HCPCS on DOS; check MCO vs FFS routing |
| **CARC `97`** | Included in another service/bundling | `APPEAL` | — | Verify timestamps; appeal only if distinct non-overlapping delivery |
| **CARC `109`** | Claim not covered by this payer | `CORRECT_RESUBMIT` | `member` | Re-check MN-ITS for FFS vs MCO plan — including **UCare (`UCMP`) → Medica One Health Plan (`MOHP`)** transition effective `2026-10-01` — and bill active payer |
| **CARC `119`** | Benefit maximum reached | `APPEAL` | — | Request county/lead-agency SA unit addendum before appealing or rebilling |
| **CARC `125`** | Submission/billing error | `CORRECT_RESUBMIT` | *(per RARC)* | Fix segment named by paired RARC and resubmit |
| **CARC `151`** | Units exceed what is supported | `CORRECT_RESUBMIT` | `units` | Verify 15-min rounding (`0–7=0`, `8–22=1`) and remaining SA balance; resubmit |
| **CARC `170`** | Not payable to this provider type | `APPEAL` | `rendering` | Verify MPSE/MHCP enrollment, 245D license tier, taxonomy (`PRV*BI`), and NPI/UMPI |
| **CARC `197`** | Precertification / authorization absent | `CORRECT_RESUBMIT` | `agreement` | Fix `2300 REF*G1` SA number (or obtain lead-agency SA) and resubmit |
| **CARC `198`** | Authorization exceeded | `CORRECT_RESUBMIT` | `units` | Reduce units to remaining SA balance or request SA addendum from case manager |
| **CARC `204`** | Service not covered under plan | `APPEAL` | — | Verify waiver vs state plan coverage and MCO benefit table |
| **CARC `252`** | Documentation/attachment required | `APPEAL` | — | Submit signed daily note (`§ 256B.4912`), CSSP pages, and EVV record |

### Common MN 245D RARCs (`LQ*HE`)
- **`N56` / `N54` / `M62`:** SA number missing/invalid or procedure+modifiers mismatch SA line → fix `agreement` / `HCPCS` / `modifiers`.
- **`N290`:** Missing or invalid rendering/billing provider ID (`2420A`, `2310B`, or `2010BB REF*G2`) → check NPI/UMPI.
- **`N362`:** Units exceed SA maximum → fix `units`.
- **`M51`:** Procedure code or modifier invalid → fix `modifier` / `HCPCS`.
- **`MA130`:** Incomplete/invalid claim (unprocessable — **must** correct and resubmit; cannot appeal `MA130`).
- **`N30`:** Member ineligible on DOS → verify MN-ITS eligibility before rebilling or appealing.
