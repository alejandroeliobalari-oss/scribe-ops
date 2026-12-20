# Chat drafts that follow you, saved messages, and formatting as typed marks

Chat MVP wave B2 (Ale's plan, 2026-12-19, hybrid look). Wave A (docs/adr/0060) made chat live. This adds the everyday habits people expect from a work chat app: a half-written message that waits for you, messages saved for later, a list of what you sent, simple formatting, a hover toolbar on each message, and online dots.

## Drafts follow you between devices

Ale chose (card, 2026-12-19) that drafts sync across devices instead of staying in one browser. A draft is kept in the browser at once (same keys as the older per-device drafts, so nothing is lost) and sent to `PUT /chat/channels/:id/draft` about 2 seconds after typing stops, or when you leave the chat. The newer copy wins when the device and the server disagree. The chat list shows **Draft:** under a chat you've started writing in, and **Drafts and sent** lists them.

Unsent text can hold patient information before the check stops it. So **a draft is stored on the server only when it passes the patient information check** (docs/adr/0004): the route checks it like a message and refuses it otherwise. When the text in the box would be blocked, the browser clears the server's copy instead, and the text stays on that device only. Sending a message drops its draft on the server in the same request, so there's no extra call.

Table `chat_drafts` (person, chat, text, updated). Only chats the person can still read are listed.

## Saved messages and Sent

`chat_saved` (person, message, saved at) holds messages saved for later. Private to the person, managers included. Each message view carries `saved` for the person looking (a live push always says false; the screen works it out). `GET /chat/saved` lists them newest saved first; a removed message stays listed as removed so it can be let go. `GET /chat/sent` lists my own messages newest first, in chats I can still read, 30 at a time (index on author and time).

## Formatting is the text people type

Messages stay plain text with the marks most chat apps understand: `**bold**` or `*bold*`, `_italic_`, `~strike~`, `` `code` ``, ```` ``` ```` blocks, `- ` and `1. ` lists, `> ` quotes, `[words](https://link)` and bare https links. `packages/shared/src/chat-format.ts` parses them into blocks, and the web app draws those as React elements, never as HTML, so a message can't inject anything; only http(s) links are made. Marks only open after a space or punctuation and close before one, so `snake_case` and `2*3*4` stay as typed. Previews, alerts and emails use `plainChat()` (marks dropped, bullets as "•").

The composer has a formatting bar (Bold, Italic, Strike, Link, Bulleted list, Numbered list, Code) along the top of the box, always on computers and behind an **Aa** button on phones, with the usual shortcuts (⌘B, ⌘I, ⌘⇧X, ⌘⇧U, ⌘⇧8, ⌘⇧7, ⌘E). A new line inside a list carries the list on; an empty item ends it.

## Hover toolbar and online dots

On computers, hovering a message shows a small toolbar beside the bubble (never over the words): Save for later, Copy text, and ⋯ for Mark unread, Pin and Remove. Phones keep one ⋯ menu with everything. Threads and reactions (wave B1) add their buttons to the same lists in `message.tsx`. A green dot on a person's initials, and "Online" under a direct message's name, use the presence from 0060.

## References checked

React Bits Pro first (standing rule): `editor-1` (rich text editor with a toolbar) and `chat-1` are whole demo screens whose bars are ghost icon buttons, which the kit's Button, Tooltip and Menu already are, so nothing new was added. Layout from Mobbin: Slack's Drafts & sent tabs and formatting bar, Discord's and Instagram's hover actions beside messages, Telegram's "Draft:" in the chat list.

## Considered and rejected

- **A rich text editor (contentEditable) in the composer.** Heavier, harder on phones and for the patient information check, and the start-up budget is tight. Marks in plain text work everywhere, including the future phone apps.
- **Drafts only on the device.** Simpler and stores nothing unsent, but Ale chose syncing.
- **"Away" status.** Presence is on or off only; an away state needs idle tracking on every screen. Left for later.
