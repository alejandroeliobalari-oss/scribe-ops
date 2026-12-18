/**
 * Scribe emails when a manager changes who is on a Shift (Automatic emails page):
 * - the Scribe put on it gets "Shift assigned";
 * - the Scribe taken off it (time off, call-out, reassigned) gets "No longer needed on a shift".
 * Portal pickups are left to pickups.ts, which words them as a pickup.
 */
import { and, eq } from "drizzle-orm";
import { renderTemplate } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, scribeValues, shiftValues } from "./context";
import { deliver } from "./outbox";
import { getEmailSettings } from "./settings";
import { getSystemTemplate } from "./templates";

const DAY = 86_400_000;
const BUCKET_MS = 5 * 60_000;

export async function sendScribeChangeEmails(
  env: Bindings,
  orgId: string,
  e: { shiftId: string; fromScribeId: string | null; toScribeId: string | null; via?: "pickup" },
  now = Date.now(),
): Promise<string[]> {
  if (e.via === "pickup") return ["pickup"];
  if (e.fromScribeId === e.toScribeId) return ["unchanged"];
  const settings = await getEmailSettings(env, orgId);
  if (!settings.assignEmailsOn && !settings.releasedEmailsOn) return ["off"];
  const ctx = await loadShiftContext(env, orgId, e.shiftId);
  if (!ctx) return ["no_shift"];
  if (ctx.shift.status === "cancelled" || ctx.shift.draft) return ["not_live"];
  const startsAt = Date.parse(ctx.shift.startsAt);
  if (startsAt <= now) return ["past"];
  if (startsAt - now > settings.scribeEmailDays * DAY) return ["too_far_ahead"];

  const out: string[] = [];
  const base = { ...shiftValues(ctx), "admin.name": await adminName(env, orgId) };

  // Only while the event still describes the Shift: a later change sends its own emails.
  if (e.toScribeId && settings.assignEmailsOn && ctx.scribe?.id === e.toScribeId) {
    if (ctx.scribe.personalEmail && ctx.scribe.active) {
      const tpl = await getSystemTemplate(env, orgId, "assigned_confirmation");
      const res = await deliver(env, {
        orgId,
        kind: "scribe_shift_email",
        to: ctx.scribe.personalEmail,
        toName: ctx.scribe.name,
        subject: renderTemplate(tpl.subject, base).text,
        body: renderTemplate(tpl.body, base).text,
        templateId: tpl.id,
        subjectId: e.shiftId,
        dedupeKey: `assigned_confirmation:${e.shiftId}:${e.toScribeId}:${ctx.shift.startsAt}`,
      });
      out.push(`assigned:${res.status}`);
    } else out.push("assigned:no_email");
  }

  if (e.fromScribeId && settings.releasedEmailsOn && ctx.scribe?.id !== e.fromScribeId) {
    const was = await db(env.DB)
      .select()
      .from(schema.scribes)
      .where(and(eq(schema.scribes.id, e.fromScribeId), eq(schema.scribes.orgId, orgId)))
      .get();
    if (was?.personalEmail && was.active) {
      const tpl = await getSystemTemplate(env, orgId, "scribe_released");
      const values = { ...base, ...scribeValues(was) };
      const res = await deliver(env, {
        orgId,
        kind: "scribe_shift_email",
        to: was.personalEmail,
        toName: was.name,
        subject: renderTemplate(tpl.subject, values).text,
        body: renderTemplate(tpl.body, values).text,
        templateId: tpl.id,
        subjectId: e.shiftId,
        dedupeKey: `scribe_released:${e.shiftId}:${was.id}:${Math.floor(now / BUCKET_MS)}`,
      });
      out.push(`released:${res.status}`);
    } else out.push("released:no_email");
  }
  return out;
}
