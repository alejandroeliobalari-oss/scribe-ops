# Design foundations

The rules behind Roster's look, written down so new screens stop guessing (UI round 3, workstream W1).
Every value lives once in `apps/web/src/index.css`; this page says which one to use and when.
Roster keeps the Cloudflare Kumo look: hairline borders, quiet surfaces, shadcn components on Kumo tokens.

Hard rules, checked in review:

- No font size outside the scale below, and nothing under 12px.
- No raw palette classes (`red-500`, `amber-100`) and no hex codes in `src/`. Add a token instead.
- No bare `z-10` to `z-50`. Use a named layer.
- Every status (open, assigned, requested, draft, cancelled, late, call-out, done) uses its status token.
- Sizes are in rem, so text follows the browser and phone text size. `e2e/tests/foundations.spec.ts` checks Today, Calendar and the portal at 200%.
- New strings follow `docs/design/words.md`.
- Every screen follows "Less on the screen" below.

## Less on the screen

Ale's rules (2026-12-25). They win over anything older.

- **As little as the job needs.** Delete counts, timestamps, stat tiles and share bars nobody acts on. Look at the finished screen once more and delete again.
- **One dominant element and one filled button per view.** Every other action is `outline` or `ghost`.
- **Fewest borders.** A card has one border; rows inside it use `divide-y`. Never a bordered box inside a bordered box, never a colored edge.
- **Badges are for exceptions** a person must notice (Not clocked in, Within 3 days). The normal state and plain facts are text; `Badge` draws its quiet variants as text for this reason.
- **Color only for meaning.** One color for all bars in a chart unless the color says which series it is.
- **No decoration.** No glows, gradients, pulsing dots, icons beside headings or names, and never the sparkles icon. An icon stands for an action or a kind of thing.
- **Help is a tip.** `PageHeader`, `SectionHeader`, `CardTitle` and `Field` take the tip text; other places use `InfoTip`. Never a paragraph on the page.
- **Hide what doesn't apply.** An empty state has a button only when the person can add what's missing.
- **Related things sit together** and each control sits next to what it changes; larger gaps separate groups. The main content is visible without scrolling on a 14-inch laptop.
- **Nothing moves.** Reserve space for loading and selected states, and never change font weight on selection. One skeleton per view, shaped like the result.
- **Rows are clickable all the way across,** with a chevron or link color visible before hover. Long lists start short with Show more.
- **No dialog opens another dialog.**
- **Tabs and filters live in the address** (`usePageTab`, `useUrlState`, `useSyncUrl` in `lib/url-state.ts`), so a view can be shared and survives a refresh.
- **Charts** use straight lines and square marks, and always show a point that stands alone.
- **Brands show their logo** where we have one.

## Type

One variable typeface on every device: **Inter** for everything, **Space Grotesk** semibold for page titles only (`h1` gets it automatically, or use `font-title`). The Roster wordmark is an inline drawing (`components/brand.tsx`), so it never waits for a font.

| Use | Class | Size | Weight |
| --- | --- | --- | --- |
| Page title (one `h1` per page, `PageHeader`) | `text-title-page` | 24px (22px on phones) | semibold |
| Section heading (`h2`, `SectionHeader`) | `text-title-section` | 18px | semibold |
| Card title | `text-title-card` | 15px | semibold |
| Body | `text-base` | 14px (15px on phones) | regular |
| Labels, table cells, descriptions | `text-sm` | 13px (14px on phones) | labels medium, text regular |
| Metadata, counts, timestamps | `text-xs` | 12px (13px on phones) | regular |
| Display numbers (stat tiles) | `text-3xl` | 30px | semibold |

- **Weights have jobs.** Regular for reading, medium for labels and buttons, semibold for headings. Don't bold a sentence to make it stand out; give it a heading or a status.
- **Grey is for metadata only.** `text-muted-foreground` is for timestamps, counts, "Last edited by" and 12px helper lines. Text a person needs to read is in the normal ink.
- **Line height.** Body and 13px text run at 1.5, headings tighter. Text uses the width it has; don't cap it.
- **Figures line up.** Tables, `<time>`, stats and number, date and time inputs use tabular figures automatically; add `figures` (or `tabular-nums`) to any other column of numbers.
- **Details.** Ranges use an en dash with spaces (8:00 AM – 5:00 PM). A number and its unit never break apart: `27\u00a0h` in a template string, `{n}&nbsp;h` in JSX. Sentence case everywhere; no all-caps labels.

