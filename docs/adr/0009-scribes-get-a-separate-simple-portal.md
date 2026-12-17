# Scribes get a separate, simple portal; the admin app stays admin-only

Roster is meant to replace the Humanity features the team relies on, so it can become the internal tool (Ale, 2026-12-17). Scribes sign in with Google as before (invited by work email) but only ever see a small portal with two screens: their schedule, and shifts to pick up. There they request or claim Open Shifts, Post one of their own shifts for another Scribe to take (they keep it until someone else gets it), and ask for time off (a Drop Request; on the shift's day it's a call-out). Every other API route is admin-only; the portal's API lives under /api/portal and is plain JSON so the same API can serve simple iOS and Android apps later.

Who may pick up: any active Scribe at any Site, except one In Training (before their Solo From date) or On Probation. Site Training no longer limits pickups; it only orders the Admin's assign list. The Admin approves Shift Requests, handoffs of Posted Shifts and time off; First Claim shifts go to the first eligible Scribe. When a Scribe gets a shift they picked up, the app emails them a confirmation, the Provider gets the usual Provider Notice, and the Scribe who posted it hears who took it (Settings > Email > Pickup emails).

This replaces a same-day decision to make Roster admin-only, which removed scribe sign-in altogether.
