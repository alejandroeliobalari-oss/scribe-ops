# Training steps are versioned lists per path, and people keep the version they started

Readiness WS4, 2026-12-19 (plan: "Readiness, set up in Settings"; split `READINESS-BUILD-SPLIT.md`). Ale decided readiness is editable lists in Settings (Q16), and that changes to steps are drafted, previewed and published while people partway through keep the version they started (Q6). ScribeAmerica runs on the same lists and sees no change (Q3). Migration 0062 (0060 and 0061 are taken by the feedback board and org structure PRs).

## What a path is

- A **training path** (`training_paths`) is a named, ordered list of steps a new person works through. One path per org is the **default**: New hire starts people on it unless the form picks another, and so does "Start training steps" on a profile.
- Its steps live in **versions** (`training_path_versions`): at most one `draft`, one `published`, and any number of `retired` ones that people still use. A version's steps are JSON, checked by `TrainingStepsInput` (`packages/shared/src/training-steps.ts`).
- A **step** has a stable `id` (progress ticks are keyed by it), a title and hint, a **kind**, **who does it** (scribe, manager or trainer), an optional **due day** (days after their start date), and whether the scribe may tick it themselves. Kinds:
  - `task`: someone ticks it. `form_link`: the same, with an `https://` form to open.
  - `automatic`: Roster ticks it when it can tell (on their phone, notifications on, phone on file, intro meeting booked or done, signed in, details confirmed).
  - `upload`: done once a requirement of a chosen type is on file (`scribe_requirements` with a completed date). WS3 grows requirements into credential types with manager approval; this check should then read "approved".
  - `booked_shifts`: done once N training shifts are booked.
  - `approval`: a manager or trainer approves (ticks) it. On a trainer step it can hold the **trainer sign-off** checklist and how many full sign-offs finish it.
- Managers can tick any step for a person from their profile. Steps Roster can tell stay ticked by Roster.

## Versions and publishing

- Editing a path saves to its draft as you go (`PUT /api/training-steps/:id/draft`). "Before you publish" (`GET /:id/preview`) lists added, removed, changed (with which fields) and moved steps, and who is partway through each older version.
- Publishing retires the current published version and publishes the draft. Each person's progress row (`first_week_checklists.version_id`) still points at the version they started, so their steps never change under them. Starting someone again moves them to the current version.
- A new path starts as a draft copy of the default path's steps; it can't be started or made the default until published. Archiving hides a path (not the default) and keeps people's progress.
- Changing steps needs the `settings` permission; every manager can read. Publishes and path changes are in the Activity log; versions keep who published them and when, which is the history (Settings history only diffs single settings rows).

## ScribeAmerica stays the same

- Each org's "New scribe" path is seeded on first read with fixed ids (so two requests can't seed it twice) from what Roster did before: the six first-week items with the **same keys** (`install`, `push`, `phone`, `handbook`, `training`, `meet_chief`) so earlier ticks still count, then "Book training shifts" (manager, booked shifts) and "Trainer sign-off" (trainer, approval) with the checklist and count from Settings > People.
- Progress rows from before this have no version and read as that first version.
- The portal card shows only the scribe's own steps and closes when they're done (as before: the details check waits for it). Its "Six small things" line counts the scribe steps. Manager and trainer steps show on the profile only.
- The trainer sign-off checklist and "full sign-offs before Solo From is suggested" now come from the trainee's version's sign-off step (else the default path's, else Settings > People). Settings > People points to Training steps instead of holding those two fields; the `people_settings` columns stay as the seed and the last fallback.

## Not now

Moving someone partway through onto a newer version (restart does it, losing ticks), reminders for overdue steps, per-company words for "scribe" (WS6), and shift rules that require a finished step (WS5).

## React Bits

Checked the Pro registry: `list-4` (reorderable queue) is a fixed-height demo screen with pointer dragging, so only its row styles are used through the kit (`rowsRuled`, `itemRow`, `itemContent`, `itemTitle`, `itemMeta`) and steps move with Move up / Move down buttons, which work by keyboard and on phones. `onboarding-3` (getting started checklist) gives `itemDescription`. Both are in `pro.json` "styles" (docs/adr/0054).
