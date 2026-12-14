---
name: mn-dhs-245d-billing
description: >
  Minnesota DHS Chapter 245D and MHCP Home and Community-Based Services (HCBS) Waiver billing, claim scrubbing, 837P/835 EDI, and SIRS audit compliance rules. Use when building, auditing, or debugging Minnesota 245D Medicaid waiver claims (BI, CAC, CADI, DD, EW, AC), HCPCS/modifier codes (DHS-3945), Service Agreement matching, 15-minute unit rounding, FFS vs. MN MCO payer routing, EVV-to-claim readiness gates, Waystar/MN-ITS 837P submissions, or 835 denial workups.
---

# Minnesota DHS Chapter 245D & MHCP HCBS Waiver Billing

## Strict Accuracy & Skill Precedence Guardrails

- **Precedence Rule:** For all Minnesota HCBS, Chapter 245D, MHCP, MN-ITS, HHAeXchange, and MN MCO billing logic, **`mn-dhs-245d-billing` and `hhax-mn-spec` ALWAYS override `provider-denial-workup`** (especially on MN 6-month paid adjustment deadlines, `Freq 7` vs `Freq 1` denied-claim rules, payer routing, and waiver policies).
- **Never Guess `[VERIFY BEFORE GO-LIVE]` Settings:** Never hardcode, invent, or treat as confirmed any setting tagged **`[VERIFY BEFORE GO-LIVE]`**:
  - Waystar clearinghouse payer IDs (`CLAIM_PAYER_ID`, `WAYSTAR_PAYER_ID_*`)
  - Individual MN MCO companion-guide rules (`SBR09` claim filing indicator, MCO timely filing/corrected-claim/appeal day windows, MCO prior-auth vs MMIS SA rules)
  - Licensed ASC X12N `837P (005010X222A1)` TR3 edge rules or multi-location taxonomy (`PRV*BI`) mappings
  - Unpublished **Q4 2026 MN DHS EVV prepayment claim-matching criteria** (how MMIS matches 837P claim lines to HHAX `EVVMSID`s and from which effective DOS)
  Surface these items explicitly as go-live setup blockers until reconciled against the official Waystar, MCO, and DHS documents.

## Authoritative Sources
- **Statutes & Rules:** Minn. Stat. Ch. **245D** (§§ 245D.03, 245D.05, 245D.06, 245D.09, 245D.095), Ch. **245C** (NETStudy 2.0), **§ 256B.4912** Subds. 11–15 (service delivery documentation & annual fraud acknowledgment), **§ 256B.4914** (DWRS), **§ 256B.073** (EVV), **§ 256B.064** (SIRS), **§ 256S.13** (ICLS), **Minn. Rules 9505.0450** (timely filing & 6-month paid adjustment window), **Minn. Rules 9505.2190** (5-year record retention).
- **Manuals & EDI Guides:** **MHCP Provider Manual** (*Billing Policy*, *Third-Party Liability (TPL)*, and *HCBS Waiver & AC Programs*), **DHS CBSM**, **DHS-3945** (*LTSS Service Rate Limits*), and **Minnesota Uniform Companion Guide** (AUC) for `837P (005010X222A1)`.

---

## 1. Chapter 245D Service Tiers (§ 245D.03)

| Tier | Statutory Scope | Core 245D Services | Covered Waivers / Programs |
|---|---|---|---|
| **Basic Support** (§ 245D.03, Subd. 1(b)) | Assistance, supervision, and care for health & welfare; **no** training, treatment, habilitation, or rehabilitation | Respite (in-home & out-of-home), Adult Companion, Night Supervision, 24-Hour Emergency Assistance, Homemaker *(excludes cleaning-only providers or Ch. 144A-licensed agencies)*, **Individual Community Living Support (ICLS, `§ 256S.13`)**, Individualized Home Supports (IHS) **without training** | BI, CAC, CADI, DD, Elderly Waiver (EW), Alternative Care (AC) *(varies by service; verify waiver coverage in CBSM)* |
| **Intensive Support** (§ 245D.03, Subd. 1(c)) | Assistance/supervision **plus** training, treatment, habilitation, or rehabilitation | **Intervention:** Positive Support, Crisis Respite, Specialist. **In-home:** IHS **with training**, IHS **with family training**, Independent Living Skills (ILS/SILS), In-Home Family Support. **Residential:** Supported Living Services, Community Residential Setting (CRS), Integrated Community Supports (ICS). **Day/Employment:** Day Support, Prevocational, Employment Exploration / Development / Support | BI, CAC, CADI, DD *(verify waiver coverage & SA)* |

