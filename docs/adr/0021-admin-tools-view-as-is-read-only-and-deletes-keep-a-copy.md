# Admin tools: View as is read-only, cover and Division limits change who and what, deletes keep a copy

Workstream 8 adds search and a command palette (ADM3/ADM4), View as (ADM5), Cover when away (ADM6), Settings by Division (ADM7) and Restore deleted records (ADM9). Each is a Feature Flag that starts off.

**Search** (Cmd-K or the sidebar Search) looks through Scribes, Providers, Sites, Tasks and the next 14 days of shifts of the best-matching people and Providers, within the manager's Divisions. It reads names and labels only, never shift notes. The palette is where later commands go (the plain-English command bar plugs in through `palette-extras.ts`).

**View as is read-only.** A Senior Chief Scribe or Senior Account Manager picks a manager; the web app sends the `x-roster-view-as` header and the API loads that person's session instead, with their role, permissions and Divisions. Any request that isn't a read is refused (`403 read_only`), so nothing can be changed while viewing as someone, and starting is written to the Activity log. Only people who have a sign-in can be viewed as. The choice lives in the browser tab only (sessionStorage), so closing the tab ends it.

**Cover when away** is a dated delegation from one manager to another. While it runs, `notify()` also sends the away person's notifications to the cover, and an away Chief Scribe's Divisions are added to the cover's scope, so they can approve requests. Managers can set their own cover; Senior roles can set anyone's.

**Settings by Division** overrides the weekly and daily hours limits (and an announcement group) for one Division. Shift warnings use the Division of the shift's Provider; everything else keeps the org setting.

**Deletes keep a copy for 90 days.** Deleting a shift, a Provider or a Task first stores the row (and a Provider's Sites) in `deleted_records`, without patient information because none is stored. Restore puts it back with the same id, refusing when its parent (Site, Provider, scribe) is gone or the id is in use. The nightly trigger purges copies older than 90 days. Preference documents of a deleted Provider are not kept.

**User type switcher (2026-12-20, supersedes "read-only" above).** Ale uses View as to develop and test Roster as each user type, so it is now a dev tool:

- It exists only where the Worker var `USER_SWITCHER` is `"1"`: local (top-level vars in wrangler.jsonc) and staging. The live site never sets it, so there the view-as header is ignored, the view-as routes answer 404, `/me` has no `userSwitcher`, and no switcher, palette entry or "See what they see" button shows.
- Where it exists, a Senior Chief Scribe or Senior Account Manager acts fully as the other person: writes are allowed and save as them, and the Activity Log entry is theirs with "(real person acting as them)" beside the name. Chat posts, reads and live updates work as them too.
- Switching is by user type: the account menu's "See Roster as" row and the bar at the top list Senior Account Manager, Senior Chief, Chief Scribe, Scribe, Client and Provider team. Picking a type acts as the person last picked for it in this browser, else the first by name; a type with nobody else who has a sign-in is greyed out. The switcher's own calls go as the signed-in person (`api(..., { asMe: true })`). First-visit tours stay closed while acting as someone. The choice is still per tab (sessionStorage).
