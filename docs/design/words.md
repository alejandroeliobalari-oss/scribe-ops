# Words

How Roster talks (UI round 3, workstream W10). Every label, description, toast, empty state, help entry
and email follows these rules. They sit beside `foundations.md`, which covers how the words look.
Domain words come from `GLOSSARY.md`; this page says how to write them on screen.

Hard rules, checked in review:

- Sentence case everywhere: page titles, buttons, tabs, menu items, column headers, dialog titles.
- Delete any text the person can act without. No line under a page title, card title or field explains it; what's worth keeping goes in an `InfoTip`.
- Each fact shows once per page. A field has one label; the only line under it is an error.
- Plain, literal words: no slogans, cute headings or "X, not Y". No jargon from the code (keys, secrets, tables).
- Never join words with a separator character (`a · b`, `a | b`). Use a comma, a gap or two lines.
- No small label above a heading, no "01" numbering, no all caps.
- One term per idea on every screen.
- Every Save button says Save. Name the thing only when a page has more than one save.
- Every destructive confirmation names what will happen, with the count when there is one.
- Abbreviations are spelled out the first time they appear on a page.
- English only.

## Voice

- **Talk to the person reading.** "You" is whoever is signed in. Write "Scribes in your divisions", not "Chief Scribes see scribes in their divisions", because the reader is that chief. Name another role only when the sentence is about someone else ("A Senior Chief Scribe can change this").
- **Say what the person can do, not what the screen is.** Pages have no description. A rule people need goes in the title's `InfoTip`; the rest goes in the help drawer (How this works).
- **Short and plain.** One idea a sentence. No "please", no exclamation marks, no "successfully", no "simply".
- **Numbers as digits.** "3 shifts", not "three shifts". Counts agree with their noun ("1 shift", "2 shifts").

## Case and names

- **Sentence case.** Capitalize the first word and proper names only: people, sites, providers, clients, months, days, Roster, Google, WhatsApp, Workday.
- **App terms are common nouns.** Open shift, posted shift, shift request, time off, time card correction, site training, shift reminder, booking link, intro meeting, day note, weekly pattern, fill mode, call-out, standby. They take a capital only at the start of a sentence.
- **Role names are names.** Senior Account Manager, Senior Chief Scribe and Chief Scribe keep their capitals, because they are job titles people recognize.
- **Feature names that are names keep them.** Ask Roster, Roster.

## One term per idea

