/**
 * Tell each scribe only what changed (SCH2, docs/adr/0025). Owned by round-two workstream 1.
 *
 * Each publish saves, per Scribe, the Shifts they were told about (schedule_snapshots). The next
 * publish compares the Scribe's Shifts now with that snapshot and sends one notice with only
 * what is new, moved or removed. Scribes with nothing changed hear nothing.
 *
 * The first publish after this shipped has no snapshots, so it only reports the Shifts that
 * publish made visible (what the old single "schedule is out" notice covered).
 */
import { and, eq, gt, isNotNull, ne } from "drizzle-orm";
import { addDays, describeChange, isEmptyChange, localDate, scheduleDiff, shortDay, type SnapShift } from "@scribe-ops/shared";
import { db, nowIso, schema } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { published } from "./published";
import { orgZone } from "../org-zone";

const t = schema.shifts;
/** Past this many Scribes with only new Shifts, they share one notice (keeps a publish within D1's per-request query budget). */
const PERSONAL_LIMIT = 20;

/** Every Scribe's published, assigned Shifts from now through `through` (Site-local date). */
async function currentShifts(env: Bindings, orgId: string, through: string, now: string): Promise<Map<string, SnapShift[]>> {
  const zone = await orgZone(db(env.DB), orgId);
  const rows = await db(env.DB)
    .select({ id: t.id, scribeId: t.scribeId, startsAt: t.startsAt, endsAt: t.endsAt, siteId: t.siteId, providerId: t.providerId, tz: schema.sites.timezone })
    .from(t)
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .where(and(eq(t.orgId, orgId), isNotNull(t.scribeId), ne(t.status, "cancelled"), published(t), gt(t.startsAt, now)));
  const out = new Map<string, SnapShift[]>();
  for (const r of rows) {
    const tz = r.tz || zone;
    if (localDate(r.startsAt, tz) > through) continue;
    const list = out.get(r.scribeId!) ?? [];
    list.push({ id: r.id, startsAt: r.startsAt, endsAt: r.endsAt, siteId: r.siteId, providerId: r.providerId, tz });
    out.set(r.scribeId!, list);
  }
  return out;
}

/**
 * Sends the change notices for a publish and saves the new snapshots. `through` is the publish
 * date ("all" when draft schedules were turned off); `newShiftIds` are the Shifts it made visible.
 * Returns how many Scribes were told.
 */
export async function sendChangeNotices(
  env: Bindings,
  orgId: string,
  e: { through: string; newShiftIds: string[]; actorUserId?: string },
  at = new Date(),
): Promise<number> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const now = at.toISOString();
  const today = dateIn(at, zone);
  const through = e.through === "all" ? addDays(today, 366) : e.through;
  const [current, snaps, sites] = await Promise.all([
    currentShifts(env, orgId, through, now),
    d.select().from(schema.scheduleSnapshots).where(eq(schema.scheduleSnapshots.orgId, orgId)),
    d.select({ id: schema.sites.id, name: schema.sites.name }).from(schema.sites).where(eq(schema.sites.orgId, orgId)),
  ]);
  const siteNames = new Map(sites.map((s) => [s.id, s.name]));
  const siteName = (id: string) => siteNames.get(id) ?? "the site";
  const before = new Map(snaps.map((s) => [s.scribeId, s.shifts]));
  const firstTime = !snaps.length;
  const fresh = new Set(e.newShiftIds);

  const personal: { scribeId: string; title: string; body: string }[] = [];
  const onlyNew: string[] = [];
  for (const scribeId of new Set([...current.keys(), ...before.keys()])) {
    const after = current.get(scribeId) ?? [];
    const change = firstTime
      ? { added: after.filter((s) => fresh.has(s.id)), removed: [], changed: [] }
      : scheduleDiff(before.get(scribeId) ?? [], after, now);
    if (isEmptyChange(change)) continue;
    const text = describeChange(change, { through, siteName });
    personal.push({ scribeId, ...text });
    if (!change.changed.length && !change.removed.length) onlyNew.push(scribeId);
  }

  // Many Scribes with only new Shifts: one shared notice for them, personal ones for the rest.
  const shared = personal.length > PERSONAL_LIMIT ? new Set(onlyNew) : new Set<string>();
  let told = 0;
  const key = `changes:${through}:${now.slice(0, 16)}`;
  if (shared.size) {
    told += shared.size;
    await notify(env, {
      orgId,
      to: { scribeIds: [...shared] },
      kind: "schedule_changed",
      title: `New shifts on your schedule through ${shortDay(through).replace(/^\w+ /, "")}`,
      body: "Check them in Roster.",
      link: "/",
      dedupeKey: key,
      exceptUserId: e.actorUserId,
    });
  }
  for (const p of personal) {
    if (shared.has(p.scribeId)) continue;
    told++;
    await notify(env, { orgId, to: { scribeIds: [p.scribeId] }, kind: "schedule_changed", title: p.title, body: p.body, link: "/", dedupeKey: key, exceptUserId: e.actorUserId });
  }

  // Save what each Scribe now knows. Rows for Scribes with nothing left are removed.
  const stamp = nowIso();
  const s = schema.scheduleSnapshots;
  const stmts: Parameters<ReturnType<typeof db>["batch"]>[0][number][] = [d.delete(s).where(eq(s.orgId, orgId))];
  for (const [scribeId, shifts] of current) {
    stmts.push(d.insert(s).values({ orgId, scribeId, through, shifts, publishedAt: stamp }));
  }
  await d.batch(stmts as [(typeof stmts)[number], ...(typeof stmts)[number][]]);
  return told;
}
