/**
 * WhatsApp shift requests become Tasks. The Admin shares or pastes WhatsApp messages into
 * Roster (WhatsApp's own API can't read the groups the team uses: docs/adr/0008); the AI finds
 * shift requests in them and each one becomes an open Task linked to the scribe and shift.
 */
import { and, eq, gte, lt } from "drizzle-orm";
import { createTask } from "../assistant/apply";
import type { AiRunner } from "../assistant/extract";
import { dateIn, shiftLabel } from "../assistant/util";
import { db, newId, schema } from "../db/client";
import type { Bindings } from "../env";
import { emitLive } from "../live/hub";
import { readShiftRequests, type AssignedShiftRef, type DatedShiftRef, type WhatsAppContext } from "./read";
import { orgZone } from "../org-zone";

const HORIZON_DAYS = 60;

export interface WhatsAppResult {
  /** Tasks created from this share. */
  created: { id: string; title: string }[];
  /** Requests that already had the same open Task (shared twice). */
  duplicates: number;
}

async function loadContext(env: Bindings, orgId: string, now: Date, fromScribeId?: string | null): Promise<WhatsAppContext> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const sh = schema.shifts;
  const scribes = await d
    .select({ id: schema.scribes.id, name: schema.scribes.name })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), eq(schema.scribes.active, true)));
  const rows = await d
    .select({
      id: sh.id,
      status: sh.status,
      scribeId: sh.scribeId,
      startsAt: sh.startsAt,
      endsAt: sh.endsAt,
      siteName: schema.sites.name,
      timezone: schema.sites.timezone,
      providerName: schema.providers.name,
    })
    .from(sh)
    .innerJoin(schema.sites, eq(schema.sites.id, sh.siteId))
    .innerJoin(schema.providers, eq(schema.providers.id, sh.providerId))
    .where(
      and(
        eq(sh.orgId, orgId),
        gte(sh.startsAt, new Date(now.getTime() - 12 * 3_600_000).toISOString()),
        lt(sh.startsAt, new Date(now.getTime() + HORIZON_DAYS * 86_400_000).toISOString()),
      ),
    )
    .orderBy(sh.startsAt)
    .limit(200);
  const ref = (r: (typeof rows)[number]): DatedShiftRef => ({ id: r.id, label: shiftLabel(r), date: dateIn(new Date(r.startsAt), r.timezone) });
  return {
    today: dateIn(now, zone),
    scribes,
    openShifts: rows.filter((r) => r.status === "open").slice(0, 40).map(ref),
    assignedShifts: rows
      .filter((r) => r.status === "assigned" && r.scribeId)
      .slice(0, 80)
      .map((r): AssignedShiftRef => ({ ...ref(r), scribeId: r.scribeId! })),
    fromScribeId: fromScribeId && scribes.some((s) => s.id === fromScribeId) ? fromScribeId : null,
  };
}

export async function tasksFromWhatsApp(
  env: Bindings,
  orgId: string,
  ai: AiRunner,
  input: { text: string; fromScribeId?: string | null },
  now = new Date(),
): Promise<WhatsAppResult> {
  const ctx = await loadContext(env, orgId, now, input.fromScribeId);
  const requests = await readShiftRequests(ai, input.text, ctx);
  const d = db(env.DB);
  const result: WhatsAppResult = { created: [], duplicates: 0 };
  for (const r of requests) {
    // Sharing the same message twice shouldn't make a second Task.
    const same = await d
      .select({ id: schema.tasks.id })
      .from(schema.tasks)
      .where(and(eq(schema.tasks.orgId, orgId), eq(schema.tasks.status, "open"), eq(schema.tasks.title, r.title)))
      .get();
    if (same) {
      result.duplicates++;
      continue;
    }
    const task = await createTask(
      env,
      orgId,
      { title: r.title, details: r.details, dueDate: r.dueDate, scribeId: r.scribeId, shiftId: r.shiftId },
      "whatsapp",
    );
    await d.insert(schema.automationLog).values({ id: newId("aut"), orgId, kind: "task_from_whatsapp", subjectId: task.id });
    await emitLive(env, orgId, { entity: "task", id: task.id, op: "create" });
    result.created.push({ id: task.id, title: task.title });
  }
  return result;
}
