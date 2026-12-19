/**
 * What changed since I last looked (EVE3, docs/adr/0044). Each manager's last visit to Calendar,
 * Coverage, Tasks, Open shifts and Approvals is stored; the Activity Log says what other people
 * changed since. Chiefs only hear about their own Divisions (docs/adr/0011, 0035).
 */
import { and, desc, eq, gt, inArray, isNull, ne, or } from "drizzle-orm";
import type { Context } from "hono";
import { changeLink, SEEN_MAX_ITEMS, SEEN_PAGE_ENTITIES, type ActivityEntity, type ChangeItem, type ChangesView, type SeenPage } from "@scribe-ops/shared";
import { providerScope } from "../auth/scope";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { visibleTo } from "../routes/tasks";
import { getTunables } from "../tunables/service";

const a = schema.activityLog;
const ps = schema.pageSeen;

/** Ids in chunks, because D1 caps bound parameters per statement. */
async function chunked<T>(ids: string[], run: (part: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 80) out.push(...(await run(ids.slice(i, i + 80))));
  return out;
}

/**
 * Records this visit and returns what changed since the one before. `since` (from the browser
 * tab) wins over the stored visit, so a reload keeps the same marks.
 */
export async function changesSince(c: Context<AppEnv>, page: SeenPage, tabSince: string | null | undefined, now = new Date()): Promise<ChangesView> {
  const u = c.var.user;
  const d = db(c.env.DB);
  const prev = await d.select({ seenAt: ps.seenAt }).from(ps).where(and(eq(ps.userId, u.userId), eq(ps.page, page))).get();
  const nowIso = now.toISOString();
  const floor = new Date(now.getTime() - (await getTunables(d, u.orgId))["notify.changedDays"] * 86_400_000).toISOString();
  let since = tabSince && tabSince <= nowIso ? tabSince : (prev?.seenAt ?? null);
  if (since && since < floor) since = floor;
  await d
    .insert(ps)
    .values({ userId: u.userId, orgId: u.orgId, page, seenAt: nowIso })
    .onConflictDoUpdate({ target: [ps.userId, ps.page], set: { seenAt: nowIso } });
  if (!since) return { page, since: null, count: 0, items: [], changedIds: [] };

  const rows = await d
    .select()
    .from(a)
    .where(
      and(
        eq(a.orgId, u.orgId),
        inArray(a.entityType, SEEN_PAGE_ENTITIES[page]),
        gt(a.createdAt, since),
        or(isNull(a.actorUserId), ne(a.actorUserId, u.userId)),
      ),
    )
    .orderBy(desc(a.createdAt))
    .limit(200);

  const { visible, related } = await inScope(c, rows);
  const changedIds = new Set<string>();
  for (const r of visible) {
    if (r.entityId) changedIds.add(r.entityId);
    const shiftId = r.entityId ? related.get(r.entityId) : undefined;
    if (shiftId) changedIds.add(shiftId);
  }
  const items: ChangeItem[] = visible.slice(0, SEEN_MAX_ITEMS).map((r) => ({
    id: r.id,
    at: r.createdAt,
    actorName: r.actorName,
    summary: r.summary,
    subject: r.subject,
    entityType: r.entityType as ActivityEntity,
    entityId: r.entityId,
    link: changeLink(page, r.entityType as ActivityEntity, related.get(r.entityId ?? "") ?? r.entityId),
  }));
  return { page, since, count: visible.length, items, changedIds: [...changedIds] };
}

type Row = typeof a.$inferSelect;

/**
 * Entries this manager may see, plus the Shift each request belongs to (so the Shift is marked
 * too). Senior roles see everything; chiefs see entries about Providers in their Divisions, and
 * Tasks they can see on the Tasks page.
 */
async function inScope(c: Context<AppEnv>, rows: Row[]): Promise<{ visible: Row[]; related: Map<string, string> }> {
  const d = db(c.env.DB);
  const ids = (type: string) => [...new Set(rows.filter((r) => r.entityType === type && r.entityId).map((r) => r.entityId!))];
  const related = new Map<string, string>();
  const reqs = await chunked(ids("shift_request"), (p) => d.select({ id: schema.shiftRequests.id, shiftId: schema.shiftRequests.shiftId }).from(schema.shiftRequests).where(inArray(schema.shiftRequests.id, p)));
  const drops = await chunked(ids("drop_request"), (p) => d.select({ id: schema.dropRequests.id, shiftId: schema.dropRequests.shiftId }).from(schema.dropRequests).where(inArray(schema.dropRequests.id, p)));
  for (const r of [...reqs, ...drops]) related.set(r.id, r.shiftId);

  const scope = await providerScope(c);
  if (scope === "all") return { visible: rows, related };
  const mine = new Set(scope);

  const shiftIds = [...new Set([...ids("shift"), ...ids("open_shift"), ...related.values()])];
  const shiftProvider = new Map(
    (await chunked(shiftIds, (p) => d.select({ id: schema.shifts.id, providerId: schema.shifts.providerId }).from(schema.shifts).where(inArray(schema.shifts.id, p)))).map((r) => [r.id, r.providerId]),
  );
  const patternProvider = new Map(
    (await chunked(ids("pattern"), (p) => d.select({ id: schema.weeklyPatterns.id, providerId: schema.weeklyPatterns.providerId }).from(schema.weeklyPatterns).where(inArray(schema.weeklyPatterns.id, p)))).map((r) => [r.id, r.providerId]),
  );
  const cardProvider = new Map(
    (await chunked(ids("time_card"), (p) => d.select({ id: schema.timeCardCorrections.id, providerId: schema.timeCardCorrections.providerId }).from(schema.timeCardCorrections).where(inArray(schema.timeCardCorrections.id, p)))).map((r) => [r.id, r.providerId]),
  );
  const taskRows = await chunked(ids("task"), (p) => d.select().from(schema.tasks).where(inArray(schema.tasks.id, p)));
  const seenTasks = new Set((await visibleTo(c, taskRows)).map((t) => t.id));

  const ok = (providerId: string | null | undefined) => !!providerId && mine.has(providerId);
  const visible = rows.filter((r) => {
    const id = r.entityId;
    if (r.entityType === "closure") return true;
    if (!id) return false;
    switch (r.entityType) {
      case "shift":
      case "open_shift":
        return ok(shiftProvider.get(id));
      case "shift_request":
      case "drop_request":
        return ok(shiftProvider.get(related.get(id) ?? ""));
      case "pattern":
        return ok(patternProvider.get(id));
      case "time_card":
        return ok(cardProvider.get(id));
      case "task":
        return seenTasks.has(id);
      default:
        return false;
    }
  });
  return { visible, related };
}
