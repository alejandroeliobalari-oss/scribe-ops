# Time Off Requests replace Availability and per-shift time off

Ale asked (2026-12-17) to replace the Availability section with time off requests. A request covers fewer than 30 days (per request); 30 days or more is a leave of absence, which Scribes request in Workday, so the portal refuses it and says so. Every request goes to the Chief Scribe of each affected Provider's Division (the senior roles when a Provider has no Chief).

There are two kinds, decided by the first day off:

- **Advance** (at least 2 calendar months from today): approved at once. The Scribe's Shifts in the range become Open Shifts and the Provider's Chief Scribe is recorded as the Coverage Owner, who fills them from Open Shifts as usual.
- **Short Notice** (less than 2 months, including same-day call-outs, Ale's choice): the Scribe keeps the Shifts, which are Posted for pickup with optional Precharted, a Personal Incentive (paid by the Scribe, shown apart from company bonuses) and notes about the Provider. The portal builds a WhatsApp group-chat post for them. Any eligible Scribe takes one straight away with no manager approval; In Training, On Probation and conflicts still block. The request is approved when the requester holds none of its Shifts any more, whether Scribes took them or a manager reassigned them. The Scribe can withdraw it, or a manager deny it, while it is still finding coverage; Shifts nobody took return to the Scribe.

A Shift is in a request when its Site-local date falls in the range. Pending and approved requests show as Shift Warnings, replacing Unavailability (dropped with its table in migration 0013; there was no production data). Ordinary Posted Shifts (not for time off) still need a manager to approve the handoff.

Providers get a language (e.g. Spanish) and a scribe gender preference, overridable per Shift. Both are information only, shown wherever a Shift is offered; they never restrict who can pick up (employment-law caution, check with Ale before changing that).

Considered and rejected: keeping per-shift Drop Requests for time off (Ale wants date ranges with the two notice rules), and a manager approval step on Short Notice pickups (Ale: approved once a covering scribe agrees).
