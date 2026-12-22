/**
 * Daily notification email (EVE8, docs/adr/0044): people who chose "one email a day" get a single
 * email at 7 AM org time with the notifications from the last 24 hours that would otherwise have
 * come as separate emails. Runs on the hourly cron; the dedupe key keeps it to one a day.
 */
import { and, eq, gte, inArray } from "drizzle-orm";
import { goesInDigest, orgHour, orgToday, type NotificationKind } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { deliver } from "../email/outbox";
import { prefsFor } from "../notifications/settings";
import { getTunables } from "../tunables/service";
import { orgZonesForRun } from "../org-zone";
import { companyIdentity } from "../company/identity";

export const DIGEST_HOUR = 7;
/** Lines listed in one email; the rest are counted. */
const MAX_LINES = 40;

export async function runNotificationDigest(env: Bindings, now = new Date()): Promise<{ sent: number }> {
  const d = db(env.DB);
  // The hour comes from Settings > Notifications and texts (default DIGEST_HOUR).
  // Each company at its own local hour (docs/adr/0068); the zone also names the day for the dedupe key.
  const due = new Map<string, string>();
  for (const { id, tz } of await orgZonesForRun(env, "notification-digest")) if ((await getTunables(d, id))["notify.digestHour"] === orgHour(tz, now)) due.set(id, tz);
  if (!due.size) return { sent: 0 };
  const p = schema.notificationPrefs;
  const users = await d.select({ userId: p.userId }).from(p).where(and(eq(p.digest, true), eq(p.email, true)));
  if (!users.length) return { sent: 0 };
  const since = new Date(now.getTime() - 24 * 3_600_000).toISOString();
  let sent = 0;
  for (let i = 0; i < users.length; i += 40) {
    const ids = users.slice(i, i + 40).map((u) => u.userId);
    const [prefs, people, notes] = await Promise.all([
      prefsFor(env, ids),
      d
        .select({ id: schema.users.id, orgId: schema.users.orgId, name: schema.users.name, email: schema.users.email, personalEmail: schema.scribes.personalEmail })
        .from(schema.users)
        .leftJoin(schema.scribes, eq(schema.scribes.userId, schema.users.id))
        .where(inArray(schema.users.id, ids)),
      d
        .select({ userId: schema.notifications.userId, kind: schema.notifications.kind, title: schema.notifications.title, urgent: schema.notifications.urgent, createdAt: schema.notifications.createdAt })
        .from(schema.notifications)
        .where(and(inArray(schema.notifications.userId, ids), gte(schema.notifications.createdAt, since))),
    ]);
    for (const person of people) {
      const zone = due.get(person.orgId);
      if (!zone) continue;
      const day = orgToday(zone, now);
      const pr = prefs.get(person.id)!;
      const mine = notes.filter((n) => n.userId === person.id && goesInDigest(n.kind as NotificationKind, n.urgent, pr));
      const to = person.personalEmail || person.email;
      if (!mine.length || !to) continue;
      const company = await companyIdentity(env, person.orgId);
      const res = await deliver(env, {
        orgId: person.orgId,
        kind: "notification",
        to,
        toName: person.name,
        subject: digestSubject(company.name, mine.length),
        body: digestBody(mine.map((n) => n.title), company.appUrl),
        subjectId: person.id,
        dedupeKey: `digest:${person.id}:${day}`,
      });
      if (res.status !== "skipped") sent++;
    }
  }
  return { sent };
}

export const digestSubject = (company: string, n: number) => `${company}: ${n} notification${n === 1 ? "" : "s"} from the last day`;

export function digestBody(titles: string[], appUrl: string): string {
  const lines = titles.slice(0, MAX_LINES).map((t) => `- ${t}`);
  const more = titles.length > MAX_LINES ? [`…and ${titles.length - MAX_LINES} more.`] : [];
  return [
    "Here are your notifications from the last 24 hours.",
    "",
    ...lines,
    ...more,
    "",
    `Open Roster: ${appUrl.replace(/\/$/, "")}/`,
    "",
    "You get one email a day because you chose it in My notifications. Urgent ones still come right away.",
  ].join("\n");
}
