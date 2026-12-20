# Companies with or without clients: the Client level is optional

Multi-company workstream M7, 2026-12-20. Ale: some companies schedule only their own staff at their own locations (a hospital float pool, a clinic group); others, like ScribeAmerica or a cleaning service, staff many client businesses; some do both. Ale chose (card in the planning thread) "Clients optional, chosen at setup": setup asks clients, own locations or both; client pages hide when there are none; an "Our own" client covers companies doing both. Migration 0072.

## The rule

- A company has clients exactly when its structure (docs/adr/0056) has a Client level. No flag, no setting: it's read from the shape. An org with no Levels yet has the default Client > Division, so ScribeAmerica and every existing company keep clients and see no change.
- The Division level (the lowest) stays required. Its name comes from words (Team, Department, Unit).
- `clientModeOf(levels, clients)` (packages/shared/src/structure.ts) reads the answer back: no Client level = `own`; a Client level with an "Our own" client = `both`; otherwise `clients`.

## "Our own"

- `clients.internal` (shown as "Our own"): the company's own locations, for a company that staffs clients and itself. It works as a group for the structure, the wall and internal reports.
- It gets no client logins (POST logins answers 409, and a client with logins can't be marked Our own until they're removed), no monthly client email, no satisfaction question (those go to logins), no business review pack (404, left out of the picker), no client health, concerns reminders or date reminders, and no client page or client dashboard link on the Clients page.
- Marked from its group panel in Settings > Structure ("Our own locations" switch), or made by the shape dialog.

## Changing the answer later (Settings > Structure, "You schedule staff for")

- **In-house adds clients** (`POST /api/structure/client-level`): a Client level goes on top; every group at the top of the tree moves under one new "Our own" client, so nobody is walled apart by surprise. The wall stays where it was (none, by default) until a senior manager moves it with the usual impact preview.
- **Clients company goes in-house** (`DELETE /api/structure/client-level`, senior managers who see every client, like the wall): allowed only when it has at most one client or every client is Our own, since removing the level would mix workers that the wall keeps apart; otherwise the answer names the clients to delete, merge or mark first. The clients' groups move to the top; client rows go; their client logins are removed and signed out (listed in the dialog first, from `GET /api/structure/client-level`); a wall at Client goes with the level, and home chats follow (Main chat reopens).
- **Clients ↔ both**: add an "Our own" client, or turn its switch off / delete it.
- **Starting shape** (`PUT /api/structure/shape { mode }`, for M4 setup's question "Who do you schedule staff for?"): only before the company has built groups. clients = Client > Division walled by Client; own = Division only, no wall; both = Client > Division walled by Client with an "Our own" client.

## What hides with no Client level

- `/api/me` carries `noClients: true` (absent for a clients company, so ScribeAmerica's answer is unchanged). The web app drops the Clients menu entry (Organization leads it under its own name), redirects `/clients...` and `/business-review/...` to Organization, hides the Business review and Clients tabs on Reports, the client filter, the "group by client" choice and the "Coverage by client" starter, and the Clients count on Organization.
- The API keeps answering with empty lists (there are no client rows) and refuses to create a client (409 `no_clients`). A saved report grouped or filtered by client falls back to Divisions.
- Chats: with no Client level there are no client home chats; home chats follow the wall level (a custom level) or none, and Division chats stay.
- Managers scoped to clients (Senior Chief "assigned clients", `manager_clients`) scope by structure node instead, already supported through `manager_nodes`; syncDerived clears `manager_clients` when the level goes.
- Providers and clinic teams are separate from clients: a company may have providers and no clients, or neither. That's a words/kit question.

## Later

M4 asks the question at sign-up before the starter kit. Emails and help text that say "client" move to words with the rest of the strings.
