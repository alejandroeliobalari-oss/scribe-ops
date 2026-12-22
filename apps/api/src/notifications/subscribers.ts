/**
 * Notifications raised by domain events: Scribes hear when a Shift is added to or taken
 * off their schedule, and when a new Open Shift appears that they could pick up.
 * Notifications raised by a specific action (a pickup request, a denial) are sent by
 * that route instead.
 */
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { FOLLOWED_NOTICE_DAYS, pickupBlock, shiftPerks, wantsOpenShiftAlert } from "@scribe-ops/shared";
import { subscribe } from "../events/bus";
import { scribesForSite } from "../clients/wall";
import { db, schema } from "../db/client";
import { dateIn } from "../assistant/util";
import { shiftLabel } from "../activity/record";
import { notify } from "./notify";
import { postShiftCard } from "../chat/cards";
import type { Bindings } from "../env";
import { offerWaitlist } from "../shift-tools/waitlist";
import { followersOf } from "../shift-tools/follows";
import { orgZone } from "../org-zone";

/** Open Shifts further out than this don't ping every Scribe (the generator opens weeks ahead). */
const OPEN_SHIFT_NOTICE_DAYS = 21;
/** An Open or Posted Shift starting within this many hours is urgent: high-priority push, and a text for Scribes who opted in. */
export const URGENT_WITHIN_HOURS = 36;

subscribe("shift.scribe_changed", async (e, { env, orgId }) => {
  const d = db(env.DB);
  // Without the trailing Scribe name: the recipient knows who they are.
  const label = ((await shiftLabel(d, orgId, e.shiftId)) ?? "a shift").replace(/ · [^·]+$/, "");
  const toName = e.toScribeId
    ? (await d.select({ name: schema.scribes.name }).from(schema.scribes).where(eq(schema.scribes.id, e.toScribeId)).get())?.name
    : null;
  if (e.toScribeId) {
    await notify(env, {
      orgId,
      to: { scribeIds: [e.toScribeId] },
      kind: "shift_added",
      title: "A shift was added to your schedule",
      body: label,
      link: "/",
      dedupeKey: `added:${e.shiftId}:${e.toScribeId}:${e.fromScribeId ?? "-"}`,
      exceptUserId: e.actorUserId,
    });
  }
  if (e.fromScribeId) {
    await notify(env, {
      orgId,
      to: { scribeIds: [e.fromScribeId] },
      kind: "shift_removed",
      title: toName ? `${toName} took one of your shifts` : "A shift was taken off your schedule",
      body: label,
      link: "/",
      dedupeKey: `removed:${e.shiftId}:${e.fromScribeId}:${e.toScribeId ?? "-"}`,
      exceptUserId: e.actorUserId,
    });
  }
});

subscribe("shift.opened", async (e, { env, orgId }) => {
  await notifyOpenShift(env, orgId, e.shiftId, null);
});

/**
 * Tells every Scribe who could pick it up about an Open Shift or a Posted Shift. Scribes on the
 * Pickup Waitlist hear first and alone (shift-tools/waitlist.ts); followers of its Provider or
 * Site hear further ahead, and Scribes who chose "only what I follow" hear nothing else
 * (shift-tools/follows.ts, docs/adr/0026).
 */
export async function notifyOpenShift(
  env: Bindings,
  orgId: string,
  shiftId: string,
  postedByScribeId: string | null,
  opts: { skipWaitlist?: boolean } = {},
): Promise<void> {
  const zone = await orgZone(db(env.DB), orgId);
  const d = db(env.DB);
  const shift = await d
    .select({
      startsAt: schema.shifts.startsAt,
      status: schema.shifts.status,
      draft: schema.shifts.draft,
      providerId: schema.shifts.providerId,
      providerName: schema.providers.name,
      siteId: schema.shifts.siteId,
      incentiveCents: schema.shifts.incentiveCents,
      incentiveNote: schema.shifts.incentiveNote,
      precharted: schema.shifts.precharted,
      personalIncentiveCents: schema.shifts.personalIncentiveCents,
      language: sql<string | null>`coalesce(${schema.shifts.language}, ${schema.providers.language})`,
      genderPreference: sql<"female" | "male" | null>`coalesce(${schema.shifts.genderPreference}, ${schema.providers.genderPreference})`,
      forTimeOff: schema.shifts.timeOffRequestId,
    })
    .from(schema.shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId)))
    .get();
  if (!shift || shift.status === "cancelled" || shift.draft) return;
  const ms = Date.parse(shift.startsAt) - Date.now();
  if (ms < 0 || ms > FOLLOWED_NOTICE_DAYS * 86_400_000) return;
  // Waitlisted Scribes get the first chance; everyone else hears once their hold ends.
  if (!opts.skipWaitlist && (await offerWaitlist(env, orgId, shiftId, postedByScribeId))) return;
  // Chat (docs/adr/0024): the same Shift goes in the Main chat as a card with Pick up. After the
  // waitlist check, so a Shift held for waitlisted Scribes isn't offered to everyone in chat.
  await postShiftCard(env, orgId, shiftId).catch((err) => console.error("chat card failed", err));
  const today = dateIn(new Date(), zone);
  const scribes = await d
    .select({
      id: schema.scribes.id,
      active: schema.scribes.active,
      soloFrom: schema.scribes.soloFrom,
      onProbation: schema.scribes.onProbation,
      alerts: schema.scribes.openShiftAlerts,
    })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), isNotNull(schema.scribes.userId)));
  const followers = await followersOf(env, orgId, shift.providerId, shift.siteId);
  const daysAhead = ms / 86_400_000;
  // The client wall (docs/adr/0035): only Scribes of the Site's Client hear about it.
  const reach = await scribesForSite(d, orgId, shift.siteId);
  const eligible = scribes.filter(
    (s) =>
      s.id !== postedByScribeId &&
      !pickupBlock(s, today) &&
      (reach === "all" || reach.has(s.id)) &&
      wantsOpenShiftAlert({ alerts: s.alerts, follows: followers.has(s.id), daysAhead, usualDays: OPEN_SHIFT_NOTICE_DAYS }),
  );
  if (!eligible.length) return;
  const label = ((await shiftLabel(d, orgId, shiftId)) ?? "").replace(/ · [^·]+$/, "");
  const poster = postedByScribeId
    ? (await d.select({ name: schema.scribes.name }).from(schema.scribes).where(eq(schema.scribes.id, postedByScribeId)).get())?.name
    : null;
  const title = postedByScribeId
    ? shift.forTimeOff
      ? `${poster ?? "A scribe"} needs coverage: take it right away`
      : "A shift was posted for pickup"
    : "New open shift";
  const base = {
    orgId,
    kind: "open_shift" as const,
    body: `${label}${shiftPerks({ ...shift, personalFrom: poster })}`,
    link: "/open-shifts",
    dedupeKey: `open:${shiftId}:${today}`,
    urgent: ms <= URGENT_WITHIN_HOURS * 3_600_000,
  };
  const fans = eligible.filter((s) => followers.has(s.id)).map((s) => s.id);
  const others = eligible.filter((s) => !followers.has(s.id)).map((s) => s.id);
  if (fans.length) await notify(env, { ...base, to: { scribeIds: fans }, title: `You follow ${shift.providerName}: ${title.charAt(0).toLowerCase()}${title.slice(1)}` });
  if (others.length) await notify(env, { ...base, to: { scribeIds: others }, title });
}
