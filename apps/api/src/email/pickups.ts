/**
 * Pickup emails (scribe portal, docs/adr/0009): when a Scribe gets a Shift they picked up,
 * they get a confirmation, and the Scribe who Posted it (if any) hears who took it. The
 * Provider's notice comes from the shift.scribe_changed event (notices.ts).
 */
import { and, eq } from "drizzle-orm";
import { renderTemplate } from "@scribe-ops/shared";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { adminName, loadShiftContext, scribeValues, shiftValues } from "./context";
import { deliver } from "./outbox";
import { getEmailSettings } from "./settings";
import { getSystemTemplate } from "./templates";

export async function sendPickupEmails(
  env: Bindings,
  orgId: string,
  e: { shiftId: string; scribeId: string; fromScribeId: string | null },
): Promise<string[]> {
  const settings = await getEmailSettings(env, orgId);
  if (!settings.pickupEmailsOn) return ["off"];
  const ctx = await loadShiftContext(env, orgId, e.shiftId);
  if (!ctx || ctx.shift.status !== "assigned" || ctx.scribe?.id !== e.scribeId) return ["stale"];
  const out: string[] = [];
  const admin = await adminName(env, orgId);
  const picker = ctx.scribe;
  const base = { ...shiftValues(ctx), "admin.name": admin };

  if (picker.personalEmail) {
    const tpl = await getSystemTemplate(env, orgId, "pickup_confirmation");
    const res = await deliver(env, {
      orgId,
      kind: "pickup_email",
      to: picker.personalEmail,
      toName: picker.name,
      subject: renderTemplate(tpl.subject, base).text,
      body: renderTemplate(tpl.body, base).text,
      templateId: tpl.id,
      subjectId: e.shiftId,
      dedupeKey: `pickup_confirmation:${e.shiftId}:${picker.id}`,
    });
    out.push(`picker:${res.status}`);
  } else out.push("picker:no_email");

  if (e.fromScribeId) {
    const poster = await db(env.DB)
      .select()
      .from(schema.scribes)
      .where(and(eq(schema.scribes.id, e.fromScribeId), eq(schema.scribes.orgId, orgId)))
      .get();
    if (poster?.personalEmail) {
      const tpl = await getSystemTemplate(env, orgId, "posted_shift_taken");
      const values = { ...base, ...scribeValues(poster), "picked_up_by.name": picker.name };
      const res = await deliver(env, {
        orgId,
        kind: "pickup_email",
        to: poster.personalEmail,
        toName: poster.name,
        subject: renderTemplate(tpl.subject, values).text,
        body: renderTemplate(tpl.body, values).text,
        templateId: tpl.id,
        subjectId: e.shiftId,
        dedupeKey: `posted_shift_taken:${e.shiftId}:${poster.id}:${picker.id}`,
      });
      out.push(`poster:${res.status}`);
    } else out.push("poster:no_email");
  }
  return out;
}
