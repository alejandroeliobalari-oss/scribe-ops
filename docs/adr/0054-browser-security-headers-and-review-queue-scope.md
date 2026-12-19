# 0054. Browser security headers, cheaper live pings and Review Queue scope

Date: 2026-12-19. Status: accepted (Ale chose the free quick fixes from the standards, security and scale audit).

## Decision

- Every page and file carries standard browser security headers from `apps/web/public/_headers`:
  a Content-Security-Policy that loads only Roster's own code (styles may be inline), HSTS, no
  framing by other sites, nosniff, a strict referrer, a Permissions-Policy (location for clock-in
  only), and `noindex`. `robots.txt` disallows everything; Roster is a private tool.
- Answers from the Worker get the same headers from `ops/security-headers.ts`. JSON answers also
  get `default-src 'none'`; files (documents, photos, exports) don't, so the browser's viewer works.
- `/live` refuses sockets opened by another site's page (Origin must be Roster's or the same host).
- LiveHub answers the 30-second "ping" with `setWebSocketAutoResponse`, so keep-alives no longer
  wake it or count as Durable Object requests. Reconnects wait a random 0.5x to 1.5x of the backoff,
  so a publish doesn't bring every screen back in the same second.
- The Review Queue (`/api/assistant/suggestions`) lists, counts and decides only suggestions about
  Scribes, Providers and Shifts the manager can see (`assistant/review-scope.ts`). Others answer 404.
- CI: least-privilege `permissions`, Dependabot (npm and actions, weekly), CodeQL `security-extended`.

## Adding things later

- A page that must load from another origin (a map, an embedded video, a font CDN) needs that
  origin added to the CSP in `_headers`, or the browser blocks it. Check the console for
  "Content Security Policy" errors.
- A new live host (a custom domain) must be added to `connect-src` for the WebSocket.
- An inline `<script>` in `index.html` is allowed only by its sha256 in `script-src`.
  `apps/web/src/csp.test.ts` fails with the hash to add when the script changes.
