# MN 245D billing audit, December 14, 2026

Audited against the skills in `.claude/skills/` (`mn-dhs-245d-billing` with its three references, `hhax-mn-spec`, `provider-denial-workup`). Where they disagree, `mn-dhs-245d-billing` and `hhax-mn-spec` win. Nothing tagged **[VERIFY BEFORE GO-LIVE]** is treated as settled here. No application code was changed.

Scope: `src/lib/hcpcs.ts`, `src/lib/units.ts`, `src/evv/rules.ts`, `src/evv/dhs-codes.ts`, `src/billing/` (claims, readiness, rules, scrub, x12-837p, x12-835, carc-codes, profiles), plus open PR 145 (denial workbench) and PR 142 (authorization runway).

Severity: **High** = a claim can be wrong or a rule is broken; **Medium** = a gap that will bite at go-live; **Low** = labels and tidy-ups.

## 1. Payer routing: UCare ended, MOHP started

| # | Sev | Finding | Where |
|---|---|---|---|
| 1.1 | High | UCare is still an active billing profile (`mn-ucare`) and `mcoForName` still routes any "UCare" coverage to it. The skill says UCare MA/PMAP (`UCMP`) ended 2026-09-30 and moved to Medica One Health Plan (`MOHP`) from 2026-10-01. Nothing stops a claim with DOS on or after 2026-10-01 going to UCare. Needs a readiness hold ("UCare coverage on or after 10/01/2026, re-check MN-ITS") and an end date on the UCare profile. | `src/billing/profiles/mn-mco.ts`, `src/billing/readiness.ts` (`resolvePayer`) |
| 1.2 | High | There is no `MOHP` billing profile, and no profile for Hennepin Health (`HHMP`), PrimeWest (`PWMP`), South Country (`SCMP`) or Itasca (`ICMP`). A client on any of these falls back to DHS fee-for-service if the coverage has a waiver set, which is a wrong-payer claim (CARC 109). Profiles can be added, but their Waystar payer IDs, SBR09 and windows stay unset until Waystar and each plan confirm them [VERIFY BEFORE GO-LIVE]. | `src/billing/profiles/mn-mco.ts`, `resolvePayer` |
| 1.3 | High (PR 145) | `mnPlanShort` labels `MOHP` as **Molina**. MOHP is Medica One Health Plan. The EVV side already has this right (`HHAX_PAYER_INITIALS.MOHP`). Fix before merging PR 145. | PR 145 `src/billing/mn-payers.ts` |
| 1.4 | Medium | `resolvePayer` sends any coverage with a waiver to DHS FFS. That is right for BI/CAC/CADI/DD and FFS EW/AC, but an EW member in MSHO or MSC+ is paid by the plan. The plan must come from the coverage row; nothing flags "EW + MCO enrollment" for a person to check. | `src/billing/readiness.ts` |
| 1.5 | Medium | Mock Waystar payer IDs list only UCARE, BLUEPLUS, MEDICA, HEALTHPARTNERS. Fine for tests; make sure no mock ID can reach a production file. | `src/billing/clearinghouse.ts:273` |

## 2. Rendering provider (2420A)

| # | Sev | Finding | Where |
|---|---|---|---|
| 2.1 | High | A missing caregiver NPI/UMPI **blocks** the claim (`rendering_id` rule and `claimProblems`), and `build837P` always writes a 2420A `NM1*82` on every line. The skill says 245D agency waiver codes usually bill under the agency's NPI/UMPI, and whether 2420A is required, allowed or should be omitted is [VERIFY BEFORE GO-LIVE]. Today the app both hard-requires it and always sends it. Make it a payer-profile setting (`renderingProvider: "required" | "omit" | "unverified"`), and until verified, warn instead of block. | `src/billing/rules.ts`, `readiness.ts`, `x12-837p.ts` |
| 2.2 | Medium | For a UMPI rendering provider, 2420A is `NM1*82` with no ID qualifier plus `REF*G2`. Shape is plausible for an atypical worker but unconfirmed [VERIFY BEFORE GO-LIVE]. | `x12-837p.ts` |
| 2.3 | Medium | `REF*G2` (agency UMPI) is written in 2010BB whenever the agency has a UMPI, even when it also has an NPI. The skill places G2 for atypical providers. Whether to send both is [VERIFY BEFORE GO-LIVE]; it is already on the profile's open questions. | `x12-837p.ts` |
| 2.4 | Low | No `PRV*BI` taxonomy in 2000A. Only needed for multi-location enrollment [VERIFY BEFORE GO-LIVE]. | `x12-837p.ts` |

## 3. Denials and resubmission (Freq 1 / 7 / 8)

