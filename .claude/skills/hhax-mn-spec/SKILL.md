---
name: hhax-mn-spec
description: >
  Minnesota DHS Electronic Visit Verification (EVV) Data Aggregator API Specification (v2 + Phase 1 Certification Guide v1.4) for HHAeXchange (HHAX). Reference when maintaining, testing, or debugging EVVora's Minnesota HHAeXchange integration.
---

# Minnesota DHS EVV — HHAeXchange v2 API Reference

## Environments & Auth
- **QA / Implementation Host:** `https://implementation.hhaexchange.com`
- **Production Host:** `https://cloud.hhaexchange.com`
- **OAuth2 Token:** `POST /identity/connect/token` (`application/x-www-form-urlencoded`, `grant_type=client_credentials`, `scope=write:aggregator`, 30-min token lifetime, 5 req/sec rate limit).
- **Endpoints (`v2`):**
  - `POST /api/v2/caregivers` (synchronous `200`, upserts caregiver — MUST exist before their visits)
  - `POST /api/v2/visits` (async `202`, batch `<= 100` visits)
  - `PUT /api/v2/visits/{evvmsid}` (async `202`)
  - `DELETE /api/v2/visits/{evvmsid}` (async `202`)
  - `GET /api/v2/visits/transactions/{transactionId}` (`200` + `EVVMSID` & status; `204` = pending)
- **Compliance Deadlines (`MN Stat. § 256B.073`):** `80%` real-time electronic verification minimum threshold (July 1, 2026+); `100%` of in-scope visits (including manual/edited) submitted to HHAeXchange by the 14th of the following month. Client signature is NOT one of the 6 EVV compliance elements.

## Caregiver Rules (`Caregiver Data Structure`)
- `qualifier`: `"ExternalID"` (`externalID` max 20 chars)
- `ssn`: Literal `"999999999"` (never transmit real SSNs)
- `professionalLicenseNumber`: MN UMPI (`"999999999999"` default for self-directed without UMPI)
- `type`: `"Both"` (reduces visit skill-type rejections)
- `hireDate`: Default `"1900-01-02"` in production (`"2020-10-01"` / `"2020-10-07"` for Phase 1 QA Tests `2-001` / `3-001`)
- `gender`: `"Male" | "Female" | "Other"`
- **Blank-field trap:** Sending empty `email`, `phoneNumber`, or `stateRegistrationID` deletes the stored value in HHAX — omit when empty.

## EVV Visit Rules (`VisitV2`)
- `office`: `qualifier: "FederalTaxID"` (`providerTaxID` 9 digits; `"NPI"` or `"UMPI"` for multi-office/auto-placement)
- `member`: `qualifier: "MedicaidID"`, `identifier`: PMI (`admissionId` + `dateOfBirth` supported in `MemberV2`)
- `residingCaregiver`: `"Yes" | "No"` (live-in exemption)
- `timezone`: `"US/Central"`, while **all DateTimes are UTC (`YYYY-MM-DDThh:mm`)**
- `evv.clockIn` / `evv.clockOut`: camelCase `locationType` (`"Home" | "Community"`), `callType` (`"Mobile" | "Telephony" | "FOB"`), `callLatitude`/`callLongitude` (6 decimals), `serviceAddress`, `performedTasks` (`320–325` for `MIWS`), `refusedTasks`.
- `scheduleStartTime` / `scheduleEndTime`: required; MN permits copying actual visit start/end times for unscheduled shifts.
- `editVisit`: `{ edited: true, reasonCode (200–222), actionCode (101–126), notes }`
- `missedVisit`: `{ missed: true, reasonCode (600–609), actionCode (501–506), notes }` (never include clock data on missed visits)

## Active MN Payers & Waiver (`MIWS`) Procedure Codes
- **QA Payer:** `MNCS` (Tax ID `874696482`, 5 synthetic patients `911111111`–`955555555`)
- **Production Payers:** `MIWS` (Waiver FFS), `MICS` (CFSS/PCA FFS), `MINN` (FMS FFS), `MIHH` (Home Health FFS); MCOs `BCMP` (Blue Plus), `HPMP` (HealthPartners), `HHMP` (Hennepin Health), `ICMP` (Itasca Medical Care), `MDMP` (Medica), `MOHP` (Medica One Health Plan, active `10/01/2026`), `PWMP` (PrimeWest), `SCMP` (South Country Health Alliance). (`UCMP` = UCare MN, terminated `09/30/2026`; transitioning Medicaid/PMAP members moved to `MOHP` effective `10/01/2026`.)
- **MIWS Codes (`code:modifiers`):** `S5135:UC` (IHS w/o training), `S5135:UC:UN` (1:2), `H2014:UC:U3` & `H0043:UC:U3` (IHS w/ training), `H2014:UC:UN:U3` (1:2), `S5125:UC` (IHS family training), `S5135:UA` (Night Supervision), `S5130:TG` (Homemaker w/ personal cares), `S5150` / `S5151` (Respite), `H2015:U3` (ICLS), `T1005` / `T1005:TG` / `S9125` (Crisis Respite).
- **MIWS Duties (`performedTasks`):** `320` Crisis respite, `321` Homemaker w/ cares, `322` ICLS, `323` Night Supervision, `324` IHS w/ training, `325` IHS w/o training.

## Phase 1 Certification Gate (10 Scenarios, v1.4)
1. `1-001`: Authenticate (`scope: write:aggregator`, `grant_type: client_credentials`) -> `200`
2. `2-001`: Create Caregiver (`type: "Both"`, `hireDate: "2020-10-01"`) -> `200` + Transaction ID
3. `3-001`: Update Caregiver (`hireDate: "2020-10-07"`) -> `200` + Transaction ID
4. `4-001` & `4-002`: Batch 5 Visits (Clock-In + Clock-Out) -> `202` + Transaction ID -> `GET /transactions/{id}` -> `200` + `EVVMSID`
5. `5-001` & `5-002`: Single Visit (Clock-In) -> `202` -> poll -> `200` + `EVVMSID`
6. `6-001`: Create Missed Visit (`missed: true`, `reasonCode`, `actionCode`) -> `202`
7. `7-001`: Edit Confirmed Visit (using `EVVMSID` from `5-002`, `edited: true`, `reasonCode`, `actionCode`) -> `202`
8. `8-001`: Delete Existing Visit (using `EVVMSID` from `5-002`) -> `202`
9. `9-001`: Rerun `2-001` missing `providerTaxId` -> `400` + Transaction ID
10. `10-001`: Rerun `2-001` with `hireDate` as `DD-MM-YYYY` -> `400` + Transaction ID