*Full HCPCS, modifier, unit type, and EVV matrix:* [`references/hcpcs-modifiers-dhs3945.md`](references/hcpcs-modifiers-dhs3945.md).

---

## 2. Payer Routing — FFS MN-ITS vs. MN MCOs & TPL

Always verify real-time recipient eligibility, health plan enrollment, and Medicare/TPL indicators in **MN-ITS** for each **Date of Service (DOS)**:

- **Disability Waiver Carve-Out → ALWAYS MN DHS / MN-ITS FFS:** Minnesota's four disability waivers (**BI, CAC, CADI, DD**) — plus **Alternative Care (AC)** — are **carved out of Managed Care (PMAP and SNBC)**. Even when a client carries a Blue Plus, HealthPartners, Medica, MOHP, or other MCO card for acute medical care, their **245D disability waiver claims MUST ALWAYS route to MN DHS (MN-ITS FFS)** using an active MMIS Service Agreement (`SA`). Never match MCO name before checking waiver carve-out.
- **Managed Care Organizations (MCOs) — Strictly Elderly Waiver (`EW`) on MSHO / MSC+:** Only seniors (`65+`) enrolled in **MSHO** or **MSC+** under the **Elderly Waiver (EW)** bill their contracted MCO (with MCO prior authorization; FFS EW still bills MN-ITS). For 245D agency software/onboarding, default only **MN DHS (MN-ITS FFS)** to `active: true` and keep all MN MCO payers opt-in (`active: false` by default) unless the agency explicitly enables EW MSHO/MSC+ MCO billing. (`[VERIFY BEFORE GO-LIVE]`: Waystar payer ID, `SBR09`, and filing/appeal cutoffs per MCO manual.)
- **Active MN Medicaid MCO Payers (2026–2027):** Blue Plus (`BCMP`), HealthPartners (`HPMP`), Medica (`MDMP`), **Medica One Health Plan (`MOHP`, active `2026-10-01`)**, Hennepin Health (`HHMP`), PrimeWest (`PWMP`), South Country Health Alliance (`SCMP`), and Itasca Medical Care (`ICMP`).
- **Terminated Payer Trap (`UCMP` → `MOHP`):** **UCare (`UCMP`)** discontinued Medicare Advantage & D-SNP (MSHO/integrated SNBC) effective `2025-12-31`, and UCare Medicaid/PMAP (`UCMP`) ends in HHAX effective **`2026-09-30`**, transitioning to **Medica One Health Plan (`MOHP`)** effective **`2026-10-01`**. Hard-flag any funding source still routing to UCare on DOS `>= 2026-10-01` and re-verify active plan coverage in MN-ITS.
- **TPL / Medicare Nuance:** Under MHCP policy, Medicare and private insurance (TPL) are primary when they cover the service billed. However, HCBS waiver-only services (not covered by Medicare/commercial plans) follow MHCP HCBS waiver billing rules; verify MHCP Eligibility & TPL status rather than assuming blanket commercial billing. FSAs and HSAs are **not** TPL; **HRAs are TPL**.

---

## 3. Time, Units, Date of Service & Remote Support Rules

- **15-Minute Unit Rounding (MHCP Midpoint / 8-Minute Rule):** Accumulate direct client-facing minutes per service line on the Date of Service and convert using `minutes < 8 ? 0 : Math.floor((minutes + 7) / 15)`:
  - `0–7 min = 0 units` *(do not bill)*
  - `8–22 min = 1 unit`
  - `23–37 min = 2 units`
  - `38–52 min = 3 units`
  - `53–67 min = 4 units` *(continue +15m bands)*