The skill's three-way rule: front-end rejected (999/277CA, no TCN) → Freq 1. Adjudicated denied (CLP02 = 4) → MHCP allows Freq 7, but DHS warns of up to 90-day delays and recommends a **new Freq 1 claim**. Paid, partially paid or $0-paid → Freq 7 or 8 with REF*F8, within 6 months of the payment date; never Freq 1 (CO-18).

| # | Sev | Finding | Where |
|---|---|---|---|
| 3.1 | High | On main, a 277CA/999-rejected claim can only go out as Freq 7 and fails with "ICN not on file". PR 145 fixes this (Freq 1 resubmit for `rejected`). | `claims.ts` `submitCorrected`; PR 145 |
| 3.2 | High | Denied claims are only offered Freq 7 (main and PR 145), and every CARC/RARC fix line in `carc-codes.ts` says "(Freq 7)". DHS recommends a new Freq 1 claim for adjudicated denials. Add a "New claim (Freq 1)" path for `CLP02 = 4` and make it the default for MHCP FFS, keeping Freq 7 as the alternative. The new claim should take a **new CLM01** so it is not read as a duplicate. | `carc-codes.ts`, `claims.ts`, PR 145 `REVISION` |
| 3.3 | High | `claimStatusFor` marks a claim **denied** when the payer paid $0 with adjustments, even when `CLP02` is 1/2/3 (processed). The skill says a $0-paid claim must use Freq 7/8, never Freq 1. Today that is safe only because denied claims only get Freq 7. Before 3.2 lands, store `CLP02` on the claim and offer Freq 1 only when it is 4. | `x12-835.ts` `claimStatusFor` |
| 3.4 | High | `CLP02 = 22` (reversal of a prior payment) maps to **accepted**, which can overwrite a paid claim's state and hide a takeback. It should be its own state (reversed / voided) and is what should release units after a Freq 8. | `x12-835.ts` |
| 3.5 | Medium (PR 145) | Short-paid claims (status `paid`, paid < billed) show on Denials, but PR 145's corrected path only accepts `denied`/`rejected`, so pressing Freq 7 on them fails. Per the skill, a partially paid claim needs Freq 7. Add `paid` to the Freq 7 statuses. | PR 145 `claims.ts` `REVISION.corrected` |
| 3.6 | Medium (PR 145) | Void (Freq 8) is allowed on a `denied` claim. Nothing was paid, so there is nothing to void; MHCP rules apply Freq 8 to paid claims. Limit void to `accepted`/`paid` (and $0-paid). | PR 145 |
| 3.7 | Medium (PR 145) | A void releases the claim's authorization units the moment it is sent. If the payer rejects the void, units are counted free while the payment stands. Release on the 835 reversal (`CLP02 = 22`) instead, or hold them as "release pending". | PR 145 `sendRevision` |
| 3.8 | Medium | `MA130` advice says resend Freq 7. MA130 is unprocessable; if no TCN exists it must be Freq 1. Advice text should follow the claim's state, not the code alone. | `carc-codes.ts` |
| 3.9 | Low | `provider-denial-workup` maps CO-4 to "authorization required". In MN 245D, CARC 4 is "modifier inconsistent with procedure" (the app already has this right). Keep the MN reading. | skill conflict, no code change |

## 4. Deadlines

| # | Sev | Finding | Where |
|---|---|---|---|
| 4.1 | High | No 12-month timely-filing check. Nothing warns that a note's DOS is close to, or past, 12 months when claims are run or when a denial is resubmitted as a new claim. | `readiness.ts` |
| 4.2 | Medium | The denial "appeal cutoff" is remittance date + 180 days for FFS. The MHCP rule is 6 months from the **payment date** for paid-claim adjustments (close, but months, not 180 days), and for a denied claim refiled as a new Freq 1 the binding limit is 12 months from DOS. Show the right deadline for the path chosen. | `workspace.ts:353`, `profiles/mhcp-ffs.ts` |
| 4.3 | Medium | MCO `appealWindowDays: 60` is a guess, labelled "assumed" in the profile but shown to users as a hard cutoff date. Per the skill it is [VERIFY BEFORE GO-LIVE]; show "not confirmed" until each plan's manual is checked. | `profiles/mn-mco.ts`, Denials screen |

## 5. Codes, modifiers and units

