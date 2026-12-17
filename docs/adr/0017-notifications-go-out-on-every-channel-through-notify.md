# Notifications go out on every channel through notify(); texts and the WhatsApp number are built but off

0010 kept notifications in-app only until phone apps existed. Ale then asked for all the ideas (2026-12-17), including push, texts for urgent shifts and a WhatsApp Business number, so this replaces that part of 0010 and revisits part of 0008.

**One way to notify.** Every module calls notify(); it writes the bell row, then sends the same notification on as web push, email and texts according to each user's Notification Settings. Workers cap outgoing requests and D1 queries per invocation, so notify() sends the first dozen right away and queues the rest; the 5-minute cron drains the queue. No module sends push or SMS itself.

**Web push, not app stores.** The installed web app (0001) gets push on Android, desktop and iPhone/iPad (iOS 16.4+, added to the Home Screen) using VAPID keys kept as Worker secrets. The Web Push standards fix the crypto (P-256 ECDSA for VAPID, ECDH + AES-128-GCM for payloads), so we implement exactly those with WebCrypto, with no new dependency. Notifications can carry Approve/Deny buttons that call the same API endpoints as the Open Shifts page, with the user's session. The unread count shows on the app icon.

**Texts are opt-in and urgent-only.** Texts cost money and can wake people, so only Urgent Notifications (call-outs needing approval, Open or Posted Shifts starting within 36 hours) are texted, and only to users who turned texts on for themselves (Ale, 2026-12-17). Ale chose to build SMS but leave it off: it needs an org-wide switch, a provider account (Telnyx or Twilio), a number with US 10DLC registration, and the API key as a secret. Every text ends with the STOP line.

**WhatsApp Business number: built, off.** 0008 deferred a dedicated number. Ale chose to build the webhook but leave it off until a Meta Business account and number exist. When on, a Scribe's 1:1 message goes through the same reader as a shared message and becomes a Task; the text is still never stored, only the message id (to ignore Meta's retries). Group announcements stay one tap (0002).

**Email for everyone else.** Provider Weekly Previews, Clinic Notices and Segment Messages are ordinary emails through deliver() (0005), so they show in the outbox, fall back to Gmail drafts, and appear on Messages > Delivery when they bounce. Bounces are found hourly by reading the Admin's inbox for mailer-daemon replies, using the gmail.readonly scope the assistant already has.

**No patient information.** Shift Comments, Notices and Segment Messages refuse text that looks like patient identifiers (0004), using the assistant's masking patterns until the shared validator lands.
