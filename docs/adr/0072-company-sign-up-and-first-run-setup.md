# Companies start themselves, then follow a setup checklist on Today

Multi-company workstream M4, 2026-12-22. Migration 0080. A person starts a company at `/start` ("Start Roster for your team") without anyone at Roster doing anything, and Today shows what to set up.

Ale decided (question cards, 2026-12-22): sign-up is open to anyone with a Google account, with no invite code, and one email belongs to one company. Earlier (2026-12-20): setup asks who the company schedules staff for before it asks about kits or structure (docs/adr/0070).

## Signing up

- `/start` lives on the shared address, or the only address of a single-address site. A company's own address sends people there. The sign-in page links to it only on the shared address, so ScribeAmerica's sign-in page is unchanged.
- "Continue with Google" is the normal sign-in with `?for=start`, remembered over the trip in the `so_oauth_for` cookie. The callback then leaves a ticket (`auth_handoffs`, kind `signup`, one hour, stored hashed) instead of a session, because the person is in no company yet.
- The form asks for a name, an address (filled in from the name, checked as it's typed, with a free one offered when it's taken) and a time zone (the browser's). `createCompany()` makes the company, its first Senior Account Manager and its setup row in one batch. With company addresses on, a handoff code starts the session on the new address; otherwise the session starts right there.

## Keeping it from being abused

- A verified Google email, always. Address checks need the ticket, so nobody can list companies without signing in.
- An email that is already a manager's, client's, provider's or worker's work email in any company can't start another. The page says so without naming the company, and only to the email's verified owner. The uniqueness across companies itself is a follow-up in the database (docs/adr/0067 allowed one email in several).
- Five companies an hour from one network, and 20 tries an hour from one account. The network is counted last, so fixing a form in a shared office doesn't use it up.
- A ticket works once. It is marked used in the statement that checks it, so pressing twice makes one company, and it is given back if the company wasn't made.

## Setup

- `company_setup` has a row only for companies that signed up. No row means no setup, so ScribeAmerica sees nothing and there is no flag.
- Six steps are read from the company's own data in one query (it has a logo, groups, a site, a worker, a second manager, a connected Google account) and two from their answers. So doing the work anywhere ticks the step, and nothing drifts. `marks` holds only what a manager said by hand: done, or skipped. Both kinds of step can be skipped and put back.
- "Skip the rest" puts the list away, with Undo, and Settings > Company brings it back.
- While setting up, a strip on each step's page says which step it is and ticks as the work is done, the Calendar shows how far setup is, and empty pages link back to the step that fills them. All of it depends on `settingUp` in `/api/me`, sent only to people with the settings permission.
- The older "Set up Roster" line on the Calendar stays for companies that never had this setup, and stays out of the way of those that did.
- `setupProgress()` gives the owner console (docs/adr/0071) each company's count and next step.

## Also fixed

A new shift with no notes was refused: the form sends `notes: null` and the API accepted only text or nothing. `ShiftInput.notes` now accepts null, as the shift edit already did.
