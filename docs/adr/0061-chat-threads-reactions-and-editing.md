# Chat threads, reactions and editing

Ale asked (2026-12-19) for chat that feels like an instant messaging app, with a strong MVP, and chose the hybrid look: Roster's own light shell with Slack's chat habits. This is wave B1 of that plan, on top of the realtime base (docs/adr/0060).

## What changes

- **Threads.** Any channel message can start a thread (`chat_messages.parent_id`, one level only). A reply takes the channel's next message number like any message, so it goes live and catches up with `?after=` the same way. But it stays out of the channel's own list, its preview and its unread count. The message it answers shows "N replies · Last reply 3:40 PM" (`reply_count`, `last_reply_at`). The thread opens beside the conversation on a laptop (where the people panel goes) and as its own full-screen layer on phones and tablets. `?thread=<id>` in the address opens it, so alerts and Threads link straight to it. Shift cards can't be shared in a thread.
- **Following.** Whoever started a thread, replied in it or was @mentioned in it follows it (`chat_thread_follows`). A reply alerts followers once until they open the thread, like channels do, and not at all while they've snoozed the chat. Anyone can Follow or stop following from the thread's header.
- **Threads and Mentions views** at `/chat/threads` and `/chat/mentions`, listed at the top of the chat list. Threads lists followed threads newest reply first, with new-reply counts and the last two replies. Mentions lists chat messages that @mentioned you (from the existing `mentions` table), with the words as they are now.
- **Reactions** (`chat_reactions`): one of a fixed set of 16 emoji (`CHAT_REACTIONS`), up to 12 different ones per message. Reading a channel is enough to react, so scribes can react to Announcements. A fixed set keeps every screen the same and leaves nothing to check for patient information.
- **Edit and delete your own messages.** Edit changes the words in place and marks the message "edited" (`edited_at`). The old words are not kept, so a slip can be fixed for good. The new words go through the patient information check, and anyone newly @mentioned by the edit is told (people already told are not told again). Delete already existed and now updates every screen at once.
- **@channel and @here** from a manager alert everyone who reads the channel, every time, even with the chat snoozed, unless they turned "Still alert me when @mentioned" off. From a scribe they're just words. Not offered in direct messages or threads.
- **Live.** A reply's socket message carries its root's new count and its followers (first 50), so screens update the count and the Threads badge with no refetch. Edits, reactions and plain removals go as a new `chat.upd` patch to one message (`packages/shared/src/chat-live.ts`). Removing a pinned message or a shift card still sends "refetch this channel", because more than the one line changes. Edits and reactions carry no message number, so after a dropped connection open threads and the Threads view reload.
- **On screen.** Reactions are chips under the bubble (React Bits Pro chip style, docs/adr/0054); React and Reply in thread join the hover toolbar from docs/adr/0063 (beside Save and Copy), and Edit sits under its ⋯ with Pin, Mark unread and Delete; on touch screens the ⋯ button or a long press on the message opens every action, with the first six reactions on top. Threads and Mentions share the list above the chats with Drafts and sent and Saved. A thread's draft stays on the device and out of Drafts and sent. Layout references: Slack, Expensify and Patreon threads on Mobbin.

Migration 0066 is additive.

## Considered and rejected

- **Replies without their own message number** (a separate table, or numbers per thread). Catch-up, the outbox and live delivery would each need a second path. One number per channel keeps them as they are; the channel's unread count simply skips replies.
- **Any emoji, or custom ones.** Needs a large picker and checking; Ale's teams mostly need "seen" and "thanks".
- **Keeping edit history.** It would keep patient information someone meant to take back.
- **"Also send to channel"** for a reply, and @channel rows in Mentions: left for later.
