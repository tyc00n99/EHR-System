# EVVora disaster recovery and security incident runbook

Contingency plan for EVVora under the HIPAA Security Rule, 45 CFR § 164.308(a)(7): data backup
plan (ii)(A), disaster recovery plan (ii)(B), emergency mode operation plan (ii)(C), testing and
revision (ii)(D), applications and data criticality analysis (ii)(E). It also covers secret
compromise and the Minnesota DHS EVV deadline.

Keep a printed or offline copy. If the app is down, this file in the repository may be the only
copy you can reach.

Last reviewed: December 14, 2026. Review after every drill, every incident, and at least yearly.

---

## 1. What runs where

| Piece | Where | Holds PHI | BAA needed |
| --- | --- | --- | --- |
| Web app, API, crons | Vercel project `ehr-system`, deploys from `main` | In transit and in function memory | Yes (Vercel) |
| Database (all records, uploaded files in `stored_files`) | Neon Postgres project "245D EHR" | Yes | Yes (Neon) |
| Field encryption key | Vercel env `DATA_ENCRYPTION_KEY` | Protects SSNs, signing-code references, EVV coordinates, payroll tokens, authenticator secrets | n/a |
| Speech to text, non-English dictation | Google Cloud Vertex AI, `GOOGLE_SERVICE_ACCOUNT_JSON` | Audio and transcripts in transit | Yes (Google Cloud) |
| AI drafting | `AI_PROVIDER` (Anthropic, or Bedrock / Vertex) | Prompt text in transit | Yes |
| EVV aggregator | HHAeXchange (`HHAX_CLIENT_ID`, `HHAX_CLIENT_SECRET`, `HHAX_SCOPE`) | Visit records | HHAX Integration Agreement |
| Claims clearinghouse | Waystar over SFTP (`WAYSTAR_*`) | 837P / 835 files | Yes (Waystar) |
| Caregiver phones | `apps/mobile`, SQLCipher queue, keychain | Unsent visits and notes, encrypted; voice clips in the app's private cache until sent | n/a |

### Criticality (§ 164.308(a)(7)(ii)(E))

1. **Clock in / clock out and the EVV submission queue.** DHS grades real-time visits by calendar
   month and the data is due by the 14th of the following month. Caregiver phones hold punches for
   72 hours, so a short outage loses nothing if the server comes back within that window.
2. **Service notes and client signatures.** Needed to bill and for licensing review.
3. **Billing (Waystar) and payroll.** Can wait a few days; timely filing is 12 months.
4. **Everything else** (scheduling screens, reports, AI drafting).

### Targets

- **Recovery point (RPO): minutes.** Neon keeps a continuous history, so any restore can go to a
  timestamp just before the damage.
- **Recovery time (RTO): 4 hours** for the app and database, so caregivers can clock out the same
  shift. The agency should confirm or change this figure and write the decision here.

---

## 2. Database backups (§ 164.308(a)(7)(ii)(A))

