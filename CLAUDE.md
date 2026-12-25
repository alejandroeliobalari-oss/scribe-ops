# Working on Roster

Conventions are in [CONTRIBUTING.md](CONTRIBUTING.md), words in [GLOSSARY.md](GLOSSARY.md), decisions in `docs/adr/`.

## Checks: run what your change can break, let CI run the rest

CI runs every check on every push to a pull request. The full browser suite takes over 30 minutes on a cloud
session, so running it there as well only repeats CI, more slowly.

- While you work: the test file you are changing, `pnpm --filter <package> exec vitest run <file>`.
- Before a push: `pnpm typecheck` and `pnpm test:changed`, which runs only the tests that reach a file you
  changed since `origin/main` (fetch it first). It can't see through SQL migrations: after adding one, run
  `pnpm --filter @scribe-ops/api test`.
- Browser tests: only the specs for the screens you touched, `pnpm e2e <spec name> --trace off`. Never the
  whole suite.
- After a failure, re-run the failed file or test, not the suite. If tests time out while other work is
  running on the machine, run them again alone before you change any code or raise a time-out.

## CI: push once, then wait for the event

- Collect fixes and push them together. Each push starts a full run.
- Don't merge `main` into a branch just to stay current. Do it for a conflict, or when you need something from it.
- Read the failed job's log and fix the cause before you push again.
- Never wait for CI with `sleep` or a polling loop. Subscribe to the pull request, end the turn, and let the
  event wake you.

## Code that runs often

- The live app's compute is mostly the jobs that run every 5 minutes. Add to `scheduled()` in
  `apps/api/src/index.ts` only what must run that often, and loop companies with `orgsForRun`.
- Send one live event per action, not one per row: every open screen reloads its lists for each event.
- `db()` is called many times per request, so it must stay cheap. Don't pass the schema to `drizzle()`.
