# Provider cancellations are a cancel reason with a notice time

Ale asked (2026-12-18) for a way to record that a Provider cancelled their clinic, same day, prior day or with notice, and to see which Providers cancel.

- A cancelled Shift now records why (`shifts.cancel_reason`: provider_cancelled, provider_out, site_closed, holiday, other), when (`cancelled_at`) and, for a Provider cancellation, when the Provider told us (`cancel_notice_at`). Restoring the Shift clears all three. Older cancellations have no reason.
- "Cancel shift" on the shift dialog asks why. Provider cancelled clinic is the default, told us now; the manager can change the time. The Notice (Same day, Prior day, Advance, plus hours) is worked out from the Shift's start in its Site's time zone, never stored (packages/shared/src/cancellations.ts).
- Several days at once: Provider out of office with "The provider cancelled their clinic" ticked stores `closures.notice_at` and stamps every Shift it cancels as a Provider cancellation. Without the tick it stays a planned absence (`provider_out`). Holidays and Site closures stamp their own reasons.
- Cancelling with a reason tells the assigned Scribe (urgent when it's today). The calendar's quick menu and bulk edits still cancel without a reason ("other") and without a notice, as before.
- Reports, Provider cancellations (`GET /api/metrics/provider-cancellations?from&to`, managers, scoped like other metrics) lists them with totals per Provider and by notice, and the scribe hours lost. Both tables export.
