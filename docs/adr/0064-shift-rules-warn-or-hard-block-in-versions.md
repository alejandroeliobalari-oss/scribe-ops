# Shift rules: warn or hard block, in versions, one check for every assignment path

Readiness WS5, 2026-12-20 (plan: "Readiness, set up in Settings"). Ale chose: readiness lists are editable in Settings (Q16); each shift rule either hard-blocks (nobody can assign) or keeps today's behaviour (blocks pickups, managers assign with a warning) (Q4); changes are drafted, previewed for who they affect, then published (Q6); ScribeAmerica runs on the same code path with today's behaviour unchanged (Q3). Builds on custom org structure (ADR 0056), training paths (ADR 0057) and credential types (ADR 0058). Migration 0069.

## What a rule is

`ShiftRule` in `packages/shared/src/shift-rules.ts`: a kind, a mode and a scope.

- Kinds: `credential` (an approved entry in `scribe_requirements` for that Credential Type, not expired on the Shift's local date), `training` (a finished checklist on that training path), `site_training` (a `site_trainings` row for the Shift's Site; remote Shifts never need it), `provider_needs` (the Shift's or its Provider's language and gender preference, the existing `needsFit`).
- Modes: `warn` ("Pickups only") and `block` ("Hard block").
- Scope: every Shift, one org-structure Node and everything under it (the Site's Node and its ancestors), or one Site.
- Two rules checking the same thing for the same Shifts are refused as duplicates. Up to 50 rules.

People with no first-week checklist at all were onboarded before training paths existed; they count as having finished the org's default path, so a "finished New scribe" rule doesn't lock out every veteran. People partway through any path don't count until they finish.

## Versions

`shift_rule_versions` per org: at most one draft, one published, the rest retired (same shape as training path versions). An org with no rows uses `DEFAULT_SHIFT_RULES`: one `provider_needs` rule, `warn`, every Shift. That is exactly what Roster did before (ADR 0014, and Ale's 2026-12-17 choice to BLOCK pickups for provider preferences while admins can still assign with a warning), so ScribeAmerica sees no change until someone publishes. Removing that rule turns provider preferences off.

Publishing never takes a Shift away from anyone. The preview lists Shifts in the next 14 days already given to someone a new hard block would stop, so a manager can reassign them by hand.

## One check, many callers

`apps/api/src/shift-rules/service.ts` loads only what the published rules ask about, in a fixed number of queries however many people (`ruleContext`), and turns misses into Shift Warnings:

- `provider_needs` in warn mode keeps the old `needs` kind and text, so every screen and error code that knew it stays the same (pickup refusal stays `409 needs`).
- Other warn rules are `rule_warn`; any hard block is `rule_block` (red, like a conflict).

Where it is enforced:

- Shift Warnings (`shifts/warnings.ts`), and so manager assign dialogs, the portal pickup list, Reply YES texts and every other caller of `warningsFor*`.
- Pickups (`shift-tools/pickup.ts`): any `needs`, `rule_warn` or `rule_block` refuses the request or claim (`409 needs` or `409 rule`).
- Managers giving a Shift: `assertNoHardBlock` in `updateShift` (assigning, or moving an assigned Shift to another Site, day or Provider), new Shifts, approving pickup requests, swaps (`rule_block`), and auto-draft approval (a now-blocked proposal goes stale). Warn rules never refuse a manager.
- Smart Assign, the Coverage board and auto-draft (`coverage/facts.ts`): a hard block rules the person out (`EXCLUDING_WARNINGS`); warn misses show as warnings without changing the score, so ScribeAmerica's ranking is unchanged.
- Pre-publish check: credential and training rules only. Site training already has its own line there, and provider preferences never showed in that check.

Not covered: Shifts the Weekly Pattern generator creates for a regular Scribe are not refused (the pattern was set by a manager); they show the warnings like any other Shift.

## API

`/api/shift-rules`: `GET /` (published or defaults, draft, history, choices for the editor), `PUT /draft`, `DELETE /draft`, `GET /preview`, `POST /publish`. Reading needs the schedule permission, changing needs settings (custom roles, WS2, keep these two calls). Every referenced Credential Type, path, Site and Node must be the org's own (422 otherwise). Live entity `shift_rules`; publishing also refreshes `shift`.

## Settings > Shift rules

Rules in two groups, Hard blocks and Pickups only (Stripe Radar groups rules by what they do), as ruled rows with Edit and Remove; a dialog picks what they need, where it applies and what happens. "Before you publish" shows the changes, Shifts already given that a new hard block stops, people kept off (or let back onto) open Shifts in the next 14 days, and for credential and training rules how many active people don't meet them today. React Bits Pro forms-8 (rule builder) was checked; its condition builder is more than a fixed list of rule kinds needs, so the kit's existing row styles are used.

## Later

Rules per role or worker type (WS2/WS6), "upload step done when approved" in training paths, and a rule kind for minimum shifts worked.