| Say | Not |
| --- | --- |
| Time card corrections | Time cards (for the page of corrections) |
| Intro meetings | Meetings (a client's own meetings stay "Meetings") |
| Suggest a scribe, suggested scribes | Smart assign |
| solo date | Solo from, Solo From |
| business review | review pack, QBR |
| site | location (except the phone's own location) |
| manager | admin |
| can't make it (the button), call-out (the record) | call out |
| company setting | org setting |

## Brands

Show the service's logo beside its name on a button, title or row about it: Google, Gmail, Google Sheets, Google Calendar, WhatsApp. They live in `components/ui/brand-marks.tsx`.

## Abbreviations

Spell each one out the first time it appears on a page, then the short form is fine:

| Short | Full |
| --- | --- |
| LDA | last day available (LDA) |
| QAA | quality assurance audit (QAA) |
| EHR | electronic health record (EHR) |
| CSV | stays as CSV (everyone knows it) |
| PTO | paid time off (PTO) |

Hover text (`title=`) doesn't count as spelling it out: people on phones never see it.

## Buttons and actions

- **Verb plus noun.** "Add scribe", "Approve pickup", "Send broadcast". A bare verb is fine only inside a dialog that is already about one thing (Save, Cancel, Delete).
- **Add and New.** Use **Add** for records that already exist in the world (scribe, provider, site, client, division, closure, channel). Use **New** for things you write (message, broadcast, notice, template, report, shift). Always with the noun.
- **Save.** Inside an editor or dialog the button says Save. A page with several separate saves names each ("Save cover", "Save trainer").
- **Cancel closes without saving. Close closes when nothing can be lost.** Never "Dismiss" for a dialog.
- **Delete is permanent; Remove takes something out of a list** (a scribe from a channel) and can be undone by adding it back.
- **Dropdown prompts** say "Choose a …" with the noun: "Choose a provider", "Choose a scribe", "Choose a shift", "Choose a reason". Never "Pick", "Select", "Choose…" alone or "What for…".

## Confirmations

- **Name the consequence and the count.** "Delete North Clinic and its 12 future shifts?" Then one line on what happens to people ("The scribes on those shifts are told."). The confirm button repeats the verb: "Delete site", not "OK" or "Yes".
- **Say when it can't be undone,** and only then.

## Toasts

- **Past tense, name the thing, then the next step.** "Shift assigned to Drew." with an Undo button. "Template saved." "3 shifts published. Scribes have been told."
- **Errors say what happened and what to do.** "Couldn't save the shift. Check your connection and try again." Never only "Something went wrong" or "Error".
- **No "Successfully", no exclamation marks.**
- End with a full stop when it is a sentence; a two-word toast ("Saved.") still gets one.

## Empty states

One pattern everywhere: **what's empty, and one action when the person can add it**. Nothing else.

> No clients yet. [Add client]

- First line: "No …" plus the noun ("No tasks", "No time off requests"). Not "Nothing here", "Nothing waiting", "All clear" or "Nobody has …".
- A section with nothing in it that the person can't add to is hidden, not shown empty.
- When a filter is hiding things, say so: "No shifts match these filters. [Clear filters]".

## Units, times and dates

- **Hours.** Write "hours" in sentences ("18 hours worked so far"), "h" in tables, chips and stat tiles ("27 h"). Same for minutes: "minutes" in sentences, "min" in tables and chips. A number and its unit never break apart (`\u00a0` in strings, `&nbsp;` in JSX).
- **Per week** in sentences ("12 hours a week"), "/wk" never.
- **Times.** 12-hour with AM and PM: 8:00 AM. Ranges use an en dash with spaces: 8:00 AM – 5:00 PM. Times come from `lib/format.ts`; don't build them by hand. (Open question on short times: issue #56.)
- **Relative times.** "Opened 1 min ago." not "Open since 1 min ago". Separate facts with full stops, not commas: "Opened 1 min ago. Not announced."

## Inboxes

Roster has three lists of things waiting for you. Each name says what is in it, and every notification says which one it opens:

| Page | What's in it |
| --- | --- |
| **Approvals** | Requests from scribes: pickups, swaps, time off, time card corrections, call-outs, overtime |
| **Suggested changes** | Changes the assistant drafted from email, WhatsApp and the command bar |
| **Profile changes** | Other chiefs' edits to scribes in your divisions |

## Fill mode

One name and one description, everywhere:

| Value | Name | Description |
| --- | --- | --- |
| `request` | Scribes ask | You choose from the scribes who ask. |
| `first_claim` | First to claim | The first eligible scribe to claim it gets it. |

The setting itself is called **Fill mode**.

## Help entries

Every admin page has a How this works entry in `features/help/help-content.ts`. Its summary is one or two sentences on what the page is for, written to the person signed in. Points are the questions people ask, answered in one or two sentences.

## The company's words

Each company names the people it schedules, its places and the people they work with in Settings > Words (docs/adr/0066). The Client and Division levels take their names from Settings > Structure, and the built-in manager roles from Settings > Roles. ScribeAmerica's words are the default.

- **In the web app, read them with `useWords()`** (`lib/words.ts`): `w.Workers` in a title, `w.workers` mid-sentence, `w.role(role)` for a role label. Never write "Scribes", "Sites", "Providers", "Clients" or a built-in role name by hand in a menu, page title or role label.
- **Menu names come from `withWords()`** in `routes/nav.ts`. Ids and addresses never change ("/scribes" stays "/scribes").
- **Moved so far:** the menu, the directory page titles and descriptions, the Add button on the worker list, search result groups, keyboard shortcut names, role labels in the shell and account menu, the portal's name and its directory tab, and "who does it" on training steps. Longer sentences inside pages, emails and notifications still say "scribe"; move them as you touch them.
- **Write words as they read mid-sentence** ("medical assistant"); `cap()` makes the title form. Acronyms keep their capitals.
