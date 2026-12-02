# DocIntel mobile (Android-first)

Expo SDK 58 · React Native 0.88 · Expo Router · TypeScript. Talks to the FastAPI
backend in this repo and signs in with the same Supabase project as the web app.

## What's in this first cut (Phase 1 shell)

| Area | Status |
|---|---|
| Sign in / create account (Supabase email + password), session in the encrypted keystore | Done |
| App lock: fingerprint, face or phone PIN on launch and after 60 s in the background; on by default when the phone has a screen lock | Done |
| Scan & stitch: system document scanner (ML Kit on Android): edge detection, crop, multi-page → one PDF | Done |
| Upload from files: PDF, photos, Word, Excel; checked locally against the backend's rules first | Done |
| Share sheet: share a PDF or photo from WhatsApp, Gmail or Files to DocIntel | Done |
| Upload queue with progress, then "being read" until the backend's worker finishes | Done |
| Home, Documents list, document detail, delete | Done |
| Ask a document: answers only from its text, with page and clause quotes; suggested questions; history | Done |
| Claim Check: tag documents by role, run the check in the background, report with verdicts, verified quotes, code-computed dates and room-rent maths, points to raise | Done |
| "Is this right?" on every finding (saved as `claim_finding` feedback for the gold set) | Done |
| Grievance letter draft, escalation timeline, Policy Card, alerts | Next |

## Run it

```bash
cd mobile
cp .env.example .env       # fill in the Supabase URL and anon key, and the API address
npm install
```

The scanner, share-sheet intake and biometric lock use native code, so they need a
**development build**; Expo Go can show the screens but not those features.

- **With Android Studio installed:** `npx expo run:android` (builds and installs on an emulator or a USB phone).
- **Without it:** `npx eas-cli@latest build --profile development --platform android`, install the APK on your phone, then `npx expo start`.

Start the backend first (`uvicorn app.main:app --host 0.0.0.0 --port 8000` from the repo root) so a
phone on your Wi-Fi can reach it at your computer's LAN IP.

## Checks

```bash
npm run typecheck     # tsc --noEmit
npm test              # unit tests: API client, upload queue, file rules, share intake, lock policy, secure storage
npm run test:e2e      # live contract test, needs E2E_API_BASE, E2E_TOKEN and E2E_PDF (see __tests__/backend.e2e.ts)
```

Claim Check runs on the backend's LLM. A check makes several model calls, so on a
local Ollama model it can take minutes; the app starts it with `?background=true` and
polls the case until it's done.

## Layout

```
src/app/           routes (Expo Router): sign-in, (tabs)/{index,cases,documents,more}, add, document/[id],
                   ask/[id], case/new, case/[id], handle-share
src/context/       AuthProvider, AppLockProvider, UploadsProvider
src/lib/           api.ts (typed backend client), claimCheck.ts, uploadQueue.ts, files.ts, intake.ts, shared.ts,
                   supabase.ts + chunkedStore.ts (session in SecureStore), lockPolicy.ts, config.ts
src/components/    UI pieces (Button, Card, StatusPill, DocumentRow, UploadList, LockScreen)
```

## Known limits

- Several photos shared at once upload as separate documents; they aren't stitched into one PDF yet.
  Use the scanner for multi-page paper.
- Upload progress comes from the HTTP upload; there's no push notification when reading finishes yet
  (push arrives with alerts).
- Screenshots of the app aren't blocked yet (planned: `expo-screen-capture` on sensitive screens).
