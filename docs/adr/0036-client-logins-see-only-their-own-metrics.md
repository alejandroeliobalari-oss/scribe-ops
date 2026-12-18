# Client logins see only their own metrics

Ale asked (2026-12-18) for a login for our Clients (e.g. a practice manager at University of Miami) so they can see how much they rely on scribes: hours by day, week and month, which Providers, Divisions and departments use scribes most, and the numbers that show the value of the program. Ale chose "metrics only".

- A new role, `client`, with `users.client_id` naming its one Client. Senior roles (the `team` permission) add and remove Client logins on the Clients page; the person signs in with Google like a manager. A Client login whose Client is deleted can no longer sign in.
- A Client login sees one page, the client dashboard (`GET /api/client-portal/dashboard`). `requireUser()` with no roles refuses a Client, so every existing and future route is closed to them unless it names `client` (or uses `requireSignedIn()`, kept for `/me` and the person's own sessions). They get no live updates, chat, bell or What's new.
- The dashboard shows counts and Provider, Division, department (Provider specialty) and Site names. It never shows Scribe names, pay, attendance points, personal details or anything near patient data. "Scribes on your team" is a count.
- A Client's Shifts are those at its Sites plus those of Providers in its Divisions. Drafts and cancelled Shifts don't count; dates never run past today. Scribe hours are the scheduled length of covered Shifts. On-time starts come from clock-ins (excused ones left out).
- Managers preview any Client they can see at `/clients/:id/dashboard`; View as a Client login shows exactly what they see.
