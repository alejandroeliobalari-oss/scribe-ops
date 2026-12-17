# Portal extras, Call-outs, Blackout Dates and weekly unavailability

Ale asked to build every idea on the ideas page (2026-12-17). Workstream 5 (scribe portal and time off) extends docs/adr/0009 and docs/adr/0012:

- **Planned versus last-minute.** A Short Notice request starting today or tomorrow is a **Call-out** (Settings > Time off rules: same day, or within 1 to 3 days). Ale chose that same-day call-outs follow the Short Notice rules, so the Scribe's Shifts are still Posted for instant pickup and the request is approved once all are covered. The differences: the Chief Scribe of each Provider is notified at once and recorded as Coverage Owner to help, managers can't deny a Call-out (someone calling out sick isn't asking permission), and Blackout Dates don't stop it.
- **Blackout Dates** block planned requests (Advance and Short Notice) that overlap them, for everyone or one Division. Not a Closure (docs/adr/0013): Shifts still happen. Chief Scribes add them for their own Divisions; senior roles for anyone.
- **Configurable rules.** The 2-month Advance threshold (Ale's rule) is now a setting, default 2. The 30-day leave of absence limit stays fixed because it is Workday policy. Requests touching no Shifts are still approved at once.
- **Recurring Unavailability comes back as a warning only** (Ale's card, 2026-12-17). docs/adr/0012 removed date-based Unavailability in favour of Time Off Requests; this is a different, weekly thing for school or a second job. It shows on the admin calendar and as an "unavailable" Shift Warning, and never blocks a pickup or assignment.
- **Preference Documents in the portal.** docs/adr/0009 kept them admin-only. A Scribe now sees and opens the documents of the Provider for their next Shift (the Prep Card), and may download a Provider's documents only while they have a Shift with that Provider ending in the last 7 days or later. Site Info (entrance, parking, clinic contact, EHR) is shown the same way.
- **Calendar Link.** A public iCalendar feed per Scribe at `/api/feeds/scribe/<token>.ics`; the random token is the secret, stored as is so the portal can show the link again, and resetting it revokes the old one. It holds Provider, Site and times only.
- **Spanish.** The portal's own text goes through one `t()` helper (apps/web/src/lib/i18n.ts) with English as the key. Spanish was drafted by AI; a native speaker should review it. Shared badges and Shift Warning texts are still English.
- **Offline schedule.** A service worker (apps/web/public/sw.js) caches the app shell and the Scribe's own schedule reads; sign-out clears the data cache. Workstream 6 adds push handlers in sw-push.js.

Considered and rejected: blocking pickups that clash with Recurring Unavailability (Ale chose warning only), and a separate approval step for Call-outs (it would contradict Ale's same-day rule from docs/adr/0012).

## Addendum: matching provider language and gender needs

Ale clarified (2026-12-17) that "Spanish" and "gender preference" mean provider needs: some providers need a Spanish-speaking scribe, and some prefer a female scribe. Scribes now record languages spoken and gender (directory only, admin-edited). A mismatch is a "needs" Shift Warning. Ale chose (decision card, 2026-12-17) that it blocks portal pickups (request and claim, 409 `needs`), which supersedes ADR 0012's "information only" for these two fields. Admins can still assign anyone, with the warning shown, and "Who could cover?" lists matching scribes first. A gender not on file counts as not matching, so fill it in for scribes who cover those providers.
