# Words are company data, and a starter kit sets words and default lists

Readiness workstream WS6, 2026-12-20. Ale chose (selling plan, Q3, Q5, Q15) that ScribeAmerica runs on the same lists as any other company, that the second kind of work is medical assistants, and that its default set is called a "Starter kit". Migration 0071.

## Words

- A company's words have three homes, so each has one place to change it: `org_words (org_id, key, value)` for the worker, the place and the provider (one and many each), the structure's Client and Division anchor levels (Settings > Structure, docs/adr/0056) and the built-in roles' names (Settings > Roles, docs/adr/0065).
- `getWords()` (apps/api/src/words/service.ts) joins them into one `Words` object, read-only (it never materializes the structure). `/api/me` carries it only when something differs from Roster's defaults, so ScribeAmerica's answer is unchanged.
- Only changed words have rows; a word saved back to its default deletes its row (as `org_tunables`). Saves show in Settings history (area "words"). A save emits the live entity `words`; clients refetch `/api/me` on `words` and on `team` (role renames).
- The web app reads words with `useWords()`. This first pass moves the most visible places: the menu (`withWords()` in routes/nav.ts), directory page titles, role labels, the portal's name, search groups, shortcuts and training step "who". Longer sentences, emails and notifications still say "scribe" and move over as they are touched (docs/design/words.md).

## Starter kits

- `STARTER_KIT_INFO` (packages/shared/src/words.ts): **Medical scribes** (Roster's words; no lists, because ScribeAmerica's lists are already Roster's defaults) and **Medical assistants**: medical assistant / clinic / provider, Client > Team, Clinical Supervisor and Lead Medical Assistant, six credential types (BLS, certification, TB test, hepatitis B, flu shot, HIPAA), a nine-step "New medical assistant" training path, and four shift rules (BLS and certification hard blocks; TB test and the finished path pickups only).
- Applying never deletes and never publishes for the company: words, level and role names change at once; credential types are added only when no type of that name exists; the training path is written as a draft (a path of that name already there is left alone); the rules are added to the shift rules draft (made from the published rules when there is none). Drafts are reviewed and published on their own pages, as Q6 asked.
- `GET /api/words/kits/:kit` previews every change first. Parts the manager can't change (structure, manage_roles) are skipped and named, rather than failing the kit. Applying twice adds nothing twice.
- The setup step is Settings > Words: the kit picker (React Bits Pro onboarding-4 option tiles, `components/ui/option-tiles.tsx`) above the word table.

## Renamed

The new-chief dialog's "Starter kit" (saved views and Task rules, docs/adr/0042) is now "Set them up with", so the name belongs to one thing.

## Later

Moving the rest of the strings (emails, notifications, help, API messages), words for shifts and time off, more kits (nurse float pool, interpreters), and sharing kits between companies.
