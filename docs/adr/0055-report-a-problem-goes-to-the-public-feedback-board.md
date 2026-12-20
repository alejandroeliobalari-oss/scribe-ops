# Report a problem goes to the public feedback board

Until now, "Report a problem or idea" (EVE5, docs/adr/0043) filed a GitHub issue in the change inbox, or made a Task when GitHub couldn't be reached. `GITHUB_INBOX_TOKEN` was never set, so every report became a Task.

On 2026-12-19 Ale decided that reports go to a **public feedback board** instead (plan: https://claude.ai/artifact/2x67ZkqdpdnngNbdJnMJco). The board and Ale's owner portal live in a separate private repository (`roster-hq`) with their own Worker and database. Roster's only link to them is sending reports.

## What Roster does

- The form says the report is posted publicly once it's reviewed, without the sender's name, and asks for no scribe, provider, site or patient names. The patient-info check (`patientSafe`, `NoPatientInfo`) stays.
- The report is saved in `problem_reports` as before. The screenshot stays there, for managers only, and is **never** sent.
- Roster writes an **AI scoped version** with the Workers AI model it already uses (`scopeReport`, `apps/api/src/ease/feedback-board.ts`): a title, the problem in one or two lines, what would change, and what's not included, with names taken out. When the AI is missing or fails, `scoped` is null and Ale writes it in the owner portal.
- Roster sends one signed message to the intake and reads only the status. It never reads anything else back.
- The GitHub issue path, the Task fallback and `GITHUB_INBOX_TOKEN` are gone.

## Intake contract (agreed with roster-hq)

- `POST $FEEDBACK_INTAKE_URL` (Worker var, full address; live: `https://hq.alejandro6032.workers.dev/api/intake/reports`).
- `X-Roster-Timestamp`: unix seconds. `X-Roster-Signature`: `v1=` + lowercase hex HMAC-SHA256 of `` `${timestamp}.${rawBody}` `` keyed with the Worker secret `FEEDBACK_INTAKE_SECRET` (the same value in both Workers). The intake rejects timestamps more than 5 minutes off.
- Body: `FeedbackIntakePayload` (`packages/shared/src/ease.ts`): `version: 1`, `reportId` (idempotency key), `company {id, name}`, `kind` (`bug` | `idea`), `original`, `scoped` or null, `page`, `device`, `sentAt`. Company, page and device are shown only in the owner portal.
- Never sent: the reporter's name, email or user id, and the screenshot.
- 201 stored and 200 duplicate count as sent. 400, 401 and 413 are permanent (`board_status = failed`). Anything else, and network errors, are retried.

## Retries

`problem_reports.board_status` is `pending` until the intake has it. The hourly job (`cron feedback board`, on the existing `0 * * * *` trigger) sends up to 20 pending reports, oldest first, and marks reports older than 14 days failed. Without the URL or secret, reports simply wait. The scoped version is written once and kept, so retries don't call the AI again.

Reports sent before this change are marked failed by migration 0060 and never go to the board, because the old form said names of scribes and providers were fine.

## Setup

`wrangler secret put FEEDBACK_INTAKE_SECRET --env production`, with the same random value (32+ characters) set in roster-hq.
