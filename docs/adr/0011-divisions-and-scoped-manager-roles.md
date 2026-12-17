# Divisions and scoped manager roles replace the single Admin

ScribeAmerica runs its sites in six Divisions, each managed by a Chief Scribe (one person may run several). A Senior Chief Scribe manages the Chief Scribes and owns site info, the scribe roster, Site Training and provider assignments; a Senior Account Manager oversees everything (Ale, 2026-12-17). Roster had one Admin role, so it now has three manager roles plus Scribe:

- Senior Account Manager and Senior Chief Scribe: every Division, every permission (scheduling, editing directories, settings, the team). Ale is the Senior Chief Scribe; the existing Admin became one in migration 0009.
- Chief Scribe: scheduling only (Shifts, Weekly Patterns, Open Shifts, approvals, time off, Tasks, metrics), limited to the Sites in their Divisions. Directories are read-only; to change a Site, Provider or Scribe (e.g. a provider's schedule changed) they send a Change Request, which becomes a Task and a notification for the senior roles.
- Scribe: the Scribe Portal only (docs/adr/0009).

Permissions live in one table in packages/shared/src/access.ts, used by the API (which enforces them) and the web app (which hides what a role can't use). Division scoping is server-side in apps/api/src/auth/scope.ts; out-of-scope rows answer 404. A Site with no Division is visible to senior roles only. Managers are invited by email in Settings > Team and sign in with Google; removing one signs them out and keeps the account row (uploads, emails and Tasks point at it). Nobody changes their own role; anyone on the team can add a Senior Account Manager, but only a Senior Account Manager can change or remove one.

Considered and rejected: per-permission checkboxes per person (more to manage than the org needs) and scoping Scribes by Division (Scribes pick up shifts at any Site, docs/adr/0009).
