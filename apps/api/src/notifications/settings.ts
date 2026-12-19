/** Settings > Notifications and messaging (org-wide), and each user's own notification preferences. */
import { eq, inArray } from "drizzle-orm";
import {
  DEFAULT_MESSAGING_SETTINGS,
  DEFAULT_NOTIFICATION_PREFS,
  NotificationKind,
  type MessagingSettings,
  type NotificationPrefs,
} from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";

export async function getMessagingSettings(env: Bindings, orgId: string): Promise<MessagingSettings> {
  const row = await db(env.DB).select().from(schema.messagingSettings).where(eq(schema.messagingSettings.orgId, orgId)).get();
  if (!row) return DEFAULT_MESSAGING_SETTINGS;
  const { orgId: _o, updatedAt: _u, ...s } = row;
  return s;
}

export async function saveMessagingSettings(env: Bindings, orgId: string, input: MessagingSettings): Promise<void> {
  const set = { ...input, updatedAt: new Date().toISOString() };
  await db(env.DB).insert(schema.messagingSettings).values({ orgId, ...set }).onConflictDoUpdate({ target: schema.messagingSettings.orgId, set });
}

const cleanMuted = (m: string[]): NotificationKind[] => m.filter((k): k is NotificationKind => NotificationKind.safeParse(k).success);

export async function prefsFor(env: Bindings, userIds: string[]): Promise<Map<string, NotificationPrefs>> {
  const out = new Map<string, NotificationPrefs>();
  if (!userIds.length) return out;
  const rows = await db(env.DB).select().from(schema.notificationPrefs).where(inArray(schema.notificationPrefs.userId, userIds));
  for (const r of rows) {
    const off = r.channelOff ?? { push: [], email: [], sms: [] };
    out.set(r.userId, {
      push: r.push,
      email: r.email,
      sms: r.sms,
      muted: cleanMuted(r.muted),
      smsPhone: r.smsPhone,
      off: { push: cleanMuted(off.push ?? []), email: cleanMuted(off.email ?? []), sms: cleanMuted(off.sms ?? []) },
      quietStart: r.quietStart,
      quietEnd: r.quietEnd,
      digest: r.digest,
    });
  }
  for (const u of userIds) if (!out.has(u)) out.set(u, DEFAULT_NOTIFICATION_PREFS);
  return out;
}

export async function savePrefs(env: Bindings, orgId: string, userId: string, p: NotificationPrefs): Promise<void> {
  const set = {
    push: p.push,
    email: p.email,
    sms: p.sms,
    muted: p.muted,
    smsPhone: p.smsPhone || null,
    // Older clients send no `off`, quiet hours or digest: keep what was saved.
    ...(p.off ? { channelOff: p.off } : {}),
    ...(p.quietStart !== undefined ? { quietStart: p.quietStart } : {}),
    ...(p.quietEnd !== undefined ? { quietEnd: p.quietEnd } : {}),
    ...(p.digest !== undefined ? { digest: p.digest } : {}),
    updatedAt: new Date().toISOString(),
  };
  await db(env.DB).insert(schema.notificationPrefs).values({ userId, orgId, ...set }).onConflictDoUpdate({ target: schema.notificationPrefs.userId, set });
}
