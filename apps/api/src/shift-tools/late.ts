/**
 * Running Late (OPE3, docs/adr/0026). A Scribe taps Running late on today's Shift: the Shift's
 * managers (its Division's Chief Scribes and the senior roles) hear at once, and if the Scribe
 * chooses, the Site's Clinic Contacts who get coverage emails do too. One notice per Shift; a
 * second tap updates it. Managers see it next to the Attendance Record (Attendance > Today).
 */
import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { canSayLate, lateText, type LateNoticeView, type RunningLateInput } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { shiftLabel } from "../activity/record";
import { deliver } from "../email/outbox";
import { adminName } from "../email/context";
import { getMessagingSettings } from "../notifications/settings";
import type { ProviderScope } from "../auth/scope";

const { shifts, lateNotices: late } = schema;

export type LateResult = { ok: true; id: string; clinicTold: number } | { ok: false; error: "not_your_shift" | "not_now" };

export async function sayRunningLate(
  env: Bindings,
  a: { orgId: string; userId: string; name: string },
  scribeId: string,
  shiftId: string,
  input: RunningLateInput,
): Promise<LateResult> {
  const d = db(env.DB);
  const s = await d
    .select({ startsAt: shifts.startsAt, endsAt: shifts.endsAt, siteId: shifts.siteId, providerName: schema.providers.name, siteName: schema.sites.name, tz: schema.sites.timezone })
    .from(shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
    .where(and(eq(shifts.id, shiftId), eq(shifts.orgId, a.orgId), eq(shifts.scribeId, scribeId), eq(shifts.status, "assigned"), eq(shifts.draft, false)))
    .get();
  if (!s) return { ok: false, error: "not_your_shift" };
  if (!canSayLate(s, Date.now())) return { ok: false, error: "not_now" };

  const id = newId("late");
  const saved = await d
    .insert(late)
    .values({ id, orgId: a.orgId, shiftId, scribeId, minutes: input.minutes })
    .onConflictDoUpdate({ target: late.shiftId, set: { minutes: input.minutes, createdAt: nowIso() } })
    .returning({ id: late.id, clinicToldAt: late.clinicToldAt });
  const noticeId = saved[0]?.id ?? id;
  const label = ((await shiftLabel(d, a.orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
  await notify(env, {
    orgId: a.orgId,
    to: { managersOfShift: shiftId },
    kind: "running_late",
    title: `${a.name} is running ${lateText(input.minutes)} late`,
    body: label,
    link: "/attendance",
    dedupeKey: `late:${shiftId}:${input.minutes}`,
    urgent: true,
    exceptUserId: a.userId,
  });

  let clinicTold = 0;
  if (input.tellClinic && (await getMessagingSettings(env, a.orgId)).clinicNoticesOn) {
    const contacts = await d
      .select({ id: schema.clinicContacts.id, name: schema.clinicContacts.name, email: schema.clinicContacts.email })
      .from(schema.clinicContacts)
      .where(and(eq(schema.clinicContacts.orgId, a.orgId), eq(schema.clinicContacts.siteId, s.siteId), eq(schema.clinicContacts.notifyCoverage, true), isNotNull(schema.clinicContacts.email)));
    const admin = await adminName(env, a.orgId);
    const first = a.name.trim().split(/\s+/)[0] ?? a.name;
    for (const c of contacts) {
      const res = await deliver(env, {
        orgId: a.orgId,
        kind: "clinic_notice",
        to: c.email!,
        toName: c.name,
        subject: `${first} is running a little late for ${s.providerName}`,
        body: `Hi ${c.name.trim().split(/\s+/)[0]},\n\n${a.name}, ${s.providerName}'s scribe today at ${s.siteName}, is running ${lateText(input.minutes)} late and is on the way.\n\nThanks,\n${admin}`,
        subjectId: shiftId,
        dedupeKey: `late:${c.id}:${shiftId}:${input.minutes}`,
      });
      if (res.status === "sent" || res.status === "needs_manual") clinicTold++;
    }
    if (clinicTold) await d.update(late).set({ clinicToldAt: nowIso() }).where(eq(late.id, noticeId));
  }
  return { ok: true, id: noticeId, clinicTold };
}

/** Running Late notices since a moment (default: the last 24 hours), for the managers' Attendance page. */
export async function lateNotices(env: Bindings, orgId: string, scope: ProviderScope, since = new Date(Date.now() - 86_400_000).toISOString()): Promise<LateNoticeView[]> {
  if (scope !== "all" && !scope.length) return [];
  const rows = await db(env.DB)
    .select({
      id: late.id,
      shiftId: late.shiftId,
      scribeId: late.scribeId,
      scribeName: schema.scribes.name,
      providerId: shifts.providerId,
      providerName: schema.providers.name,
      siteName: schema.sites.name,
      siteTimezone: schema.sites.timezone,
      startsAt: shifts.startsAt,
      minutes: late.minutes,
      clinicToldAt: late.clinicToldAt,
      createdAt: late.createdAt,
    })
    .from(late)
    .innerJoin(shifts, eq(shifts.id, late.shiftId))
    .innerJoin(schema.scribes, eq(schema.scribes.id, late.scribeId))
    .innerJoin(schema.providers, eq(schema.providers.id, shifts.providerId))
    .innerJoin(schema.sites, eq(schema.sites.id, shifts.siteId))
    .where(and(eq(late.orgId, orgId), gte(late.createdAt, since)))
    .orderBy(desc(late.createdAt))
    .limit(200);
  return rows
    .filter((r) => scope === "all" || scope.includes(r.providerId))
    .map(({ providerId: _p, clinicToldAt, ...r }) => ({ ...r, clinicTold: !!clinicToldAt }));
}

/** My Running Late notices for Shifts that haven't ended (portal: shows "You said ~10 min late"). */
export async function myLateNotices(env: Bindings, orgId: string, scribeId: string): Promise<{ shiftId: string; minutes: number }[]> {
  return db(env.DB)
    .select({ shiftId: late.shiftId, minutes: late.minutes })
    .from(late)
    .innerJoin(shifts, eq(shifts.id, late.shiftId))
    .where(and(eq(late.orgId, orgId), eq(late.scribeId, scribeId), sql`julianday(${shifts.endsAt}) > julianday('now')`));
}
