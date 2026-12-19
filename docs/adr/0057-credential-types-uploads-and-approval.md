# Credential types with expiry, worker uploads and manager approval

Readiness WS3, 2026-12-19 (plan: "Readiness, set up in Settings"). Ale chose: readiness lists are editable in Settings (Q16), a worker's upload counts only after a manager approves it and issuer checks are a later paid add-on (Q8), new customers bring credential dates in from a spreadsheet on top of the Humanity import (Q7), and ScribeAmerica runs on the same code path with today's behaviour unchanged (Q3). Migration 0062 (0060 and 0061 are left for the readiness org-structure and training-steps workstreams running at the same time; whoever merges second renumbers).

## Credential Types grow from Requirement Types

- `requirement_types` stays the table (the code keeps the name; the UI says **Credentials**). New columns: `worker_may_add` (managers only, or the worker too) and `upload_required` (a worker's entry needs a photo or PDF). Expiry (`renewal_months`, null = never) and warning days (`remind_days_before`) were already there.
- Both new switches default off, and the starter list sets them off, so ScribeAmerica's five credentials stay managers-only with no document, exactly as before.
- `PATCH /api/people/requirement-types/:id` takes `RequirementTypePatch` (no defaults), so renaming a type never resets a switch. An empty patch is a 400.

## Only approved credentials count

- `scribe_requirements` holds only approved entries: a manager's own entry (as before), an approved worker upload, or an import. New columns: `source` (manager, worker, import) and the document (`r2_key`, `file_name`, `content_type`, `size_bytes`).
- A worker's entry is a row in `credential_submissions` (pending, approved, declined, withdrawn). It never counts while pending: everything that reads credentials (People > Credentials, onboarding "needed to start", Today, automation rules, later shift rules) reads `scribe_requirements` only. Expired entries already show as Expired.
- One pending entry per worker and type: a new one withdraws the older one and removes its file.
- Approving copies dates and document into `scribe_requirements` and removes the old document. Declining keeps the reason for the worker and deletes the file (nothing unapproved stays in storage). Two managers deciding at once: the status-guarded update lets one win, the other gets 409.
- Who decides: the same rule as editing a scribe (ADR 0023) inside the client wall (ADR 0035): senior roles for everyone they see, a Chief Scribe for Scribes in their Divisions. The list (`GET /api/credentials/submissions`) only shows what this manager may decide. New entries notify senior roles and the worker's Division chiefs (`credential_submitted`); the worker hears the outcome (`credential_decided`). They show on the Approvals page as "Credentials".

## Documents and file storage

- Files go to the `DOCS` R2 bucket at `{org}/credentials/{scribe}/{submission}/{name}`: PDF, JPEG, PNG, WebP or HEIC, up to 10 MB, with the patient-info guard and a "no patient information" tick (ADR 0004, 0015). Served `private, no-store`, `nosniff`, only to a manager who may see the Scribe.
- The live site has no R2 bucket yet. Without one, `GET /api/portal/credentials` says `uploadsOn: false`: dates-only entries still work, a type that needs a document asks the worker to show it to their Chief Scribe, and nothing breaks. Turning on R2 later needs no code change.
- Deleting a Credential Type removes its documents from storage; the rows go by cascade.

## Expiry reminders

The daily people job (attendance/cron.ts) already warns the worker and senior roles inside the warning days and after expiry. Now: a worker whose renewal is already waiting for approval isn't nudged again (managers still are), and for self-serve types the message says to add the new one under Me > Credentials.

## Spreadsheet import

The scribe (employees) import takes two optional columns per Credential Type: date done and expires (`cred:<typeId>`, `credx:<typeId>` in the mapping, pre-filled from headers like "TB test" and "TB test expires"). Dates are read like start dates (ISO, US style, Excel serials). An imported date counts as on file (`source = import`). Unlike other imported details, a credential date may replace Roster's when it is later (a renewal); an earlier or equal one is left alone. Unreadable cells are left out and named in the preview.

## Not now

Issuer checks (paid add-on, Q8); shift rules that block or warn on missing credentials (WS5); custom roles deciding approvals (WS2).

## UI

Settings > Attendance and people > Credentials (two new switches); Me > Credentials in the portal (status, expiry, add a newer one, take back); scribe profile Credentials (document link, "new one to approve"); Approvals; Import. The file drop uses React Bits Pro's forms-7 dropzone styles through the kit (`components/ui/file-drop.tsx`, ADR 0054).
