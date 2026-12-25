# React Bits Pro components, fetched at build time

Ale has a React Bits Pro licence (Pro plan: components, marketing blocks, Application UI) and asked on 2026-12-19 to use it "as much as possible, wherever possible". He chose to swap Roster's own kit for Pro versions wherever possible, restyled to Roster's teal look.

## The licence limit

The React Bits Pro licence (v2.2, section 2.4) does not allow its source, or a substantial part of it, in open-source or public repositories. scribe-ops is public, and that matters: the GitHub issue inbox and free CI minutes both rely on it. Ale chose to keep it public and **download Pro source during each build** instead.

## How it works

- `apps/web/pro.json` lists the registry items Roster uses (names like `data-table-1`, `@reactbits-starter/animated-list-tw`). It holds names only.
- `pnpm --filter @scribe-ops/web fetch:pro` (`apps/web/scripts/fetch-pro.mjs`) downloads each item and its registry dependencies into `apps/web/src/pro/`. That folder is git-ignored, and CI fails if any file under it is tracked.
  - Registry: `https://pro.reactbits.dev/api/r/{pro|starter}/{name}.json`, `Authorization: Bearer $REACTBITS_LICENSE_KEY`. These are the same addresses `npx react-bits-pro init` writes (also in `apps/web/components.json`).
  - Plain shadcn primitives that an item needs come from the public shadcn registry, into `src/pro/ui/`. They never overwrite Roster's `src/components/ui/`, whose APIs differ.
  - Imports in the downloaded files are rewritten to `@/pro/...`. `cn` stays Roster's `@/lib/utils`.
  - The items' CSS variables go to `src/pro/theme.css`. `index.css` imports it before Roster's tokens, so Roster's values win where the names match.
  - npm packages that an item needs must already be in `apps/web/package.json` (public packages, committed). The script lists any that are missing and stops.
- `apps/web/pro.lock.json` keeps a short hash of every downloaded file, with no source. A build fails when upstream changes a file. Run `fetch:pro --update` after checking the change, then commit the lock.
- The key: GitHub repository secret `REACTBITS_LICENSE_KEY` for CI and the live publish. For local or cloud sessions, use an environment variable or `apps/web/.env.local` (git-ignored). `pnpm install` runs the fetch softly: without a key it only warns.
- CI keeps one copy of the downloaded folder in the GitHub Actions cache, **encrypted with the licence key** (`.github/actions/react-bits-pro`), because the registry refuses several jobs downloading at once. The repository is public and so are its caches; without the key the copy can't be read. Never put the folder in a cache or an artifact unencrypted.
- Live builds keep `sourcemap: false`, so the deployed site serves compiled code only. The licence allows that (the Product is used "as part of that application's interface").

## Using Pro in the kit

Roster's pages import from `@/components/ui/*`, never from `@/pro/*` directly. To swap a kit part for a Pro one, rebuild the kit file on top of the Pro component and keep its props. Page code, e2e selectors and the accessibility checks then stay as they are. Pro files cannot be edited, because they are downloaded again on every build. Restyle them through tokens and wrapper classes in the kit file.

## Consequences

- Every build needs the key and network access to `pro.reactbits.dev`. Cloud sessions need that host allowed in their environment.
- One licence covers one developer (section 2.1). Anyone else who edits Roster's code needs a seat of their own.
- The speed budget (`e2e/tests/speed*.spec.ts`, docs/design/foundations.md) still applies. Heavy items (three.js, GSAP backgrounds) go behind `React.lazy` or stay out.