| # | Sev | Finding | Where |
|---|---|---|---|
| 5.1 | High | **Night supervision U1/U2 (eff. 2026-04-01)** is missing: `S5135 UA U1`, `UA U2`, `UA UN U1`, `UA UN U2` are not in `SERVICE_CODES`, and the EVV rule for `S5135 UA` does not allow extra modifiers, so a `UA U1` visit would be treated as **EVV not required**. Add the four lines to `hcpcs.ts` and EVV rules for them. HHAX's MIWS table (`dhs-codes.ts`, rev 10/28/2024) only has `S5135:UA`; whether HHAX now takes the U1/U2 forms is [VERIFY BEFORE GO-LIVE] with HHAX. | `src/lib/hcpcs.ts`, `src/evv/rules.ts`, `src/evv/dhs-codes.ts` |
| 5.2 | Medium | Remote lines are missing from the catalogue: `H2014 UC U3 U4`, `S5135 UC U4`, `S5125 UC U4`, `H2015 U4`, `S5135 U5`. The skill marks their EVV status "check payer/SA", so they must not be guessed into `evv/rules.ts`; today they match no EVV rule (not required). | `hcpcs.ts`, `evv/rules.ts` |
| 5.3 | Medium | Shared care above 1:2 (`UP`, `UQ`, `UR`, `US`) is in `MODIFIERS` but no catalogue line or EVV rule uses it, so an `H2014 UC UP U3` visit would read as EVV not required and fail the agreement-code match. | `hcpcs.ts`, `evv/rules.ts` |
| 5.4 | Medium | Units are rounded **per visit**. The skill says accumulate direct minutes per service line per DOS, then round. Two 10-minute visits bill 2 units today; summed it is 20 minutes = 1 unit. Also a visit that crosses midnight bills on one date; the skill wants one 2400 line per DOS. The rounding formula itself matches (0–7 = 0, 8–22 = 1). | `src/lib/units.ts`, claim line build in `claims.ts` |
| 5.5 | Low | Daily and per-diem codes (`H0043`, `S5131`, `S5151`, `S9125`) are not in the catalogue because the app is 15-minute only. Fine as a product choice; an SA written on a daily code cannot be entered. | `hcpcs.ts` |
| 5.6 | Low | Modifier meanings: `U1` and `U2` do not mention night supervision awake/asleep. | `hcpcs.ts` `MODIFIERS` |

## 6. EVV and staff checks

| # | Sev | Finding | Where |
|---|---|---|---|
| 6.1 | OK | EVV aggregator problems are a warning, not a hold, until DHS publishes prepayment match rules. Matches the skill's [VERIFY BEFORE GO-LIVE]. Keep it that way. | `profiles/mhcp-ffs.ts` v2 |
| 6.2 | OK | Client co-signature is an agency-policy hold, labelled as such. Matches the skill. | `rules.ts` |
| 6.3 | Medium | Live-in caregivers: the compliance engine has `EXEMPT_LIVE_IN`, but nothing checks the daily EVV entry or the **annual proof of shared residence** the skill requires. | `evv/`, staff records |
| 6.4 | Low | `staff_training` checks "a training on file within a year". The skill says 245D sets required topics, not hours. Current rule does not check topics; acceptable, but the label should not imply topic coverage. | `readiness.ts` |
| 6.5 | Low | The § 256B.4912 annual anti-fraud acknowledgment (exact statutory text, at hire and yearly) is not a tracked personnel item. | `src/lib/personnel-file.ts` |

## 7. PR 142 (authorization runway)

No MN billing conflicts found. It counts `priorUnitsUsed` and uses the same `computeUnits` rounding as notes and EVV, so the runway and the billing `authorization_units` check agree. Note 5.4 applies here too once rounding moves to per-DOS totals.

## Go-live blockers still waiting on outside documents [VERIFY BEFORE GO-LIVE]

1. Waystar payer IDs: `CLAIM_PAYER_ID` (MN-ITS) and `WAYSTAR_PAYER_ID_<PLAN>` for BCMP, HPMP, MDMP, MOHP, HHMP, PWMP, SCMP, ICMP.
2. Each MCO's SBR09, timely filing, corrected-claim and appeal windows, and whether EW claims carry an MCO auth number in `REF*G1` instead of the MMIS SA number.
3. 2420A / 2310B rendering provider rule for 245D waiver codes (finding 2.1).
4. 2010AA vs 2010BB placement of the UMPI, and `PRV*BI` taxonomy.
5. DHS Q4 2026 prepayment EVV match criteria and effective DOS.
6. Whether HHAX's MIWS table accepts the April 2026 night supervision modifiers.

## Suggested order of fixes

1. PR 145 before merge: MOHP label (1.3), short-paid Freq 7 (3.5), void only on paid (3.6), units release on reversal (3.7).
2. Payer routing: UCare end date + hold, MOHP and the other plan profiles with no payer IDs (1.1, 1.2).
3. 835 state: store CLP02, handle 22 (3.3, 3.4), then add the Freq 1 new-claim path for denials (3.2).
4. Night supervision U1/U2 codes and EVV rules (5.1).
5. Rendering ID as a profile setting, warn until verified (2.1).
6. 12-month timely-filing warning and per-path deadlines (4.1, 4.2).
