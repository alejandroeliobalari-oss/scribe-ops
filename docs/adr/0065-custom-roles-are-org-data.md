# Custom roles: a name, permissions from a fixed list, and a reach

Readiness WS2, 2026-12-20. Ale decided (planning thread "Plan how to sell Roster", Q9, Q10, Q17) that customers build any org structure with their own levels and custom roles. ScribeAmerica runs on the same code path and must see no change (Q3). Builds on docs/adr/0056 (structure) and replaces the fixed grants table of docs/adr/0011. Migration 0070.

## Shape

- A **role** is a name, a description, a set of **permissions** from a fixed list (`PERMISSIONS` in `packages/shared/src/access.ts`) and a **reach**: `all` (every group; a senior manager) or `assigned` (only the groups the person is given in Settings > Structure, and everything below them).
- Every org has three **built-in** roles: Senior Account Manager, Senior Chief Scribe, Chief Scribe. With no rows in `org_roles` they carry ScribeAmerica's grants exactly, so production changes nothing until someone edits a role. A row with `builtin` set overrides that role's name, description and permissions (Settings > Roles shows "Changed" and a "Back to default" button). Their reach never changes.
- **Custom** roles are rows without `builtin`; managers hold one through `users.role_id`.
- Scribe, Client and Provider logins stay fixed role kinds with their own portals.

## Permissions (today's four, split finer)

`schedule`, `edit_directory`, `settings`, `team` as before, plus five that used to be "is a senior role" or "is the Senior Account Manager" checks:

| Permission | Was | Default holders |
| --- | --- | --- |
| `structure` | team | SAM, Senior Chief |
| `manage_roles` | (new page) | SAM, Senior Chief |
| `assign_tasks` | seesAllDivisions on Tasks and Task rules | SAM, Senior Chief |
| `approve_overtime` | seesAllDivisions on overtime | SAM, Senior Chief |
| `view_as` | team + seesAllDivisions | SAM, Senior Chief |
| `top_access` | role === "account_manager" (edit/remove SAMs, assign clients and Senior Chiefs) | SAM only |

Every permission needs `schedule` (the admin app). `top_access` needs reach `all`, and only the Senior Account Manager or a custom role may have it.

## Kind stays on users.role

About 160 places scope by role: which Providers, Scribes, chats and clients someone reaches (`seesAllDivisions`, `providersInScope`, the client wall, `syncDerived`). Those are questions of reach, not permission, so they keep reading `users.role`, now a **kind** derived from the role (`kindOfRole`): top access = `account_manager`, reach `all` = `senior_chief`, reach `assigned` = `chief_scribe`. A custom role therefore behaves like the built-in it matches for reach (a "Regional Lead" with assigned reach, given a Region in Structure, runs every Division in it, as a Chief Scribe would). Changes that would move holders to another kind (reach, top access) are refused while anyone has the role.

Authority checks moved to permissions: `requireManager(permission)` and `allowed(user, permission)` read `SessionUser.permissions`, loaded with the session in the same query (two left joins on `org_roles`), so a role edit applies on the holders' next request. The remaining "senior" checks that are about oversight (deleting another manager's note, team workload metrics, exit survey summary, day summaries) follow reach `all`; they can become permissions when a customer needs them split.

## Who may change roles

Settings > Roles needs `manage_roles`. Nobody gives or takes away a permission they don't hold themselves, so editing roles can't raise anyone above the editor. Nobody takes Manage roles off their own role. The Senior Account Manager's permissions are fixed. A custom role is deleted only when nobody has it. Moving someone into or out of a role with top access needs top access, as changing a Senior Account Manager did. Changes are in the Activity Log and sent live as team changes.

## Later

Per-level reach ("reaches Regions but not Clients"), per-permission reach, and roles shared between companies are not in this step.
