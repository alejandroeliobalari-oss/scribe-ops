# Realtime chat: numbered messages, sent whole and only to their readers

Ale asked (2026-12-19) for chat that feels like an instant messaging app, live and smooth even at scale. Until now (docs/adr/0024) a new message waited for its save before it showed, and then the org's LiveHub told **every** open screen "channel X changed" with no words. Each screen that had the channel reloaded it, which takes two round trips (300 to 800 ms) and grows with the number of people online.

Ale chose to stay on the free Cloudflare plan for now (card, 2026-12-19), so this keeps requests low: nothing polls, and typing signals are throttled.

## What changes

- **Every message has a number in its channel** (`chat_messages.seq`: 1, 2, 3…). The number is taken with a single `UPDATE … last_seq = last_seq + 1 RETURNING`, so two sends at once never share one. A lost race only skips a number, and clients don't need the numbers to be gapless.
- **The new message itself goes live, only to the people who read the channel.** Each socket on the org's LiveHub is tagged with its person. The hub keeps, in its own SQLite, the channels each connected person may read. The Worker works that list out when the socket opens (and from `POST /chat/live-sync` when the person's list changes) and passes it in headers the browser can't set. `/chat` sends to those readers only. A direct message names its two people outright, so it arrives even before either socket knows the new channel. A shift card looks different for each reader, so it goes as "refetch this channel" (`chat.ch`), as pins and removals do.
- **Catching up.** A client that reconnects asks each loaded conversation for `?after=<newest number>`. If it missed more than a page, it reloads that conversation's newest page. Chat conversations are no longer reloaded wholesale on reconnect.
- **Instant send.** The message shows at once marked "Sending", from an outbox kept in the browser (`features/chat/outbox.ts`). Each send carries a `sendKey` made on the device, unique per channel and author (`chat_messages.send_key`). Sending again with the same key returns the first copy, so a retry after a dropped connection never posts twice. Messages written offline go out when the connection is back. A message the server refuses (patient information, no longer allowed) stays with the reason and a Delete button.
- **Unread by number.** `chat_reads.last_read_seq` replaces the time comparison. Read only moves forward (`max`), and Mark unread sets it just before a message. The conversation shows a red **New** line after where you'd read up to when you opened it, starts there, and offers **Jump to latest** (with a count) when new messages arrive while you're scrolled up.
- **Typing and online.** A client sends `{t:"typing", ch}` at most every 3 seconds while typing. The hub passes it only to the channel's other readers, and it shows for 6 seconds. The hub also tells everyone when a person's first screen opens or their last one closes (`presence`), with user ids only. Neither is ever stored.

The socket messages are in `packages/shared/src/chat-live.ts`, kept free of zod because the web app's start-up code reads them (docs/performance.md). Migration 0065 is additive and numbers existing messages in time order.

## Considered and rejected

- **A Durable Object per channel** (what the plan first sketched). It needs a socket per channel, or a multiplexer in front, and more requests on the free plan. Subscriptions inside the one org hub reach the same "readers only" result with one socket per screen. If one org ever outgrows a single hub, the same protocol can be split by channel later.
- **Sending the words to every socket in the org** (the shortcut 0024 rejected): it would leak direct messages to other people's sockets.
- **Read receipts:** Ale ruled them out (2026-12-17). Presence says who has Roster open, not who read what.

## Left for later (chat MVP wave B)

Threads, reactions, editing, typing dots and online dots in the list, search, saved messages, and the Slack-style message layout (hybrid look, Ale's card 2026-12-19). The load test script is `apps/api/scripts/chat-load.mjs`.
