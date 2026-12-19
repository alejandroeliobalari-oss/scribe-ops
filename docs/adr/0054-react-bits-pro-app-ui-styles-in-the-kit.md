# React Bits Pro App UI styles in the kit

Follows [0053](0053-react-bits-pro-fetched-at-build.md). Ale asked to swap Roster's kit for React Bits Pro "wherever possible", restyled to Roster's colors.

## What Pro App UI turned out to be

The 400 Application UI items are whole demo screens (a data table with sample accounts, a dialog with sample changes), each one file that exports only its screen. None exports a Button, Dialog or Table to reuse. What they share is one design system, written in every block as the same top-level class strings: `primaryButton`, `secondaryButton`, `inputBox`, `menuPopup`, `menuItem`, `dialogShell`, `tableHead`, `tableCell`, `toast` and about 190 more. Across the blocks we checked, every name has exactly one value. Their behaviour comes from `@ui-sdk/react` (Vercel Labs, beta).

## Decision

- `apps/web/pro.json` gets a `styles` list: App UI blocks mined for those class strings only. `scripts/fetch-pro.mjs` downloads them, collects every top-level `const name = "..."` and writes the ones the kit reads to the git-ignored `src/pro/app-ui.ts`. No block code and none of their npm packages are installed.
- The kit reads them through one file, `src/components/ui/pro.ts`. That file decides which names exist in `app-ui.ts`, so Tailwind only builds CSS for styles Roster uses (the start-up CSS budget). After changing which names it reads, run `fetch:pro --update` and commit `pro.lock.json`.
- Kit files keep their props, markup and behaviour (native `<dialog>`, popovers, keyboard rules, e2e selectors). They take Pro's look and lay Roster's rules on top with `cn()`: control heights for touch (ACC3), 16px field text on phones (FRM4), wrapping button labels (ACC1), and one focus ring (ACC2), so `pro.ts` drops Pro's own focus outline.
- `--rb-accent` is Roster's `--primary`, so Pro's accent is Roster's action color. `--rb-radius` is 10px, giving 6px controls (Roster's `--radius-control`) and 10px menus, dialogs and cards.
- Popovers and `<dialog>` are hidden by the browser through `display`, so their Pro styles go through `pro.ts` without display classes.
- If two blocks ever disagree on a name, the fetch fails and names both.

## Not done this way

Rebuilding the kit on `@ui-sdk/react` would swap working, tested behaviour for a beta library, and every e2e and accessibility check would need redoing. Dropping whole Pro screens into Roster's pages would mean rewriting each page around demo data.

## Consequences

- Pro surfaces use their own neutral greys (`neutral-900/12` and so on), not Roster's `--border` and `--input` tokens, so the "more contrast" setting (ACC7) does not strengthen those edges. Cards keep Roster's border token.
- Batch 1 (this ADR's PR): buttons, text fields, textarea, select, switch, menus, dialogs, tables, toasts, tooltips, segmented toggles, stats, alerts, skeletons, empty states. Batch 2: sidebar nav items and group labels, sidebar surface, phone top bar and tab bar, tabs (segmented and pills), page-tab counts, the search button and command bar. The current page keeps Roster's teal `selected` mark (design critique rule), so Pro's grey current-page fill is dropped. Batch 3: active filter chips (Pro chip remove button; they stay teal pills), the Settings section list (Pro nav items) and its save bar, and the notifications list (Pro group labels, rows and type). Batch 4: Today section titles (Pro frame title) and row type, and the scribe portal shell (white header and tab bar, Pro segmented sub-nav with the selected pill). Today sections stay cards, like the rest of the app, rather than Pro panels.