- **One Claim Line per Date of Service:** For 15-minute HCBS waiver and AC codes, bill **each Date of Service on its own separate `2400` service line** (`DTP*472*D8*YYYYMMDD`). Do **not** collapse multiple dates into a date span (`RD8`).
- **Direct vs. Indirect Time:** Direct waiver codes require active client-facing delivery, supervision, cueing, or training (physically present or live two-way remote communication). General administrative overhead is built into DWRS framework rates (`§ 256B.4914`) and is **not** separately billable unless explicitly permitted by service policy.
- **Remote Support (`U4` / `U5`):** Remote support is a delivery method on authorized framework services (e.g., `H2014 UC U3 U4`, `S5135 UC U4`, `S5125 UC U4`, `H2015 U4`, and `S5135 U5` Adult Companion remote), delivered via live two-way communication and governed by CSSP/SA limits.

---

## 4. Six-Point Pre-Submission Claim Scrubbing Gates

1. **Signatures & Note Completion:** Caregiver signature is required under **Minn. Stat. § 256B.4912, Subd. 12**. Agency policy may also hold billing for missing client co-signature, returned/unresubmitted notes, or unconfirmed manual evidence *(MN DHS clarified client signature is not one of the 6 federal EVV elements, so agency co-sign holds are agency-policy gates, not federal EVV rejections)*.
2. **21st Century Cures / MN DHS EVV (`§ 256B.073`):** Required for DHS-listed in-home services via **HHAeXchange** (see `references/hcpcs-modifiers-dhs3945.md` and `hhax-mn-spec`).
   - **Thresholds:** **50%** real-time electronic compliance (`2026-01-01`), **80%** real-time (`2026-07-01`), **100%** of in-scope visits (including manual/edited) submitted by the **14th of the following month**.
   - **Prepayment Validation `[VERIFY BEFORE GO-LIVE]`:** DHS announced prepayment EVV validation for **Q4 2026** ("no accepted HHAX record, no payment"); exact claim-to-visit matching criteria are unpublished — confirm when published before turning prepayment EVV holds into unverified hard blocks.
   - **Live-In Caregivers (CBSM):** Exempt from **real-time** clock-in/out, **NOT exempt from EVV data entry** — must log all 6 federal data elements **at least once per day**, and the agency must collect/verify proof of shared residence **annually** (MN ID/DL, lease, tax statement, or 2 consecutive months of utility bills).
3. **MMIS Service Agreement (`SA`) & Coverage:** Active primary coverage on DOS, `SBR02 = 18` (client is subscriber), active SA, `DOS` within `[startDate, endDate]`, exact `HCPCS + modifiers` set match against SA (serialized in DHS order on 837P), and chronological cumulative unit burn (`billed + reserved + earlier unbilled + current <= authorizedUnits`).
4. **Coding, POS & Member Identifiers:** Valid **8-digit numeric PMI**, valid ICD-10-CM diagnosis (`HI*ABK`, dots stripped), complete address (`N3`/`N4`), expected POS (`12` Home or `99` Community), and strict ratio-modifier parity (`UN` 1:2, `UP` 1:3, `UQ` 1:4, `UR` 1:5, `US` 1:6+ allowed **only** on shared care; never on `1:1`).
5. **Overlap & Impossible-Day Integrity:** One caregiver cannot overlap minutes across two clients unless **both** visits are shared care with ratio modifiers; one client cannot have overlapping notes for the same `HCPCS`; caregiver daily hours `> 16 h` warn and `> 24 h` hard-block.
6. **Rendering ID & Staff Qualifications (`§ 245D.09` / Ch. 245C):**
   - **Standard 245D Agency Waiver Services** (IHS, Homemaker, Respite, Night Supervision, ICLS, Adult Companion, Day/Employment, etc.): Agencies bill under the **organization's NPI/UMPI** (`2010AA NM1*85*2` / `2010BB REF*G2`), **NOT** under individual caregivers. **Omit Loop `2420A`/`2310B` (`NM1*82`)** and do **not** block or warn for missing caregiver NPI/UMPI on standard 245D agency waiver claims. **Never** place the organization in Loop `2310D`/`2420D` (`NM1*DQ` Supervising Provider) — X12 `005010X222A1` only allows `NM102 = 1` (Person).
   - **Individual-Worker Programs Requiring `2420A`/`2310B` (`NM1*82*1`):** Only require/emit individual caregiver UMPI/NPI for programs mandating individual worker enrollment — **PCA/CFSS (`T1019`)**, **EIDBI**, and **NEMT** drivers.
   - **Internal Staff Compliance (Hard Audit Gate):** Caregivers are tracked internally on the service note, HHAeXchange EVV, NETStudy 2.0, and `§ 256B.4912` records. Require a clear **NETStudy 2.0** background study (Ch. 245C) **before** any direct contact on DOS, plus current **§ 245D.09, Subd. 5 annual training** covering statutory Subd. 4 topics (clauses 3–11) and competency *(245D specifies required **topics**, not a flat 12- or 24-hour general annual quota; specialized overlays such as Positive Supports carry their own hour rules)*.

