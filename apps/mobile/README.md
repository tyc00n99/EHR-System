# EVVora Caregiver (native)

Expo app for caregivers: sign in, Face ID unlock, today's visits with 1-tap Clock In, the visit
screen (duties, shift note, client signing code or "unable to sign", Clock Out), an encrypted
offline queue, and open shifts to claim. It talks only to `/api/mobile/*` on the agency server
(see AGENTS.md, "Native caregiver app and mobile API").

```
npm install
npm run typecheck
npx expo run:ios      # or run:android; needs Xcode / Android Studio
```

`extra.apiUrl` in app.json points at the server (production: https://evvorahealth.com). For
production push, add the EAS project id under `extra.eas.projectId`. SQLCipher and Face ID need a
development build; Expo Go cannot run this app.

## Offline: what the phone keeps and when it sends

- Every Clock In, Clock Out, shift note and voice note is written to the SQLCipher queue
  (`src/lib/offline-queue.ts`, `synchronous = FULL`) before the screen says it is saved. Each has a
  `clientEventId` minted on the phone and the device time of the tap (taken before the GPS wait),
  plus GPS with its accuracy when the phone has a fix.
- The queue sends oldest first to `/api/mobile/evv/sync` on open, foreground, network return, after
  anything new, and on a timer that backs off (30 s doubling to 5 min, with jitter) after any failed
  attempt. There is no background task: the queue key lives in the keychain, which a locked phone
  does not open.
- Voice notes (`src/components/voice-recorder.tsx`) are mono 64 kbps m4a, up to 5 minutes, kept in
  the app's private cache (`src/lib/voice-files.ts`). One uploads to `/api/mobile/evv/voice` only
  once everything before it has reached the agency and its visit is closed on the phone, so it
  always lands behind the clock-out. The file is deleted as soon as the agency confirms it. If the
  OS purged the cache first, the record says so rather than vanishing.
- If the office voided, closed or edited the visit while the phone was offline, the server answers
  `conflict` and keeps the record for office review (`mobile_sync_conflicts`, shown on the visit's
  service record). The phone shows "kept for office review" and never resends it.
- The pill reads "Saved on phone, will sync when back online", then "Syncing", then "Synced", which
  fades.
- The app locks after 2 hours without a touch and ends the session at 12 hours, the same limits as
  the server (`src/lib/idle-policy.ts`, checked by a root test). An expired session keeps unsent
  records; only Sign out (or another caregiver signing in) wipes them and any recordings.
