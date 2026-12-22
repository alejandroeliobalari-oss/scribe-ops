/**
 * Snooze Tasks, approvals and change requests (EVE9, docs/adr/0044). Each manager snoozes for
 * themselves only: the item is hidden from their lists and counts until the time they picked,
 * then a notification brings it back. Deciding the item ends the snooze by itself (it leaves
 * the lists anyway), and the cron skips items that are no longer waiting.
 */
import { inActiveCompany } from "../company/active";
import { and, eq, gt, isNull, lte, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import { type SnoozeInput, type SnoozeItemType, type SnoozeView } from "@scribe-ops/shared";
import { db, newId, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";
import { getTunables } from "../tunables/service";

const s = schema.snoozes;

/** The table behind each item type, to check the id belongs to the org. */
const TABLES = {
  task: schema.tasks,
  call_out: schema.callOuts,
  pickup: schema.shiftRequests,
  drop: schema.dropRequests,
  swap: schema.shiftSwaps,
  time_card: schema.timeCardCorrections,
  time_off: schema.timeOffRequests,
  overtime: schema.overtimeApprovals,
  suggestion: schema.suggestions,
  scribe_change: schema.scribeChangeRequests,
  credential: schema.credentialSubmissions,
} as const satisfies Record<SnoozeItemType, unknown>;

/** Still waiting for someone? (status open/pending, whatever each table calls it). */
const WAITING: Record<SnoozeItemType, string[]> = {
  task: ["open"],
  call_out: ["awaiting_chief"],
  pickup: ["pending"],
  drop: ["pending"],
  swap: ["awaiting_manager"],
  time_card: ["pending"],
  time_off: ["finding_coverage"],
  overtime: ["pending"],
  suggestion: ["pending"],
  scribe_change: ["pending"],
  credential: ["pending"],
};

async function itemStatus(env: Bindings, orgId: string, type: SnoozeItemType, id: string): Promise<string | null> {
  const t = TABLES[type] as unknown as { id: SQLiteColumn; orgId: SQLiteColumn; status: SQLiteColumn };
  const row = (await db(env.DB)
    .select({ status: t.status })
    .from(TABLES[type] as never)
    .where(and(eq(t.id, id), eq(t.orgId, orgId)))
    .get()) as { status: string } | undefined;
  return row?.status ?? null;
}

export type SnoozeResult = { ok: true; view: SnoozeView } | { ok: false; error: "not_found" | "too_far" | "past" };

export async function snooze(env: Bindings, user: { orgId: string; userId: string }, input: SnoozeInput, now = new Date()): Promise<SnoozeResult> {
  const until = new Date(input.until);
  if (until.getTime() <= now.getTime()) return { ok: false, error: "past" };
  if (until.getTime() - now.getTime() > (await getTunables(db(env.DB), user.orgId))["notify.snoozeMaxDays"] * 86_400_000) return { ok: false, error: "too_far" };
  if (!(await itemStatus(env, user.orgId, input.itemType, input.itemId))) return { ok: false, error: "not_found" };
  const set = { until: until.toISOString(), title: input.title, link: input.link, endedAt: null };
  await db(env.DB)
    .insert(s)
    .values({ id: newId("snz"), orgId: user.orgId, userId: user.userId, itemType: input.itemType, itemId: input.itemId, ...set })
    .onConflictDoUpdate({ target: [s.userId, s.itemType, s.itemId], set });
  return { ok: true, view: { itemType: input.itemType, itemId: input.itemId, until: set.until, title: input.title, link: input.link } };
}

export async function unsnooze(env: Bindings, user: { orgId: string; userId: string }, itemType: SnoozeItemType, itemId: string): Promise<void> {
  await db(env.DB).delete(s).where(and(eq(s.orgId, user.orgId), eq(s.userId, user.userId), eq(s.itemType, itemType), eq(s.itemId, itemId)));
}

export async function mySnoozes(env: Bindings, user: { orgId: string; userId: string }, now = new Date()): Promise<SnoozeView[]> {
  const rows = await db(env.DB)
    .select()
    .from(s)
    .where(and(eq(s.orgId, user.orgId), eq(s.userId, user.userId), isNull(s.endedAt), gt(s.until, now.toISOString())))
    .orderBy(s.until)
    .limit(200);
  return rows.map((r) => ({ itemType: r.itemType as SnoozeItemType, itemId: r.itemId, until: r.until, title: r.title, link: r.link }));
}

/**
 * SQL that is true when `idColumn` is NOT snoozed by this user right now, for list and count
 * queries (Today's approval counts, the Tasks list).
 */
export function notSnoozed(userId: string, itemType: SnoozeItemType, idColumn: SQLiteColumn, now = new Date()): SQL {
  return sql`${idColumn} not in (select item_id from snoozes where user_id = ${userId} and item_type = ${itemType} and ended_at is null and until > ${now.toISOString()})`;
}

/** Cron (every 5 minutes): snoozes that ran out come back with a notification. */
export async function runSnoozeReturns(env: Bindings, now = new Date()): Promise<{ returned: number }> {
  const d = db(env.DB);
  const due = await d.select().from(s).where(and(isNull(s.endedAt), lte(s.until, now.toISOString()), inActiveCompany(s.orgId))).limit(40);
  let returned = 0;
  for (const r of due) {
    // Claim it first so two overlapping runs can't both notify.
    const claimed = await d.update(s).set({ endedAt: nowIso() }).where(and(eq(s.id, r.id), isNull(s.endedAt))).returning({ id: s.id });
    if (!claimed[0]) continue;
    const type = r.itemType as SnoozeItemType;
    const status = await itemStatus(env, r.orgId, type, r.itemId);
    // Decided or deleted meanwhile: nothing to bring back.
    if (!status || !WAITING[type].includes(status)) continue;
    await notify(env, {
      orgId: r.orgId,
      to: { userIds: [r.userId] },
      kind: "snooze_ended",
      title: `Back from snooze: ${r.title}`.slice(0, 200),
      body: "You snoozed this. It's back in your list.",
      link: r.link,
      dedupeKey: `snooze:${r.id}:${r.until}`,
      noCovers: true,
    });
    returned++;
  }
  return { returned };
}
