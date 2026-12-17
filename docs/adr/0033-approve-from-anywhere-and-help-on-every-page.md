# Approve from anywhere, help on every page, and a phone speed pass

Round two WS9 (Ale, 2026-12-17) picked: approve from any notification (COM2), bulk approve (MOB1), swipe to approve (MOB2), a phone speed pass (MOB3), home screen shortcuts (MOB4), a large text check (MOB5) and a help drawer on each page (LIV7). They ship switched on with no feature switch.

**One action shape everywhere.** A notification's one-tap actions are POSTs to the endpoints the manager pages already use (`notifications/actions.ts`, `approvalActions(base)` gives `base/approve` and `base/deny`). Call-outs, pickups and overtime already had them; time card corrections, Shift Swaps and Short Notice time off now do too. The bell, the phone notification (`sw-push.js`) and the Approvals page all go through the same scope checks and the same "already handled" 409, so no rule lives in two places.

**Short Notice time off: OK or Deny** (Ale's choice on the decision card, 2026-12-17). Short Notice time off never needed approval: the Scribe finds coverage and it is approved once every Shift is picked up (docs/adr/0012). Managers still think in approve/deny, so the notification offers OK and Deny. OK (`POST /api/time-off/:id/approve`) changes nothing for the Scribe; it sets `decided_by` while the request is still `finding_coverage`, which takes it off the Approvals list (`TimeOffView.okayed`). Advance requests stay approved at once, Call-outs keep their own flow, and a Leave of Absence is still decided in Workday, so none of those get buttons. No migration: `decided_by` already existed.

**Approvals page** (`/approvals`, in the phone tab bar as "Approve"). It is built in the browser from the lists the other pages already load (pickup requests, time cards, swaps, time off, call-outs, and overtime for senior roles), so it adds no API. Bulk approve sends the same POSTs one at a time: the API keeps its checks, approving one pickup closes the others for that Shift, and the result says how many were approved, already decided or refused. Only one request per Shift can be ticked, and Tick all leaves out rows with Shift Warnings so those get a look first. Swipe right approves and left declines; a swiped row waits 4 seconds with Undo before it is sent (leaving the page sends it). Buttons do the same as swipes, so keyboard and screen reader users never need to swipe.

**Help drawer.** `features/help/help-content.ts` holds a short "How this works" per admin path in GLOSSARY.md terms. AppShell provides it and PageHeader shows the button, so a new page gets help by adding one entry; a path without an entry shows no button. The scribe portal has no provider, so no button there.

**Speed pass.** Measured with a source map of the production build: the first download was 679 KB (211 KB gzip), of which 30 KB was the Spanish strings, 14 KB the System health page, plus the admin shell, booking page and What's new loaded for everyone. Now Spanish loads only for Spanish speakers (before the first paint, so English never flashes), and the admin shell, System health, booking page and What's new load on demand. First download: 549 KB (170 KB gzip), 19% less; the rest is React, React Router, TanStack Query, Zod and tailwind-merge. `useSignOut` moved to `lib/sign-out.ts` so the portal doesn't pull in the admin shell.

**Shortcuts.** The manifest offers Clock in (`/?go=clock`: the portal scrolls to and focuses the Clock card, or says there is no shift to clock in to), Pick up, Time off and Approvals. They are shared by both apps; a manager's Clock in just opens the Calendar and a Scribe's Approvals opens their schedule.

**Large text.** At 200% root text (about Android's largest font size) at 390 px, four things overflowed: the portal tabs (now scroll sideways), the What's new panel, the Clock card's selects and the pickup buttons. An e2e test checks every portal page for sideways scrolling at that size.

Considered and rejected:
- A server `/api/approvals` endpoint: a second copy of six lists' scope rules.
- One bulk endpoint per kind: same reason; sequential calls are fast enough for the handful a chief approves at once.
- Approve with no undo on swipe: a slip on a phone would assign the wrong Scribe.
- A migration for time off "acknowledged": `decided_by` already says who looked at it.
