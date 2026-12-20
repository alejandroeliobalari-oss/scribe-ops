# Custom org structure: each company's own levels, and the wall at any level

Readiness WS1, 2026-12-19. Ale decided (planning thread "Plan how to sell Roster", Q9, Q10, Q17) that customers build any org structure, with their own levels, and pick which level walls workers apart, or no wall. ScribeAmerica runs on the same code path and must see no change (Q3). Migration 0061.

## Shape

- **Levels** (`org_levels`): an ordered list, top first, each with a singular and plural name. Two are anchored because the rest of Roster hangs off them:
  - the **Division** level is always the lowest: Providers, Chief Scribes and Home Divisions attach to its groups, which are the rows of `divisions` (same id);
  - the **Client** level: its groups are the rows of `clients` (same id), so client logins, client pages and reports keep working.
  Both can be renamed, not removed. Any other level is the company's own (Region, Health system...), can go anywhere above Division, be reordered and be removed.
- **Groups** (`org_nodes`): a tree. A group's parent is at any higher level, not necessarily the one just above, so a new level can be added without placing everything in it. No parent = not placed yet (as unplaced Divisions were).
- **Sites** (`site_nodes`) attach to one group at any level, or none (open to everyone, as before).
- **Managers** (`manager_nodes`) are assigned to groups and reach everything under them: a Chief Scribe given a Region runs every Division in it.

## The tree is the source of truth; the old tables follow it

`structure/service.ts` keeps `divisions.client_id`, `client_sites`, `manager_divisions` (Chief Scribes: every Division they reach) and `manager_clients` (Senior Chief Scribes: every Client they reach) in step after every change (`syncDerived`). About 250 places read those tables; none had to change. The Team page's Divisions, the Clients page's Clients, Sites and Divisions, handover and access review now write through the service.

An org gets its structure the first time it's needed (`ensureStructure`): Client > Division, walled by Client, with a group for each Client and Division and its Sites and managers attached. Rows added to the old tables some other way (seed, import, tests) get their groups on the next call. The migration only adds tables, so production changes nothing until someone opens Settings > Structure.

## The wall (generalizing docs/adr/0035)

- One level walls workers apart (`org_levels.walls`), or none. Nothing is walled until that level has a group. A Site attached above the wall level is shared by the groups under it, so open to all of them.
- `loadWall` answers two questions: by **"wall"** (who meets whom: Sites, Shifts, Scribes, chat; `wallScopeOf`, `siteGroup`, `divisionGroup`) and by **"client"** (which real Clients someone handles: client pages, reports, client logins; `clientScopeOf`, `siteClient`, `divisionClient`). With the wall at Clients, the default, they are the same maps, so every answer is as before. Off the Client level it reads the tree (two more small reads).
- A Senior Chief Scribe's wall groups come from their assigned groups (what each reaches at the wall level); a Chief Scribe's from their Divisions.
- Chat: home chats follow the wall. At Clients, one per Client (as before); at Divisions, each Division's channel is the home chat; at a company's own level, one per group there (`chat_channels.node_id`). Home chats of groups no longer walled are archived and come back if the wall returns. The Main chat is archived while the wall is on. A topic channel kept to a Client, when the wall sits below Clients, is held to people who see everything (fails closed).

## Who may change it

Settings > Structure (team permission). Changing levels, groups and Sites needs every Client in view. Moving the wall decides who sees whom, so only senior managers who see every Client may (Ale is a Senior Chief Scribe). Assigning Senior Chief Scribes stays with the Senior Account Manager, as on the Clients page. Changes are in the Activity Log.

## Left for later

- Custom roles and their reach (WS2) replace the fixed manager roles; until then a Senior Chief limited by groups only below the Client level is limited in chat and directories, but provider scope still goes by Clients.
- Words (WS6): "Client", "Division" and "Chief Scribe" in the rest of the UI don't follow renamed levels yet.
- Handing over a Chief Scribe assigned to a higher group moves only their Divisions.
- No React Bits Pro item is a whole org editor; the tree is the kit `Tree` with list-12's row, selected and caret styles (checked: list-12, members-5, data-table-10, app-sidebar-5, file-manager-1).
