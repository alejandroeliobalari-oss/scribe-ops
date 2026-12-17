# Chat for scribes and managers, inside Roster

Ale asked (2026-12-17) for a live chat board like WhatsApp, kept small: somewhere scribes pick up open shifts, talk to each other, and read announcements. Scribes and their chiefs coordinate in WhatsApp groups today, which Roster can't post into (docs/adr/0002) and which mix shift requests with everything else.

So Roster gets its own **Chat**, behind the `chat` feature flag (off by default, docs/adr/0015):

- **Main chat**: everyone, for Open Shifts, pickups and last-minute call-outs (Ale, 2026-12-17). Every time Roster tells scribes about an Open Shift or a Posted Shift (`notifyOpenShift`), the same Shift is posted here as a **Shift Card**, once per opening and only within 21 days, like the notification.
- **Announcements channel**: everyone reads, only managers post; every message alerts everyone.
- **Division channels**: one per Division. Chiefs see their own Divisions, senior roles all of them, and a Scribe only their Home Divisions from their profile (`scribe_divisions`, docs/adr/0023; Ale chose this on a card, 2026-12-17). A Scribe with no Division set sees none.
- **Topic channels**: any manager can make one, such as Tech support or Group events, so the Main chat stays about shifts (Ale, 2026-12-17). It can be set so only managers post.
- **Direct messages** between any two active people in the org. Only those two can read them; managers can't.
- Managers **pin** messages and **remove** anyone's message in channels they look after; anyone can remove their own. A removed message keeps its place but loses its words for good. Channel changes, pins and removals go in the Activity Log; messages themselves don't.

**Pick up from a card** uses the portal's own button, fed from the scribe's Pick up list, so every pickup rule applies unchanged: training, probation, overlaps and language or gender needs (docs/adr/0014). A card a scribe can't take says so.

**Alerts** go through `notify()` (bell and web push, docs/adr/0017) with the new kind `chat_message`, which people can mute like any other kind, or per channel. Announcements alert every time. Other channels alert once until the person opens the channel, so a busy chat is one alert, not fifty. Opening a channel marks its chat alerts read.

**Live updates** reuse the org's LiveHub Durable Object (docs/adr/0001 live sync, free plan): after a write the API broadcasts `{ entity: "chat", id: channelId }` with no words in it, and each client refetches only channels it has. So a direct message never reaches anyone else's socket, and no new Durable Object class or migration is needed.

**Patient information**: every message, channel name and description is checked like all free text (docs/adr/0004), and the composer warns as you type.

The API is JSON under `/api/portal/chat` (and the same routes under `/api/chat` for the admin app), so the future phone apps can use it as is (docs/adr/0009). Tables: `chat_channels`, `chat_members`, `chat_reads`, `chat_messages` (migration 0025, additive).

Left out of the MVP: voice notes, photos and files, video, read receipts, typing indicators, reactions, replies in threads, editing a sent message, and search.

Considered and rejected: a WhatsApp Business group (8 participants at most, business-created only, docs/adr/0002); a Durable Object per channel holding the messages (more moving parts on the free plan, and D1 already holds everything else); sending the message text in the live broadcast (it would reach every socket in the org); and giving Scribes the Division channels of every Provider they worked with (Ale chose Home Divisions).
