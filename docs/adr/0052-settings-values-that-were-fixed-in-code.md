# Values that were fixed in code are settings now; Open shifts moves into Coverage

Gaps review, 2026-12-19. Ale answered the ten open questions (issues #56, #60, #70, #72, #82, #83, #86, #92, #94, #96) and asked that anything that could be configurable be changeable in Settings too. Migration 0059 (0058 is held for the provider portal).

## Settings values (`org_tunables`)

- About 45 numbers and choices that earlier workstreams wrote as constants (client health weights and limits, staffing risk windows, client tool timings, leadership goal and check-in limits, portal distances and limits, notification hours, the menu's "Less used" window, the time format) are now one list: `TUNABLE_FIELDS` in `packages/shared/src/tunables.ts`. Each field names its Settings page and card, its default, its limits and its unit.
- One table, `org_tunables (org_id, key, value)`, holds only the values an org changed. A value saved back to its default deletes its row, so a default change in code still reaches orgs that never touched it.
- `GET /api/tunables` (any manager) returns every value with defaults filled in. `PUT /api/tunables` (`settings` permission) checks the values together (`tunableProblems`: amber below green, OK below Bad, the second reminder before the first, and so on) and refuses a clash with a message. Unknown keys are refused, numbers are clamped to the field's limits.
- Settings shows the fields as ordinary cards (`features/tunables/settings-card.tsx`), each with "Default: …" and a reset link, so a new value needs no new UI: add a field with its page and card. Settings search finds every field by its label. Changes show in Settings history as "Settings values".
- The old constants stay as the defaults, and the shared functions take the values as optional arguments, so callers and tests that don't care keep working.

## Answers that changed code

- **#56 Times are written in full everywhere, even on calendar chips.** Settings > Schedule > "Write times as" can switch chips back to the short form.
- **#72 Past shifts are no longer faded** with opacity; they get a muted background and text, which keeps contrast. Import keeps no Cancel button.
- **#60 Open shifts is a Coverage tab** (`/coverage#open-shifts`). `/open-shifts` redirects there, saved menu pins and phone tabs that pointed at Open shifts now point at Coverage, and the default phone tabs are Today, Calendar, Coverage, Approvals. This updates the Coverage row in ADR 0050: Coverage has no separate Open shifts page now.

## Answers that kept things as they are

#70 (QAA means quality assurance audit; inbox and fill mode names and role capitals stay), #82, #83, #86, #92, #94 and #96: no change beyond making their numbers changeable above.
