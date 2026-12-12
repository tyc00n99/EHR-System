# Payroll integration security controls (QuickBooks Online and Gusto)

Factual summary of how EVVora connects to payroll providers, written for Intuit's App Assessment
Questionnaire and Gusto's Production Security Review. Every statement points at the code that
implements it. Status as of December 12, 2026: Phase 2 foundation (connect, token refresh,
disconnect and revoke, the outbound PHI guard). No timesheet is pushed to a provider yet; hours
leave EVVora today only as a file a person downloads from Reports, Payroll.

## Data sent to the provider

- Only a provider's own employee identifier, the work date, regular and overtime hours, optional
  shift start and end times, and an idempotency key. Nothing about the people our caregivers serve.
- `src/lib/payroll-phi-guard.ts` builds every outbound timesheet from an allowlist
  (`sanitizePayrollTimesheetPayload`) and checks the finished request body again
  (`assertZeroPhiPayload`). It throws on the keys clientName, personId, pmi, dob, ssn, ssnLast4,
  diagnosis, address, note, narrative, medicaidId and serviceNotes (case and separator
  insensitive), on any value shaped like an SSN (123-45-6789 or nine digits), and on any value
  shaped like a Minnesota PMI (eight digits) outside identifier fields. The provider body builders
  (`buildQuickBooksTimeActivityBody`, `buildGustoTimeSheetBody`) run the check before returning.
- The Phase 1 export query (`loadPayrollInputs`) never joins the client table.

## OAuth 2.0

- Authorization code flow with PKCE (S256) and a 32-byte random `state`
  (`buildPayrollAuthorizeUrl` in `src/lib/payroll-oauth.ts`).
- State and verifier are held in an httpOnly, SameSite=Lax cookie scoped to `/api/integrations`,
  Secure in production, valid for 10 minutes. The callback compares state with
  `crypto.timingSafeEqual` and clears the cookie on every outcome.
- Redirect URIs are fixed: `/api/integrations/{quickbooks|gusto}/callback` on the app's own host.
- QuickBooks: scope `com.intuit.quickbooks.accounting` only. The `realmId` must be numeric.
- Gusto: the connected company is read from `/v1/token_info` and `/v1/companies/{uuid}`.
- Sandbox/demo and production are separate configurations (`QUICKBOOKS_ENV`, `GUSTO_ENV`). Each
  connection records its environment; a token from one environment is never used in the other.

## Who can connect

- Both routes run on the Node runtime and require a signed-in user holding both the `settings` and
  `view_pay` abilities (HTTP 401/403 otherwise). The Settings section and the disconnect action
  check the same pair. Administrator is the only role with both by default.
- Every connect, refresh and disconnect is written through `audited()`, so the audit log records
  who did it and when.

## Token storage and handling

- Access and refresh tokens are encrypted with AES-256-GCM (`encryptField`, `src/lib/crypto.ts`,
  key `DATA_ENCRYPTION_KEY`) in `payroll_connections`. Plaintext tokens exist only in memory for the
  request that uses them.
- `accessTokenEncrypted` and `refreshTokenEncrypted` are redacted from audit snapshots
  (`REDACT` in `src/db/audited.ts`). Tokens are never logged, returned to a page, or stored in an
  error message: `last_error` holds only the HTTP status and the OAuth error code.
- Client secrets live only in server environment variables and are never sent to the browser.

## Refresh and rotation

- `getValidPayrollToken` refreshes when fewer than five minutes remain. The row is locked
  (`SELECT ... FOR UPDATE`) for the refresh so two requests cannot spend one single-use refresh
  token, and the rotated access and refresh tokens are saved together in one audited update.
- A refused refresh (HTTP 400/401 or `invalid_grant`) sets status `needs_reauth` and raises a plain
  "reconnect" error; Settings then shows Reconnect needed.

## Disconnect and revocation

- "Disconnect & revoke" asks the provider to revoke the refresh token (Intuit revoke endpoint with
  HTTP Basic client credentials; Gusto `/oauth/revoke`), then deletes both tokens locally and
  records who disconnected and when, even if the revoke call fails.

## Transport and application security

- HTTPS only (HSTS), a self-only Content-Security-Policy, `frame-ancestors 'none'`, nosniff and a
  strict referrer policy are sent on every response (`next.config.ts`).
- Staff sign-in uses lockout after repeated failures and two-step verification for admins and
  supervisors.

## Open items before production keys

- Confirm Gusto's time sheet request body against the demo environment; `buildGustoTimeSheetBody`
  follows the published Time Tracking API but has not been exercised.
- Map QuickBooks overtime to the agency's payroll item (`PayrollItemRef`).
- Record `last_synced_at` once pushing exists (Phase 2 proper).

## QuickBooks assessment details (Dec 12, 2026)

- **Discovery document.** Intuit's OAuth endpoints are read from its OpenID discovery document
  (`https://developer.api.intuit.com/.well-known/openid_configuration` in production,
  `.../openid_sandbox_configuration` in sandbox) and cached in memory for 24 hours
  (`intuitEndpoints` / `discoveredPayrollConfig` in `src/lib/payroll-oauth.ts`). Only `https` URLs on an
  `intuit.com` host are accepted from it. If it cannot be read, the published URLs are used and the
  read is retried after five minutes.
- **intuit_tid.** Every QuickBooks response's `intuit_tid` header is read. Every QuickBooks API call
  goes through `quickBooksApiRequest`, which returns it. A failed token request, API call or revoke writes it into
  `payroll_connections.last_error` through `audited`, so it is also in `audit_log`, ready to quote to
  Intuit support. A failed first connect creates a disconnected row to hold it. Only the HTTP status,
  an OAuth error code and the tid are recorded; response bodies never are. The Settings card shows the
  last error.
- **Support.** The Connected payroll accounts card links to support@evvorahealth.com.

## QuickBooks payroll push (Dec 12, 2026)
- Only TimeActivity bodies built by `buildQuickBooksTimeActivityBody` are sent: employee id, period-end date, hours, minutes, `NotBillable`, and "EVVora Regular|Overtime Hours PB-YYYY-MMDD". The label is validated against that exact shape, so no free text can ride along.
- `quickBooksApiRequest` runs `assertZeroPhiPayload` on every outbound body before it fetches a token.
- The stored employee roster holds QuickBooks ids and display names only.
- Duplicate pay is prevented twice: each TimeActivity id is saved on the batch line before the next is sent, and each POST carries a stable `requestid`.
