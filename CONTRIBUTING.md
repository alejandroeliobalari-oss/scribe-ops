# Contributing

Each workstream owns specific routes and API modules (see the header comment of each stub file).
Stay inside your files; shared edits go only in `packages/shared` and, if unavoidable, `apps/api/src/db/schema.ts`.

## Add an API endpoint

1. Put it in your module's file under `apps/api/src/routes/` (already mounted under `/api/...` in `src/index.ts`).
2. Copy the shape of `routes/sites.ts`: parse input with a Zod schema from `@scribe-ops/shared`,
   guard with `requireUser()` / `requireAdmin()`, filter every query by `c.var.user.orgId`.
3. After every write, broadcast: `c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity, id, op }))`.
4. When a Shift's Scribe changes or a Shift opens/fills, also publish a domain event:
   `publish(c.executionCtx, { env: c.env, orgId }, { type: "shift.opened", shiftId })` (`src/events/bus.ts`).
   Subscribers register in `src/events/subscribers.ts`.

## Add a table or column

Edit `apps/api/src/db/schema.ts`, then `pnpm --filter @scribe-ops/api db:generate` and commit the new migration.
Never add a field meant for patient information.

## Add a page

Replace the placeholder in `apps/web/src/routes/admin/<page>.tsx` (or `routes/scribe/`).
Fetch with `useQuery({ queryKey: liveKey("<entity>", ...), queryFn })`; live events invalidate that key on every device.
Copy `routes/admin/sites.tsx`. Use the shadcn components in `src/components/ui`; add more from
https://ui.shadcn.com (`pnpm dlx shadcn@latest add <name>` in `apps/web`) and keep the Kumo theme tokens in `src/index.css`:
hairline borders over shadows, blue `primary` for actions and links, teal `brand` for the wordmark and selected items.
React Bits Pro items are listed in `apps/web/pro.json` and downloaded at build time into the git-ignored
`src/pro/` (`pnpm --filter @scribe-ops/web fetch:pro`, needs `REACTBITS_LICENSE_KEY`). Never commit them, and use them only
through the kit files in `src/components/ui` (docs/adr/0053).
Before you create any new component, check that React Bits does not already have it: search the Pro registry
(`https://pro.reactbits.dev/api/r/pro/registry.json`, with the key as a Bearer token) and the starter registry. If one fits,
add it to `pro.json` (`items`, or `styles` for App UI class strings, docs/adr/0054) and wrap it in a kit file. Build your own
only when nothing fits, and say in the PR what you checked.
The rules (what to leave out, type scale, spacing steps, layers, widths, status colors, density) are in `docs/design/foundations.md`:
no one-off font sizes, raw palette colors, hex codes or bare z-index numbers.

## Ship behind a Feature Flag

Add your flag to `FEATURE_FLAGS` in `packages/shared/src/flags.ts`, guard API routes with `requireFlag("key")`
(`apps/api/src/ops/flags.ts`) and hide UI with `useFlag("key")` (`apps/web/src/lib/flags.ts`). Managers turn it on in
Settings > Features, for one Division first (docs/adr/0015).

## Free text and uploads

Wrap every free-text input schema in `patientSafe()` from `@scribe-ops/shared` and show `<NoPatientInfo value={text} />`
above the field. Uploads call `assertUploadHasNoPatientInfo(file)` (`apps/api/src/ops/patient-info.ts`); other text you
read without a schema calls `assertNoPatientInfo({ field: text })`. Show the API's 422 with `patientInfoMessage(error)`
(`apps/web/src/lib/patient-info.ts`).

## Browser tests and accessibility

`pnpm e2e` starts a fresh seeded API and web app and runs `e2e/tests/*.spec.ts` in Chromium (first time:
`pnpm --filter @scribe-ops/e2e exec playwright install chromium`). Add a spec for your workstream's key flow, sign in with
`signIn(page, ADMIN | CHIEF | SCRIBE)` and call `expectAccessible(page)` on each new page: it fails on serious WCAG 2.2 AA
problems. Tag a test `@phone` to also run it on a phone-sized screen. CI runs the suite on every pull request,
split across machines that each have their own database, so a spec must not rely on what another file did first.

Tenant isolation (`apps/api/src/test/tenant-isolation.test.ts`) calls every API route as org A with org B's ids, so a
new route is covered automatically; keep it green by filtering every query on `org_id`.

## Checks

`pnpm typecheck && pnpm test` must pass. API tests get their database from `testD1()`: Node's built-in SQLite, the same engine as D1
and much quicker. `ROSTER_TEST_D1=workerd pnpm --filter @scribe-ops/api test` runs them on local D1 itself, as the nightly Real D1 workflow does. Open a draft PR per workstream into `main`.
