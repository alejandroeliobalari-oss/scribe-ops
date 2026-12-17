# Scribes get a Home Division; Chief Scribes edit their own and ask other divisions for changes

Ale asked (2026-12-17) for a scribe directory and a profile page with everything specific to a scribe, for both managers and scribes, by permission level: the Senior Account Manager, the Senior Chief Scribe and Chief Scribes all see every scribe, but a Chief Scribe manages only the scribes in their own division. To change a scribe in another division, they send a request through the app to that division's Chief Scribe, who approves or declines it.

Until now Scribes belonged to no Division (docs/adr/0011) and only senior roles edited them. So:

- Each Scribe has one **Home Division** (`scribes.division_id`, migration 0024). Only senior roles set or change it. It decides who manages the Scribe; it does not limit where they work: Scribes still pick up Shifts in any Division and at any Site (docs/adr/0009).
- Senior roles edit every Scribe. A Chief Scribe edits the Scribes whose Home Division they manage (details and Site Training). Scribes with no Home Division are senior-only. Adding new Scribes stays with senior roles.
- For any other Scribe, a Chief Scribe edits the same form and presses "Ask to change". Roster stores a **Scribe Change Request** with only the fields that differ, the values at the time of asking (for the diff) and an optional note (`scribe_change_requests`). It goes to the Chief Scribes of the Scribe's Home Division, or to the senior roles when that Division has none. Senior roles may always decide. Approving applies the change; declining changes nothing; the sender can withdraw it while it waits. Both sides get a notification. Moving a Scribe to another Division is not requestable.
- Every manager gets a **Scribe profile** page (`/scribes/:id`): contact, Home Division and its Chief Scribes, employment and training dates, languages and skills, Site Training, upcoming Shifts, a 30/90-day record, People tools, and the change-request history.
- Scribes get a **Scribes** tab in the portal listing active colleagues with name, Home Division, trained Sites, languages and work email only (no phone, personal email, LDA or probation), and an **On file** section under Me with their own record, read-only.

All of it is behind the `scribe_profiles` feature flag (docs/adr/0015). With it off, Roster behaves as before: Chief Scribes are read-only and use "Suggest a change", which makes a Task for the senior roles. No patient information is stored: the note is checked like every other free-text field (docs/adr/0004).

Considered and rejected: working out the Division from the Providers a Scribe usually works with (changes on its own, no clear owner); several Divisions per Scribe (two owners for one record); and keeping change requests as free-text Tasks (the approver would retype the change).