Neon keeps every change inside the project's **history window** and can restore any branch to any
moment in it (instant restore, point-in-time). The window depends on the plan: as of December 2026,
Free is 6 hours, Launch defaults to 1 day (up to 7), Scale defaults to 1 day (up to 30)
([Neon: history window](https://neon.com/docs/postgres/backup-restore/history-window)).

- **Set the window to the maximum the plan allows** (Neon Console, Settings, Postgres, History
  window). A 1-day default means a problem found on Monday morning that started Friday cannot be
  undone. Record the current value here: `__ days` (checked on `____`).
- **A setting of zero turns off instant restore.** Never set it to zero.
- **The history window is not a long-term backup.** Take a monthly logical copy as well, outside
  Neon, in storage covered by a BAA and encrypted at rest:
  `pg_dump --format=custom --no-owner "$DATABASE_URL" > evvora-YYYY-MM-DD.dump`
  Keep the dump encrypted (for example with `age` or the storage provider's KMS), name who can open
  it, and keep at least 12 months. The `DATA_ENCRYPTION_KEY` that was live when the dump was taken
  is needed to read encrypted fields in it; keep the key history in the agency's password manager,
  never next to the dump.

---

## 3. Restore the database (§ 164.308(a)(7)(ii)(B))

Use this when data was deleted or damaged (a bad migration, a wrong bulk action, a compromised
login that changed records). For an outage at Neon itself, see section 5.

1. **Stop new writes from making it worse.** If the damage is still happening (a script, a
   compromised account), turn the login off on the staff record or revoke the key first. If needed,
   put the app in maintenance by pausing the Vercel project; caregiver phones keep queuing punches.
2. **Find the moment.** Use the audit log (`/audit`, or `audit_log.created_at`) and Vercel logs to
   find the last good time. Write it down in UTC.
3. **Restore.** Neon Console, the production branch, **Backup & Restore**, **From history**, pick
   the timestamp, **Next**, **Restore**. Or with the CLI:
   `neon branches restore production ^self@2026-12-14T15:04:00Z --preserve-under-name production_old`
   Neon first saves the current state as a backup branch (`production_old...`), so the restore
   itself can be undone. The branch keeps its connection string, so `DATABASE_URL` does not change
   ([Neon: instant restore](https://neon.com/docs/postgres/backup-restore/branch-restore)).
4. **Check it.**
   - `GET https://evvorahealth.com/api/health` answers 200 with `db: ok`.
   - Sign in, open a client chart, a note PDF, the EVV queue and billing.
   - Compare row counts of `visits`, `people`, `staff`, `evv_events` with what you expect.
   - If the restore went back past a migration, redeploy the current `main` so `scripts/migrate.ts`
     re-applies it.
5. **Recover the good writes made after the restore point.** Anything entered between the restore
   point and now is still in the backup branch. Compare the two (connect to the backup branch with
   its own connection string) and re-enter what was correct. Do not copy rows blindly; the damage is
   in there too.
6. **Caregiver phones.** Punches queued while the app was down replay on their own, and each one is
   idempotent on its `clientEventId`, so a phone cannot create a second visit. Any punch whose visit
   no longer exists after the restore answers `retry` and stays on the phone; office staff re-enter
   those visits by hand if they do not appear within 72 hours.
7. **Delete the backup branch** only after the agency agrees the restore is right (it holds PHI).
8. **Write it up** (section 7).

If `TENANT_RLS` was turned off during the incident, turn it back on (delete the variable, redeploy).

---

## 4. Quarterly restore drill (§ 164.308(a)(7)(ii)(D))

Run once a quarter (January, April, July, October), and after any change to hosting. A drill never
touches the production branch.

- [ ] Note the date, who ran it, and the plan's current history window.
- [ ] In Neon, create a branch `drill-YYYY-MM` from production, then restore it to a point about 24
      hours ago: `neon branches restore drill-YYYY-MM production@<timestamp 24 h ago>`.
- [ ] Time how long the restore takes. Record it.
- [ ] Point a local copy of the app at the drill branch (`DATABASE_URL=<drill branch> npm run dev`)
      with the production `DATA_ENCRYPTION_KEY` set in your shell only. Never commit it.
- [ ] Confirm: sign-in works, one client chart opens, one note PDF renders, an SSN reveal works
      (proves the key and the data match), the EVV queue loads.
- [ ] Confirm the data stops at the chosen time (the newest `audit_log` row is about 24 hours old).
- [ ] Restore last month's `pg_dump` into a scratch database and open one record the same way.
- [ ] Check that the off-site dump for this month exists and can be decrypted.
- [ ] Check that `OPS_ALERT_WEBHOOK_URL` or `OPS_ALERT_EMAIL` is set, and that System & Cron Health
      on `/admin/agencies` shows every job green.
- [ ] Delete the drill branch and the scratch database.
- [ ] Record the result, the time taken and anything that did not work in the drill log below, and
      fix this runbook if a step was wrong.

### Drill log

| Date | Run by | History window | Restore time | Result | Follow-ups |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

---

## 5. Emergency mode: the app or Neon is down (§ 164.308(a)(7)(ii)(C))

- **Caregivers keep working.** The native app clocks in and out, saves notes and records voice
  notes with no server; everything waits in the encrypted queue with the device time and GPS of the
  tap. Tell caregivers to keep the app open now and then so it can send when service returns.
- **Phone punches stay valid for 72 hours.** If an outage will run longer, have caregivers write
  times on paper as a backup; the office enters those as manual notes with the outage as the reason,
  which DHS counts as manual, not real-time.
- **Status:** Vercel at vercel-status.com, Neon at neonstatus.com. If Neon is down region-wide and
  will not be back inside the RTO, restore the latest monthly dump into a new Neon project (or other
  Postgres under a BAA), set `DATABASE_URL` in Vercel, redeploy, and accept the data loss since the
  dump; record exactly what was lost.

---

## 6. Secret compromise and key rotation

Treat any of these as compromised if it appeared in a chat, a ticket, a screenshot, a log, a
commit, a laptop that was lost, or the hands of someone who has left. For each: rotate first,
investigate second.

General steps for any secret:

1. Generate the new value. Set it in Vercel (Production, and Preview if Preview uses it).
2. Redeploy `main` so running functions pick it up.
3. Revoke the old value at its source.
4. Look for misuse in the provider's logs from the time of exposure.
5. Record what happened (section 7) and decide on breach notification.

### `DATA_ENCRYPTION_KEY`

The field key for SSNs, signing-code references, EVV coordinates, payroll OAuth tokens and
authenticator secrets. A leaked key alone opens nothing; with a copy of the database it opens all of
those fields. Rotate on any suspicion, and at least yearly.

1. Generate a new key: `openssl rand -hex 32`. Store it in the agency's password manager.
2. In Vercel set `DATA_ENCRYPTION_KEY` = new key and `DATA_ENCRYPTION_KEY_PREVIOUS` = old key.
   Redeploy. From now on new values are written under the new key and old ones still open.
3. From a trusted machine, against production:
   `DATABASE_URL=… DATA_ENCRYPTION_KEY=<new> DATA_ENCRYPTION_KEY_PREVIOUS=<old> npm run db:rekey`
   (dry run, counts per column), then the same with `-- --apply`. Run the dry run again: every
   column must say `0 to re-encrypt` and `0 unreadable`.
4. Remove `DATA_ENCRYPTION_KEY_PREVIOUS` from Vercel and redeploy. Spot-check an SSN reveal and a
   signing-code reveal.
5. Neon's history window and older dumps still hold values under the old key. If the key leaked,
   treat those copies as exposed until they age out, and keep the old key only in the password
   manager for reading old dumps.

Never set a new `DATA_ENCRYPTION_KEY` without `DATA_ENCRYPTION_KEY_PREVIOUS`: every encrypted value
would stop opening at once.

### `GOOGLE_SERVICE_ACCOUNT_JSON`

Lets the server call Vertex AI for dictation.

1. Google Cloud Console, IAM, Service accounts, the EVVora account, Keys: add a new JSON key.
2. Base64 it (`base64 -w0 key.json`) and set it in Vercel. Redeploy. Delete the local file.
3. Disable, then delete, the old key in the same Keys list.
4. Check Cloud Audit Logs for calls made with the old key since the exposure.
5. Dictation in other languages answers "not set up" until the new key is live; English falls back
   to the browser. Nothing else depends on it.

### `HHAX_CLIENT_SECRET`

The OAuth secret EVVora uses to send visits to HHAeXchange.

1. Open a ticket with HHAeXchange support to regenerate the client secret for the EVVora client id,
   and ask them to revoke the old one.
2. Set the new `HHAX_CLIENT_SECRET` in Vercel and redeploy.
3. Run one manual submission pass (section 8) and confirm the queue moves.
4. While the secret is being replaced, submissions fail and stay queued with backoff; nothing is
   lost. Watch the calendar: if the 14th is close, follow section 8.

### `CRON_SECRET`

Lets Vercel Cron call `/api/cron/*`. A leaked value lets anyone trigger those jobs (submit the EVV
queue early, poll Waystar, rotate codes), not read data.

1. Generate: `openssl rand -hex 32`. Set `CRON_SECRET` in Vercel and redeploy. Vercel Cron sends it
   automatically as `Authorization: Bearer <CRON_SECRET>`.
2. Confirm the next runs succeed on System & Cron Health (`/admin/agencies`).
3. Calls with the old value are refused before anything runs or is recorded.

### Other secrets

`WAYSTAR_SECRET` (Waystar support resets the SFTP credential), `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SECRET` (Stripe dashboard, roll key), `ANTHROPIC_API_KEY` (Anthropic Console,
revoke and create), `RESEND_API_KEY`, `TWILIO_*`, Google and Microsoft OAuth client secrets: the
general steps apply.

### Breach decision

If PHI may have been read by someone without authorization, the agency runs the four-factor risk
assessment in 45 CFR § 164.402 (what PHI, who received it, whether it was actually acquired or
viewed, how far the risk is mitigated). Unless that shows a low probability of compromise, notify
affected individuals without unreasonable delay and within 60 days of discovery (§ 164.404), HHS
(§ 164.408), and the media when 500 or more Minnesota residents are affected (§ 164.406). The
agency's privacy officer and counsel decide; EVVora's audit log (`audit_log`, including PHI `view`
and `export` events) is the evidence.

---

## 7. Incident record

For every incident and drill, keep: what happened, when it was found and by whom, what was affected
(systems, number of clients and caregivers), what was done and when, whether PHI was exposed, the
breach decision, and what will change. Keep records six years (§ 164.316(b)(2)).

---

## 8. A cron or the aggregator fails before the DHS deadline

Minnesota DHS expects each month's EVV data in HHAeXchange by the **14th of the following month**
(the deadline day is `evv_policies` "deadline day", default 14). Visits not accepted by then count
against the agency's real-time compliance and, from the Q4 2026 prepayment rules, may not pay.

### How you find out

- Two failures in a row of any cron send an alert to `OPS_ALERT_WEBHOOK_URL` and/or
  `OPS_ALERT_EMAIL` (no PHI in it). If neither is set, set one now.
- `/admin/agencies`, System & Cron Health: last run, failures in a row, HTTP status per job.
- `GET /api/health` lists cron health.
- EVV, Compliance shows the cutoff strip for the closing month: what is unsent, rejected or awaiting
  an answer, and how many days are left.

### Which job matters

| Job | Runs | If it stops |
| --- | --- | --- |
| `evv-submit` | every 15 min | Visits are not sent to HHAeXchange. **Deadline risk.** |
| `evv-reconcile` | every 6 h | Sent visits never learn accepted or rejected. **Deadline risk** (rejections go unfixed). |
| `shift-reminders` | every 5 min | No reminders or missed-punch rescue pings; more manual visits. |
| `billing-poll` | every 3 h | Claim status and 835s arrive late. Not deadline-critical. |
| `rotate-client-codes` | Mondays | Codes rotate late. Not urgent. |
| `billing-meter` | daily | Stripe usage late. Not urgent. |

### Steps

1. **Read the failure.** Vercel, project `ehr-system`, Logs, filter by the cron path. Typical
   causes: a missing or wrong env var after a change, HHAeXchange down or rejecting the token,
   Neon unavailable, a function timeout.
2. **Fix the cause.** Credentials: section 6. Neon: section 5. A bad deploy: roll back in Vercel
   (Deployments, the last good one, Promote) and fix forward later.
3. **Run the job by hand** once the cause is fixed:
   `curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://evvorahealth.com/api/cron/evv-submit`
   then the same for `evv-reconcile`. Repeat `evv-submit` until the queue is empty (it works in
   batches and respects HHAeXchange's rate limit). Each run is recorded on System & Cron Health.
4. **Work the rejections.** EVV, Review queue, Rejected: each HHAeXchange code has a fix playbook in
   the visit drawer. Fix and resubmit; then run `evv-reconcile` again.
5. **If HHAeXchange itself is down** and will not return before the 14th: open a ticket with
   HHAeXchange support now, with the count of affected visits and the dates (no client names in the
   ticket unless their portal is the channel), and ask how DHS will treat the late month. Save the
   ticket number and every reply. Also tell the agency's DHS EVV contact in writing before the
   deadline. Do not enter visits twice in the HHAeXchange portal by hand while EVVora's queue still
   holds them; duplicates are harder to unwind than lateness.
6. **Two days before the 14th**, whatever the state, someone at the agency checks the cutoff strip.
   Put it on the calendar every month.
7. Write the incident up (section 7), including how many visits were late and why.

---

## 9. Caregiver phones

- The phone queue is SQLCipher, keyed from the device keychain; voice clips sit in the app's private
  cache until the agency confirms them, then are deleted. A lost phone: end the caregiver's sessions
  (turn the login off and on again on the staff record, or reset the password) so the shift token
  stops working, and the next sign-in on any phone starts fresh.
- The app locks after 2 hours without use and ends the session at 12 hours, the same as the server.
- Records the office changed while a phone was offline are never overwritten: the server keeps the
  phone's version in `mobile_sync_conflicts` and opens a task under Compliance, Note Audit Flags.
- The legacy `mobile/` Capacitor shell is deprecated in favour of `apps/mobile/` and must not be
  given to new caregivers.
