/**
 * Open Shift cards in the Main chat, or the Client's home chat (docs/adr/0024, 0035): every time Roster tells scribes about an
 * Open Shift or a Posted Shift (notifyOpenShift), the same Shift is posted in the Main chat as
 * a card with a one-tap Pick up. The card posts once per opening; it raises no chat alert,
 * because the open shift notification already went out.
 */
import { and, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import type { Bindings } from "../env";
import { chatOnFor, ensureOrgChannels, homeChatKey, postMessage } from "./service";
import { loadWall } from "../clients/wall";

/** Same reach as the open shift notification: Shifts further out are posted closer to the day. */
export const CARD_WITHIN_DAYS = 21;

export async function postShiftCard(env: Bindings, orgId: string, shiftId: string): Promise<boolean> {
  const d = db(env.DB);
  const s = await d
    .select({
      status: schema.shifts.status,
      draft: schema.shifts.draft,
      startsAt: schema.shifts.startsAt,
      openedAt: schema.shifts.openedAt,
      postedAt: schema.shifts.postedAt,
      divisionId: schema.providers.divisionId,
      siteId: schema.shifts.siteId,
    })
    .from(schema.shifts)
    .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
    .where(and(eq(schema.shifts.id, shiftId), eq(schema.shifts.orgId, orgId)))
    .get();
  if (!s || s.draft || s.status === "cancelled") return false;
  if (s.status === "assigned" && !s.postedAt) return false;
  const ms = Date.parse(s.startsAt) - Date.now();
  if (ms < 0 || ms > CARD_WITHIN_DAYS * 86_400_000) return false;
  if (!(await chatOnFor(env, orgId, s.divisionId))) return false;
  await ensureOrgChannels(d, orgId);
  // Once the org has Clients, the card goes in the home chat of the Site's Client; a Site not
  // placed in a Client yet gets no card, since no chat reaches every Client (docs/adr/0035).
  const wall = await loadWall(d, orgId);
  const client = wall.siteGroup.get(s.siteId);
  if (wall.on && !client) return false;
  const main = await d
    .select()
    .from(schema.chatChannels)
    .where(and(eq(schema.chatChannels.orgId, orgId), eq(schema.chatChannels.uniqueKey, wall.on && client ? homeChatKey(wall, client) : "everyone")))
    .get();
  if (!main || main.archivedAt) return false;
  const pending: Promise<unknown>[] = [];
  const row = await postMessage(
    env,
    { waitUntil: (p) => pending.push(p) },
    orgId,
    main,
    { userId: null, name: "Roster", role: "system" },
    { shiftId, dedupeKey: `shift:${shiftId}:${s.postedAt ?? s.openedAt ?? s.startsAt}` },
    { alert: false },
  );
  await Promise.allSettled(pending);
  return !!row;
}
