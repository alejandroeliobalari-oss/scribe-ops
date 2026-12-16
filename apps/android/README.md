# Scribe Ops for Android

A Capacitor wrapper around the deployed web app (docs/adr/0001), plus the only native UI in the project: the home-screen widget.

## What's native

| Piece | Where | What it does |
| --- | --- | --- |
| Sign-in | `NativeSignIn.kt`, `apps/api/src/auth/native.ts` | Google refuses sign-in inside app web views, so "Continue with Google" opens the system browser. The API hands the session back through `scribeops://auth/callback` (PKCE: a stolen link is useless without the app's secret). The token is saved for the widget and set as the web view's session cookie. |
| WhatsApp | `WhatsAppShare.kt`, `NativeBridgePlugin.kt` | `window.ScribeOpsNative.shareText(text)` (see `ScribeOpsNativeBridge` in packages/shared) and any `https://wa.me/?text=` link open WhatsApp's share sheet, so the Admin picks the scribe group (docs/adr/0002). |
| Widget | `widget/` | Admin: today's coverage and Open Shifts with pending Shift Requests. Scribe: their next Shift and Open Shifts at their Sites. Data from `GET /api/widget/summary` with the saved token; refreshes every 15 minutes, when the app opens, and on the refresh button. Tap opens the app on Open Shifts. |

The web app needs no Android-specific code.

## Build

Needs Node 24+ (Capacitor CLI 9), JDK 21 and the Android SDK (Android Studio is easiest).

```sh
pnpm install
export SCRIBE_APP_URL=https://app.example.com SCRIBE_API_URL=https://api.example.com
pnpm --filter @scribe-ops/android sync          # copies config into android/
cd apps/android/android && ./gradlew assembleDebug testDebugUnitTest
```

Without the env vars the app points at a local `pnpm dev` from the emulator (`10.0.2.2:5173` web, `10.0.2.2:8787` API).
CI (`.github/workflows/wrappers.yml`) builds a debug APK on every change; set repository variables
`SCRIBE_APP_URL` / `SCRIBE_API_URL` (or the workflow inputs) to bake in the deployed URLs.

A release build needs a signing key: create one with Android Studio (Build > Generate Signed App Bundle) and keep it out of git.

## Deploy notes

- Host the web app and API on the same site (for example `app.example.com` and `api.example.com`) so the session cookie works in the web view, as in a browser.
- No extra Google OAuth setup: the sign-in still lands on the existing `/auth/google/callback`.
