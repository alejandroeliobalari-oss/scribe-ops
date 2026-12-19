# Chat messages to a manager become AI tasks to keep or dismiss

Ale asked (2026-12-18) for AI to read chat the way it reads email: direct messages that come to a manager and @mentions of a manager in channels, so something that needs action becomes a Task, or at least something to review and dismiss. General channel messages are not read. Direct messages from scribes to leadership are fine to read (Ale, same day).

- One switch, "AI watches my inbox and chat", with an Email box and a Chat box. The Chat box makes a second rule per person (task_rules.kind "ai_watch_chat", trigger "chat_message"), placed after their own rules like the email one (docs/adr/0037).
- What AI reads: messages in direct chats the manager is in, and messages anywhere that @mention them (the mentions table). Never their own messages, removed messages, scribe-to-scribe chats or other channel messages. Short replies ("ok", "thanks", an emoji) are dropped without AI. One person's messages in one chat within 30 minutes are read together, so a burst makes one task, and a follow-up within 2 hours of a task adds nothing.
- Each manager has a chat cursor (rule_inboxes.chat_cursor), so each run reads only new messages and never anything sent before the switch went on.
- AI follows the email rule's path: patient identifiers masked, a fits yes/no, a title, details and due date checked for patient information. The message text is not stored; the task keeps the message id (tasks.chat_message_id) and an "Open in chat" link.
- Chat has its own 100 AI reads a day per org (hit keys "cm:" next to email's "gm:"), and at most 10 a run, so a busy chat day can't use up email's allowance.
- Every task AI writes, from email or chat, is marked for review (tasks.ai_review). The Tasks page shows an AI tag with Keep and Dismiss and an "AI to review" filter. Keep clears the mark; Done or Dismiss clear it too.
- People can also make their own chat rules ("A chat message to me arrives") from anyone, any scribe or chosen scribes, with words or Let AI decide.
- Scribes see one line in chat: managers' AI may turn messages to them into tasks, and chats between scribes stay private.

Considered and rejected: reading every channel message (too noisy, and it would read scribes' conversations with each other), and sharing email's daily AI allowance (one busy chat would stop email tasks).