## Spacing

Three steps, for every `gap`:

| Step | Class | Size | Use |
| --- | --- | --- | --- |
| Inside a control | `gap-inner` | 6px | icon and label, badge contents, a label and its field |
| Between controls | `gap-stack` | 10px | buttons in a row, fields in a grid, items in a toolbar |
| Between groups | `gap-group` | 16px | cards on a page, sections of a form |

`gap-0.5` is allowed only between stacked lines of text (a name over its role). Page sections use `space-y-4` to `space-y-6` as today.

## Elevation

- **Flat**: cards, panels, tables. A 1px hairline border, no shadow.
- **Raised** (`shadow-raised`): menus, popovers, tooltips, the switch thumb.
- **Modal** (`shadow-modal`): dialogs and bottom sheets.

Raised and modal surfaces use `bg-popover`, which is a step lighter than cards in dark mode so a dialog lifts off the page.

## Radius

| Role | Class | Size |
| --- | --- | --- |
| Controls: buttons, inputs, badges, chips, rows | `rounded-control` | 6px |
| Cards and panels | `rounded-card` | 8px |
| Sheets and dialogs | `rounded-sheet` | 12px |
| Pills, avatars, dots, switches | `rounded-pill` | full |

## Layers

| Layer | Class | z-index | Use |
| --- | --- | --- | --- |
| Sticky | `z-sticky` | 10 | sticky table headers and columns, sticky page actions |
| Tab bar | `z-tabbar` | 20 | phone tab bar, page header bars, the View as banner |
| Panel | `z-panel` | 30 | side panels, the portal header |
| Dialog | `z-dialog` | 40 | dialogs and sheets that aren't native `<dialog>` |
| Command bar | `z-command` | 50 | command bar, mention picker, print view |
| Toast | `z-toast` | 60 | toasts and the skip link |

Native `<dialog>` uses the browser's top layer and ignores these. Only one overlay is open at a time (the component kit enforces it).

## Widths

| Width | Class | Size | Use |
| --- | --- | --- | --- |
| Form | `max-w-form` | 640px | forms, the scribe portal column, public pages |
| Reading | `max-w-reading` | 720px | documents people read from start to end |
| Page | `max-w-page` | 1280px | every admin page; pages marked `data-wide` (Calendar) use the full width |

Smaller `max-w-xs` to `max-w-md` are fine for single fields and chips; they are not page widths.

## Controls

| Device | Height | Class |
| --- | --- | --- |
| Mouse, compact | 32px | `size="sm"`, `h-8` |
| Mouse, default | 36px | `h-control` |
| Touch screen (any size) | 44px | `pointer-coarse:h-touch`, built into Button, Input, NativeSelect |

- Buttons use minimum heights, so a long label wraps at large text sizes instead of running off the screen.
- On touch, inputs are 16px so phones don't zoom on focus, checkboxes are 20px, switches are larger, and a row that holds a switch or checkbox is at least 44px tall. Pair a switch with `<Label htmlFor>` so the whole label is tappable.
- `Input` picks the phone keyboard and autofill from `type` (number, tel, email, search) unless told otherwise.
- A disabled primary button is grey, so it reads as unavailable rather than as a lighter teal.
- Icons: 16px (`size-4`) in controls, 20px (`size-5`) in navigation and tab bars, one stroke width.
- Date and time inputs (`Input type="date" | "time" | "datetime-local"`) show the value the way the rest of the app writes it ("Sat, Dec 19", "9:00 AM", or "Pick a date") over the browser's own format, and a click opens the browser picker. The native field still does the typing, so keyboard entry, labels and tests are unchanged. A disabled field shows the browser's own text.
- Numbers people act on use one `StatStrip` (a single bordered band split by hairlines), not a row of separate tiles. Labels are 13px muted above a 24px number.

