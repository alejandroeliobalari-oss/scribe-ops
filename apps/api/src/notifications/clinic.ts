/**
 * Clinic Notices (COM6): Clinic Contacts who asked for it get an email when a Shift at their
 * Site in the next CLINIC_NOTICE_DAYS days changes Scribe or loses its Scribe. Like Provider
 * Notices, several events for one change collapse into one email.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import { CLINIC_NOTICE_DAYS } from "@scribe-ops/shared";
import { subscribe } from "../events/bus";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, shiftValues } from "../email/context";
import { deliver } from "../email/outbox";
import { getMessagingSettings } from "./settings";

const BUCKET_MS = 5 * 60_000;

export function clinicNoticeText(v: { providerName: string; siteName: string; date: string; time: string; scribeName: string | null; contactName: string; admin: string }) {
  const first = v.contactName.trim().split(/\s+/)[0] ?? v.contactName;
  const subject = v.scribeName
    ? `Scribe update: ${v.providerName}, ${v.date}`
    : `${v.providerName} has no scribe yet on ${v.date}`;
  const line = v.scribeName
    ? `${v.scribeName} will be scribing for ${v.providerName} on ${v.date}, ${v.time} at ${v.siteName}.`
    : `${v.providerName}'s shift on ${v.date}, ${v.time} at ${v.siteName} doesn't have a scribe at the moment. We're working on covering it and will update you.`;
  return { subject, body: `Hi ${first},\n\n${line}\n\nThanks,\n${v.admin}` };
}

export async function sendClinicNotices(env: Bindings, orgId: string, shiftId: string, now = Date.now()): Promise<number> {
  const settings = await getMessagingSettings(env, orgId);
  if (!settings.clinicNoticesOn) return 0;
  const ctx = await loadShiftContext(env, orgId, shiftId);
  if (!ctx || ctx.shift.status === "cancelled") return 0;
  const starts = Date.parse(ctx.shift.startsAt);
  if (starts <= now || starts - now > CLINIC_NOTICE_DAYS * 86_400_000) return 0;
  const contacts = await db(env.DB)
    .select()
    .from(schema.clinicContacts)
    .where(
      and(
        eq(schema.clinicContacts.orgId, orgId),
        eq(schema.clinicContacts.siteId, ctx.site.id),
        eq(schema.clinicContacts.notifyCoverage, true),
        isNotNull(schema.clinicContacts.email),
      ),
    );
  if (!contacts.length) return 0;
  const v = shiftValues(ctx);
  const admin = await adminName(env, orgId);
  let sent = 0;
  for (const c of contacts) {
    const { subject, body } = clinicNoticeText({
      providerName: ctx.provider.name,
      siteName: ctx.site.name,
      date: v["shift.date"] ?? "",
      time: v["shift.time"] ?? "",
      scribeName: ctx.scribe?.name ?? null,
      contactName: c.name,
      admin,
    });
    const res = await deliver(env, {
      orgId,
      kind: "clinic_notice",
      to: c.email!,
      toName: c.name,
      subject,
      body,
      subjectId: shiftId,
      dedupeKey: `clinic:${c.id}:${shiftId}:${ctx.scribe?.id ?? "none"}:${Math.floor(now / BUCKET_MS)}`,
    });
    if (res.status === "sent" || res.status === "needs_manual") sent++;
  }
  return sent;
}

subscribe("shift.scribe_changed", async (e, { env, orgId }) => {
  await sendClinicNotices(env, orgId, e.shiftId);
});
subscribe("shift.opened", async (e, { env, orgId }) => {
  await sendClinicNotices(env, orgId, e.shiftId);
});
