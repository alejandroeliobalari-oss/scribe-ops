# Scribe Ops for Mac

A Tauri 2 wrapper: one window showing the deployed web app (docs/adr/0001). There is no Mac widget.

- **Sign-in:** "Continue with Google" opens the default browser (Google refuses embedded web views). After sign-in the browser opens `scribeops://auth/callback`, and the app finishes sign-in through `/auth/native/exchange` (apps/api/src/auth/native.ts). The first time, the browser asks to open Scribe Ops.
- **Links out:** anything that isn't the web app or the API (WhatsApp Announcements via `wa.me`, mail) opens in the default browser or app. `window.open` never creates a second window.
- URL rules live in `src-tauri/src/policy.rs` and are unit tested (`cargo test --lib`).

## Build

Needs Rust (stable), Node 24+ and Xcode command line tools.

```sh
pnpm install
export SCRIBE_APP_URL=https://app.example.com SCRIBE_API_URL=https://api.example.com
pnpm --filter @scribe-ops/mac mac:build    # Scribe Ops.app and .dmg in src-tauri/target/release/bundle
```

Without the env vars it points at a local `pnpm dev` (`localhost:5173` / `localhost:8787`).
`pnpm --filter @scribe-ops/mac mac:dev` runs it unbundled, but macOS only delivers `scribeops://` links to a bundled
app, so test sign-in with a built `.app` (or use the dev login in the web app).

CI builds an unsigned `.app` on every change. To share it without Gatekeeper warnings it needs an Apple Developer ID
signature and notarization (Tauri reads `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`).
