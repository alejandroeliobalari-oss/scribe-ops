# Chat search: a full-text index, the chat list's place, and the command bar

Chat now works like an instant messaging app (docs/adr/0060). Ale's chat MVP (plan 2026-12-19, wave B3) adds a way to find an old message and to jump anywhere with Cmd+K. Ale chose the hybrid look: Roster's light shell, with chat habits borrowed from Slack. So search lives in Chat and in the existing command bar, not in a new top search bar.

## What changes

- **A full-text index of message words.** Migration 0068 adds `chat_messages_fts`, an SQLite FTS5 table (D1 supports FTS5). It uses the `unicode61 remove_diacritics 2` tokenizer, so "cafe" finds "Café". Triggers on `chat_messages` keep it in step: a new message goes in, an edit (wave B1) replaces the old words, and a removed message leaves the index. The index rows are numbered through `chat_search_keys` (message id ↔ integer), not through `chat_messages`' hidden rowid, which a VACUUM may renumber.
- **`GET /chat/search?q=`** (also at `/portal/chat/search`). It looks only in the chats the person can open right now, using the same list as their chat list, so the client wall and division rules hold. A chat they can't open is "No chat by that name", never a way around the wall. It returns the 30 newest matches with a snippet, and the matched words are wrapped in control characters that the browser shows as marks, never as HTML.
- **What you can type** (`packages/shared/src/chat-search.ts`): words, where each one also matches longer words that start with it ("swa" finds "swap"), and all of them must appear. Also `"words together"`, `in:#main-chat` (the name with or without # and spaces), `from:@sam` or `from:me`. FTS5 operators people might type (`*`, `-`, `NEAR(`, quotes) are taken out, so typing can't break the query. Filters on their own (`from:@sam`) list that person's newest messages.
- **In Chat:** a Search button above the chat list opens `/chat?q=`. The results take the list's place, so on a computer the conversation still opens on the right, the way Slack, Teams and Upwork show it (references: Mobbin and Refero screens of those apps' search). Picking a result opens `/chat/<id>?at=<number>`. A recent message is already loaded. An older one loads with the messages around it (`?after=number-16`, the catch-up route from 0060), and **Jump to latest** goes back. The message is scrolled to the middle and lit up for a moment. On a phone, Back returns to the results.
- **In the command bar (Cmd+K):** a **Chats** group that jumps to a chat by name ("#main" or "main"), **Message <name>** for anyone you can message (not only scribes), and a **Messages** group with the 4 newest matches on two lines (who and where, then the words with matches marked), plus **See all message results**. This follows Raycast and Meta AI: a short list, and a row that opens the full results. Scribes, providers, sites and shifts were already there (ADM3).

React Bits Pro has no search results list. We checked command-menu-1 and command-menu-3, empty-state-2 and chat-1. The command bar already uses the Pro command-menu styles, and the results rows use the kit's Pro styles (`itemRowInteractive`, `typeBodySm`).

## Cost on the free plan

A search reads the index plus at most 31 messages, and it orders by the index's own row numbers, newest first, so it doesn't sort every match. Words common to most messages still make FTS5 walk many index entries, but a person's chat search is rare next to page loads. The palette waits 200 ms after typing stops and the Chat box waits 250 ms. A sent message adds 2 small index writes.

## Backups

The index tables are left out of the nightly and per-org backups (`ops/backup.ts`). Restoring `chat_messages` fills them again through the triggers. Note: `wrangler d1 export` doesn't support databases with virtual tables. Roster's own backup doesn't use it, and D1 Time Travel is unaffected.

## Considered and rejected

- **LIKE over `chat_messages.body`:** it reads every message in the org on each search, and it has no word starts, accents or snippets.
- **An FTS5 "external content" table over `chat_messages`:** it depends on `chat_messages`' rowid, which isn't stable for a table with a text primary key.
- **A separate search page or top search bar:** that's the full-Slack shell Ale turned down (2026-12-19). The command bar is already Roster's one place to find things (W3).
