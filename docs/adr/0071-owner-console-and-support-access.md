# Owner console for Roster staff, and support access a company turns on

Multi-company workstream M5, 2026-12-22. The people who run Roster need to see every company, stop one that shouldn't be there, and help one that asks, without being anyone's manager. Migration 0076 (new tables only).

Ale's choices, both on cards on 2026-12-22:

- Support sees inside a company "Only when the company grants it": time-limited, and every view is logged and shown to the company.
- "Anyone, open sign-up": anyone can start a company, so there are no invite codes. The console has a Sign-ups page instead, with Suspend on each row.

## Who is staff

- `ROSTER_STAFF_EMAILS`, a Worker secret with emails separated by commas. Unset, `FIRST_ADMIN_EMAIL` is the only staff member. No company can add staff, and there is no screen for it.
- Staff sign in at `/owner` with Google. It's a separate session (`staff_sessions`, its own cookie), so being staff gives no access to any company, and a company's manager gets nothing at `/owner`. The list is checked on every request, so taking an email off it signs that person out.
- With `ROSTER_DOMAIN` set, the console answers only on the root address.
- Everything staff change or open is written to `owner_log` (the Staff log page). It belongs to Roster and is never in a company's export or backup.

## Suspend, close, export

- **Suspended**: nobody can sign in, open sessions stop at the next request, public links and calendar feeds stop, scheduled jobs and queued messages skip the company. Nothing is deleted, and Resume puts it all back.
- **Closed**: the same stop, for a company that is leaving. Staff type the company's name first. Its data stays until someone removes it by hand; Reopen works.
- **Export**: the same zip a company can download for itself, and the company's activity log records it.
- New jobs that walk several companies use `inActiveCompany` / the active list in `apps/api/src/company/active.ts`.

## Support access

- A manager who can change security settings turns it on in Settings > Security, for 1 hour, 4 hours, 1 day or 3 days, with an optional note. One grant at a time. End it early and support is out at the next click, because every request checks the grant again.
- Staff press "Look inside" on the company's page. A one-time code (the `auth_handoffs` table from ADR 0067) opens the company's own address in a support session.
- Read only. Chat, messages, email, files, exports, backups, sign-in security and personal AI tools stay closed even then (`CLOSED` in `apps/api/src/owner/support.ts`). A new route with private content goes on that list.
- Each address opened is kept in `support_views` with who, how often and when, and shown on the same card in Settings. A bar over every page tells staff whose company it is and how to leave.

## App-wide alerts

A stopped job, an error outside any company, or a Cloudflare limit used to go to the senior managers of every company. With more than one company that tells customers about each other, so these go to staff: a bell notification (and an email where there was one) through the company where that staff member is a manager. If no staff member has such a login, the companies get the alert as before, so nothing is lost.

## Active workers

People with a published shift in the last 30 days: the number a price would use. Nothing is charged and there is no billing.

## Considered

- **Staff as a role in one company**: one mistake in a role check would open every company. A separate session can't be mixed up.
- **Always-on support access**: simpler for support, but Ale chose the company's say.
- **Letting support make changes**: a change by someone outside the company is hard to explain later. Support can say what to click.
- **React Bits**: nothing for a console was missing. The pages use the existing table, card, alert and field components.
