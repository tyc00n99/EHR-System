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