---

## 5. Timely Filing, Adjustments & Denial Triage (`Minn. Rules 9505.0450`)

- **MHCP FFS Deadlines (`Minn. Rules 9505.0450`):**
  - **Initial Claim:** Must be received within **12 months** of Date of Service (narrow Subpart 4 exceptions such as Medicare/court delays require action within 6 months of resolution).
  - **Paid Claim Adjustment / Replacement:** Must be submitted within **6 months of the payment date**.
  - **MCO Deadlines `[VERIFY BEFORE GO-LIVE]`:** MCO initial filing, corrected-claim, and appeal windows are typically shorter — verify each MCO's provider manual (never assume a blanket window).
- **3-Way Claim Resubmission Rules (`CLM05-3`):**
  1. **Front-End Rejected (`999` / `277CA`):** Never adjudicated (no payer TCN) → **MUST** fix and submit as **`Freq 1`** (Original).
  2. **Adjudicated Denied (`835` `CLP02 = 4`):** MHCP permits `Freq 7` (+ `REF*F8` original TCN), **but DHS warns replacing denied claims can cause processing delays of up to 90 days**. DHS recommends fixing/copying and submitting as a **new claim (`Freq 1`)** instead.
  3. **Paid or `$0`-Paid / Partially Paid:** **MUST** submit **`Freq 7`** (Replacement) or **`Freq 8`** (Void) + **`2300 REF*F8`** (original 17-digit TCN from `835 CLP07`) **within 6 months of the payment date**. Never re-submit an already-paid claim as `Freq 1` (`CO-18` duplicate denial).

*Full 837P/835 loops & MN CARC/RARC playbook:* [`references/x12-837p-835-mn-companion.md`](references/x12-837p-835-mn-companion.md).

---

## 6. SIRS Audits, Reference Files & Companion Skills

MN DHS OIG **SIRS** (`§ 256B.064`) enforces **"No Documentation, No Pay"** via 3-way reconciliation across **837P claims, HHAX EVV logs, payroll/timesheets, `§ 256B.4912` daily notes, and `§ 245D.09`/245C personnel files**, with **5-year retention** (`Minn. Rules 9505.2190`).

### Reference Files in This Skill
- [`references/hcpcs-modifiers-dhs3945.md`](references/hcpcs-modifiers-dhs3945.md) — DHS-3945 HCPCS + modifiers (including Remote IHS & April 1, 2026 Night Supervision `U1`/`U2`/`UN`), unit rounding, POS.
- [`references/x12-837p-835-mn-companion.md`](references/x12-837p-835-mn-companion.md) — MN AUC `837P` loops, `[VERIFY BEFORE GO-LIVE]` checklist, `999`/`277CA`/`835` flow, and MN CARC/RARC denial playbook.
- [`references/sirs-245d-audit-compliance.md`](references/sirs-245d-audit-compliance.md) — Exact `§ 256B.4912` Subd. 12 note elements (`a.m.`/`p.m.`, English/legible), verbatim annual fraud attestation, live-in EVV daily logging + annual address proof, 245D.09 training, 5-year retention, and SIRS/EVV escalation.

### Companion Skills in This Pack (Subject to Precedence Rule Above)
- **`hhax-mn-spec`** — HHAeXchange v2 API payloads, caregiver/visit rules, reason/action codes, and Phase 1 certification scenarios.
- **`provider-denial-workup`** — 835 denial appeal drafting and workflow structure *(subordinate to `mn-dhs-245d-billing` on MN timelines, `Freq 7` vs `1` rules, and waiver policy)*.
