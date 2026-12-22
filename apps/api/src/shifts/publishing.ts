/**
 * Draft schedules and publishing (docs/adr/0013). Owned by workstream 3: Calendar and scheduling.
 *
 * With draft schedules on, the org has a publishedThrough date: Shifts on Site-local dates
 * after it start as drafts, visible only to managers. Publishing through a date makes every
 * draft up to it visible at once and raises one schedule.published event, which sends one
 * notification per Scribe instead of one per Shift.
 */
import { and, eq, inArray, isNotNull, lt, max, ne, sql } from "drizzle-orm";
import { addDays, localDate, pickupBlock, type PublishResult, type PublishingState, dateFormat } from "@scribe-ops/shared";
import { scribesForSite } from "../clients/wall";
import { db, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { dateIn } from "../assistant/util";
import { notify } from "../notifications/notify";
import { handleShiftChange } from "../email/rules";
import { subscribe } from "../events/bus";
import { publishedThroughOf } from "./generate";
import { sendChangeNotices } from "./change-notices";
import { orgZone } from "../org-zone";

const t = schema.shifts;
/** D1 allows 100 bound parameters per statement. */
const ID_CHUNK = 90;

export async function publishingState(d: DB, orgId: string): Promise<PublishingState> {
  const [through, drafts] = await Promise.all([
    publishedThroughOf(d, orgId),
    d
      .select({ n: sql<number>`count(*)`, last: max(t.startsAt) })
      .from(t)
      .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
      .where(and(eq(t.orgId, orgId), eq(t.draft, true), ne(t.status, "cancelled")))
      .get(),
  ]);
  return { publishedThrough: through, draftCount: drafts?.n ?? 0, lastDraftDate: drafts?.last ? drafts.last.slice(0, 10) : null };
}

async function setPublishedThrough(d: DB, orgId: string, through: string | null): Promise<void> {
  await d
    .insert(schema.scheduleSettings)
    .values({ orgId, publishedThrough: through })
    .onConflictDoUpdate({ target: schema.scheduleSettings.orgId, set: { publishedThrough: through } });
}

/** Draft Shifts on Site-local dates up to `through` (all drafts when null). */
async function draftsThrough(d: DB, orgId: string, through: string | null) {
  const rows = await d
    .select({ id: t.id, startsAt: t.startsAt, scribeId: t.scribeId, status: t.status, tz: schema.sites.timezone })
    .from(t)
    .innerJoin(schema.sites, eq(schema.sites.id, t.siteId))
    .where(and(eq(t.orgId, orgId), eq(t.draft, true), through ? lt(t.startsAt, `${addDays(through, 2)}T00:00:00.000Z`) : undefined));
  return through ? rows.filter((r) => localDate(r.startsAt, r.tz) <= through) : rows;
}

/** Sets the same columns on many Shifts, in one D1 batch. */
export async function updateIds(d: DB, orgId: string, ids: string[], set: Partial<typeof t.$inferInsert>): Promise<void> {
  const stmts = [];
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    stmts.push(d.update(t).set(set).where(and(eq(t.orgId, orgId), inArray(t.id, ids.slice(i, i + ID_CHUNK)))));
  }
  if (stmts.length) await d.batch(stmts as [(typeof stmts)[number], ...(typeof stmts)[number][]]);
}

/**
 * Publishes every draft on or before `through`. With draft schedules on, later Shifts keep
 * starting as drafts; `keepDrafting: false` (turning draft schedules off) publishes them all.
 */
export async function publishThrough(
  d: DB,
  orgId: string,
  through: string | null,
  opts: { keepDrafting: boolean },
): Promise<{ result: PublishResult; event: { shiftIds: string[]; openShiftIds: string[]; scribeIds: string[] } }> {
  const rows = await draftsThrough(d, orgId, through);
  const ids = rows.map((r) => r.id);
  await updateIds(d, orgId, ids, { draft: false });
  // Publishing again through an earlier date (to send changes) never pulls the published date back.
  const current = opts.keepDrafting ? await publishedThroughOf(d, orgId) : null;
  const nextThrough = opts.keepDrafting ? (current && through && current > through ? current : through) : null;
  await setPublishedThrough(d, orgId, nextThrough);
  const live = rows.filter((r) => r.status !== "cancelled");
  const scribeIds = [...new Set(live.flatMap((r) => (r.scribeId ? [r.scribeId] : [])))];
  return {
    result: { published: ids.length, scribesNotified: scribeIds.length, publishedThrough: nextThrough },
    event: { shiftIds: ids, openShiftIds: live.filter((r) => r.status === "open").map((r) => r.id), scribeIds },
  };
}

/** Turns draft schedules on (from a date) without publishing anything. */
export async function startDrafting(d: DB, orgId: string, publishedThrough: string): Promise<void> {
  await setPublishedThrough(d, orgId, publishedThrough);
}

const longDate = (date: string) =>
  dateFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/**
 * One notice per Scribe with only what changed on their schedule (SCH2, shifts/change-notices.ts),
 * one about new Open Shifts, and Provider Notices for soon-unfilled ones.
 */
export async function announcePublished(
  env: Bindings,
  orgId: string,
  e: { through: string; shiftIds?: string[]; openShiftIds: string[]; scribeIds: string[]; actorUserId?: string },
): Promise<void> {
  const zone = await orgZone(db(env.DB), orgId);
  const when = e.through === "all" ? "" : ` through ${longDate(e.through)}`;
  await sendChangeNotices(env, orgId, { through: e.through, newShiftIds: e.shiftIds ?? [], actorUserId: e.actorUserId });
  if (e.openShiftIds.length) {
    const d = db(env.DB);
    const today = dateIn(new Date(), zone);
    const scribes = await d
      .select({ id: schema.scribes.id, active: schema.scribes.active, soloFrom: schema.scribes.soloFrom, onProbation: schema.scribes.onProbation })
      .from(schema.scribes)
      .where(and(eq(schema.scribes.orgId, orgId), isNotNull(schema.scribes.userId)));
    // The client wall (docs/adr/0035): only Scribes who can see at least one of the new Open Shifts.
    const openSites = [...new Set((await d.select({ siteId: schema.shifts.siteId }).from(schema.shifts).where(inArray(schema.shifts.id, e.openShiftIds.slice(0, 90)))).map((r) => r.siteId))];
    const reaches = await Promise.all(openSites.map((siteId) => scribesForSite(d, orgId, siteId)));
    const reach = reaches.some((r) => r === "all") ? "all" : new Set(reaches.flatMap((r) => (r === "all" ? [] : [...r])));
    const eligible = scribes.filter((s) => !pickupBlock(s, today) && (reach === "all" || reach.has(s.id))).map((s) => s.id);
    if (eligible.length) {
      const n = e.openShiftIds.length;
      await notify(env, {
        orgId,
        to: { scribeIds: eligible },
        kind: "open_shift",
        title: `${n} new open ${n === 1 ? "shift" : "shifts"}${when}`,
        body: "The new schedule has shifts with no scribe yet. Pick one up in Roster.",
        link: "/open-shifts",
        dedupeKey: `published-open:${e.through}:${today}`,
      });
    }
    // Email rules for "a shift is left without a scribe" (docs/adr/0038).
    for (const id of e.openShiftIds) await handleShiftChange(env, orgId, { shiftId: id, fromScribeId: null, toScribeId: null, openedOnly: true }).catch(() => undefined);
  }
}

subscribe("schedule.published", async (e, { env, orgId }) => announcePublished(env, orgId, e));