## Density

One setting per person, kept on their device: **Compact** (desktop work with a mouse) or **Comfortable** (touch). Until someone picks, a touch screen gets Comfortable. It's under Settings, Display on this device, and in the portal under Me, Display. List rows and table rows use `py-row`, which follows it.

## Color

Kumo's neutrals, plus:

| Token | Light | Use |
| --- | --- | --- |
| `primary` | deep teal (same as `brand`) | main buttons, checked boxes. Since 2026-12-20 (design review N2): one color says "the main thing" |
| `link` | action blue | links only, so a link never reads as a button |
| `brand` | deep teal `#007373` (lighter teal in dark mode) | the wordmark, the app icon, selected items |
| `info` | slate blue | neutral information; far from the action blue so it doesn't read as a link |
| `success` | green | approved, saved, on track |
| `warning` | amber | needs attention: counts of things waiting, due soon, low coverage |
| `destructive` | red | **errors and destructive actions only** |

Teal passes 4.5:1 on white and on the dark surfaces, and sits apart from the success green (hue 150 against 195) and the info and action blues.

### Selected

One look for a selected row or card: a teal tint with a thin teal outline. Use the `selected` class, or put `selectable` on the element and set `aria-selected="true"`, `aria-current="page"` or `data-selected="true"`. Keyboard highlight inside a list (command bar, pickers) stays the grey hover fill.

Pills and segments (filter pills, chip tabs, two-way switches) use `selected-pill`, the same look for rounded shapes.

### Status colors

Each status has a tint (`bg-status-X`) and an ink (`text-status-X-foreground`), in light and dark. Use `<Badge variant="open">` (and so on), or the kit's `StatusBadge`, which adds an icon so status never relies on color alone.

| Status | Color | Means |
| --- | --- | --- |
| `open` | amber | needs a scribe, posted for pickup, finding coverage |
| `assigned` | green | covered |
| `requested` | violet | waiting on a decision: pickup requests, pending leave, time card corrections |
| `draft` | grey, dashed | not published yet |
| `cancelled` | grey, struck through | no longer happening, declined, withdrawn |
| `late` | orange | late clock-in or late correction |
| `callout` | red | a call-out: a coverage problem |
| `done` | quiet green | finished, clocked out |

### Avatars

Initials sit on their own teal-grey pair (`bg-avatar text-avatar-foreground`), readable in both themes.

## Focus and touch

- **Focus ring**: a 2px ring in the action blue (light blue in dark mode) with a 2px inner ring in the page color, on every focusable element, from the theme. Don't add `outline-none` or per-component rings; an element focused by code only (`tabIndex={-1}` landing spots) may keep `outline-none`.
- **Touch feedback**: anything tappable shows a pressed tint on touch screens. Add `data-pressable` to a custom tappable element if it isn't a link, button or role.
- **Links in running text** are underlined.

## Motion

| Token | Duration | Use |
| --- | --- | --- |
| `duration-fast` | 120ms | hover, press, switches, ticks |
| `duration-base` | 200ms | panels, menus, toasts |
| `duration-slow` | 320ms | sheets and page-level changes |

Ease with `ease-standard` coming in and `ease-exit` going out. Reduced motion turns all of it off.

## Layout at three sizes

- **Phone** (under 640px, `sm`): one column; tables become cards; page actions drop under the title; the tab bar is at the bottom; type is one step larger.
- **Tablet** (640 to 1024px, `sm` to `lg`): two columns where content allows; side panels open over the content rather than squeezing it.
- **Desktop** (1024px and up, `lg`, `xl`): the sidebar is fixed; side panels sit beside the content but never take more than 40% of it.

Breakpoints are in rem, so a larger text size moves a layout to its narrower form, as it should. Cards that can end up beside a side panel use container queries (`@container` on the card's parent, `@md:` on its contents) rather than screen breakpoints, so they adapt when the panel opens.

## Dark mode

Every token has a dark value; nothing in `src/` sets a color for one theme only. Check every changed screen in both themes before merging.
