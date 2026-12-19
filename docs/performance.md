# Speed targets

How fast Roster must be, how it's measured, and what keeps it there. Set 2026-12-19 from the
industry standards below, a little stricter where Roster's daily use calls for it.

## The standards they come from

- **Core Web Vitals** (Google, measured at the 75th percentile of real visits): Largest Contentful
  Paint at most 2.5 s, Interaction to Next Paint at most 200 ms, Cumulative Layout Shift at most 0.1;
  server answer (Time to First Byte) at most 0.8 s.
- **RAIL** (Chrome team): answer a tap within 100 ms, keep animation frames under 16 ms, do work
  in chunks of 50 ms or less so the page stays responsive.
- **Start-up budget** (web.dev, Alex Russell's mobile budget): about 170 KB of compressed
  JavaScript before a mid-range phone can draw the first screen.

## Roster's targets

Measured on a mid-range Android phone profile (412 px wide, CPU slowed 4x, 80 ms latency,
9 Mbps), unless it says desktop.

| What | Target |
| --- | --- |
| First visit, page on screen | 2.5 s or less |
| Returning visit (installed app or saved copy), page on screen | 1.5 s or less |
| Desktop, any page on screen | 1 s or less |
| Moving to another page inside Roster | under 300 ms to show it; its lists refresh behind it |
| A tap, click or keypress shows a response | 100 ms (INP 200 ms at most) |
| Server answer for a list (API read), typical | 100 ms or less |
| Server answer, slowest page at full size | 300 ms or less; never over 1 s |
| A change on one screen shows on everyone else's | about 2 s (live updates) |
| Chat: my message shows after I press Send | at once (it's on screen before the server answers) |
| Chat: a message shows on everyone else's screen | 250 ms for 95% of messages, with 500 people online (docs/adr/0060; `apps/api/scripts/chat-load.mjs`) |
| Start-up download (JavaScript, gzip) | 175 KB or less (checked on every build) |
| Elements drawn when a page first shows | a few thousand; long lists draw in batches |
| Main thread blocked while a page loads (desktop) | 200 ms or less |

"Full size" means a big organisation: 400 scribes, 150 providers, 40 sites, about 7,400 Shifts
over three months, 600 time off requests, 300 Tasks and 20,000 activity entries.

## How it's checked

- `pnpm --filter @scribe-ops/web check:size` (CI, after the build): start-up JavaScript and CSS
  against `apps/web/size-budget.json`.
- `e2e/tests/speed.spec.ts` (CI): Today, the Calendar, the Open shifts tab on Coverage and the portal Schedule on
  the phone profile, against `e2e/speed-budget.json`. The budgets leave room for slower CI
  machines; lower them when a page gets faster.

## What keeps it fast (rules for new code)

- **Pages load on first visit** and are listed once in `apps/web/src/routes/pages.ts`. Use
  `lazyPage`, not `React.lazy`: a loaded page then renders at once instead of waiting out
  React's 300 ms Suspense reveal delay. Add new nav pages to `routes/prefetch.ts` so they load
  on hover or touch.
- **Start-up code stays small.** `@scribe-ops/shared` is marked side-effect free, so the web app
  only bundles what it uses. Code that runs before the first page (App.tsx, lib/live.ts,
  lib/auth.tsx and what they import) must not import zod schemas: use the plain helpers
  (`readLiveEvent`, `ROLE_LABELS`).
- **Long lists** draw in batches (`useRevealMore` for cards, `useWindowedRows` for tables).
  A "choose a scribe" list repeated on every row fills in only when someone opens it
  (`useArmedPicker`).
- **Dates**: use `dateFormat()` from shared, not `new Intl.DateTimeFormat()`; building a
  formatter costs far more than using one. `zonedParts`, `sundayOf` and `shiftDay` remember
  their answers.
- **Server work per request is bounded.** Cloudflare's free plan allows about 10 ms of CPU per
  request; ranking or checking every Scribe against every Shift must group the data first (see
  `coverage/facts.ts`, which looks only at each Scribe's Shifts in the weeks around a gap).
- **Build files are cached for a year** (`apps/web/public/_headers`); their names change with
  every build.
- **Start-up asks once.** index.html starts the "who is signed in" check while the code
  downloads, and the first live connection does not refetch lists that just loaded.

## Measured, 2026-12-19

Before and after this pass, on the phone profile, median of 3 to 5 runs on a local copy:

| Page | First visit before | after | Returning visit before | after |
| --- | --- | --- | --- | --- |
| Today (admin) | 3.4 s | 2.1 s | 1.6 s | 1.3 s |
| Tasks (admin) | 3.1 s | 1.8 s | 1.5 s | 1.1 s |
| Schedule (portal) | 3.2 s | 1.7 s | 1.5 s | 1.0 s |
| Pick up (portal) | 2.7 s | 1.7 s | 1.5 s | 1.0 s |

At full size, desktop:

| Page or call | Before | After |
| --- | --- | --- |
| Open Shifts list shown (now the Open shifts tab on Coverage) | 2.9 s, 139,000 elements | 0.6 s, 3,700 elements |
| Training page (skills matrix) | 2.1 s, 81,000 elements | 1.2 s, 12,000 elements |
| Coverage board API | 1.8 s | 0.2 s |
| Start-up JavaScript | 202 KB entry file, about 140 files | 160 KB in 12 files |
