# One menu entry per job; less used pages fold away

Round-three ideas, workstream 9 (EVE1 Simplify the menu). Ale picked it on 2026-12-19. No migration. Written against main after waves 1 and 2 (PR 95, PR 93).

## What changed

- The admin menu had 31 entries plus Settings. It now has 16 plus Settings. No page was removed and no address changed: pages that do the same job sit under one menu entry as **sections** (`sections` on a `NavItem` in `apps/web/src/routes/nav.ts`).
- A menu entry goes to its own page. Every page of an entry shows a row of links to the others above the page (`layouts/menu-sections.tsx`, a `nav` named "<entry> pages"). Links, not tabs: each page keeps its own address and its own tabs.
- The entry is highlighted on any of its pages (`isMenuActive`), and its badge adds up its pages' counts (`menuCount`).
- When someone can't open an entry's own page but can open one of its sections, that section leads the entry under the entry's menu name (`navFor`). Example: `team` without `settings` sees "System and data" leading to Activity.

| Menu entry | Pages under it |
| --- | --- |
| Today | Today |
| Calendar | Calendar, Regular schedules |
| Coverage | Coverage, Open shifts |
| Approvals | Approvals, Suggested changes, Profile changes |
| Tasks | Tasks (Task rules stay a link on the page) |
| Time and attendance | Time off, Time cards, Attendance |
| Scribes | Scribes, Onboarding and people, Training, Intro meetings |
| Providers | Providers |
| Sites | Sites |
| Clients | Clients, Organization |
| Chat | Chat |
| Broadcasts | Broadcasts, Automatic emails |
| Scribe portal | Scribe portal |
| Metrics | Metrics, Reports |
| Leadership | Leadership |
| System and data | System health, Activity, Import and export, Sheets |

Groups: daily work (no heading), People and places, Messages (was Outreach), Reports. "Schedules and time" is gone: Regular schedules sits under Calendar and Time and attendance with the daily work.

## Saved choices keep working

- Pins, phone tabs, the start page (EVE10), `g` shortcuts and the command bar all use page ids, and every page keeps its id. `navPages()` lists entries and sections, so any page can still be a phone tab, a pin or the start page.
- The phone tabs default stays Today, Calendar, Open shifts, Approvals (Ale's pick). A tab for an entry lights up on its section pages unless one of those has its own tab.
- The feature usage report (TRU2) keeps counting by page id, so before and after compare.

## Less used (EVE1 with TRU2)

- `GET /api/follow-up/usage/mine` returns the admin page ids anyone in the caller's role opened in the last 30 days, and `ready` once Roster has 30 days of views.
- When ready, entries none of whose pages the role opened move to a "Less used" group at the bottom of the menu (`foldLessUsed`). Nothing is hidden: the group is there, the command bar finds every page, and pinning a page keeps it in place.
- Never folded: Today, Calendar, Coverage, Approvals, Tasks, Settings, pinned pages and the page you're on.
- Before 30 days of data nothing folds, so a new install or a quiet week can't empty the menu.

## Scribe portal

- Audited, unchanged: it already has five tabs (Schedule, Pick up, Chat, Requests, Me) with sub-pages linked under Chat, Requests and Me (UI round 3 W9). Wave 1 and 2 portal features (For you, more hours, check-out, shout-outs, first week, confirm details, confirmations) live inside those tabs.

## Not done

- No page merged into another page's code. Merging Open shifts into a Coverage tab, or Tasks into Approvals, would move hundreds of lines and their e2e tests for little gain over the shared link row; revisit if usage shows people still get lost.
- Ale confirms the grouping in a GitHub issue; regrouping is a one-file change in `routes/nav.ts`.
