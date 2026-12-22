/**
 * Owned by workstream: Email automation and intro meetings. Intro Meetings and public Booking Link pages.
 *
 * The Admin creates a Booking Link for a Scribe; the app emails it to the Scribe's personal
 * email. The link opens a public page (no sign-in) that offers the Admin's free calendar
 * slots; booking creates a Google Calendar event with a Meet link and Google sends the invite.
 * Only a hash of the link's token is stored.
 */
import { inActiveCompany } from "../company/active";
import { Hono } from "hono";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { BookSlotInput, renderTemplate, type CreateBookingLinkResult, type IntroMeeting, type PublicBooking } from "@scribe-ops/shared";
import { newToken, requireManager, sha256Hex } from "../auth/session";
import { db, newId, schema } from "../db/client";
import { recordActivity, shiftWhen } from "../activity/record";
import { MANAGERS, notify } from "../notifications/notify";
import type { AppEnv, Bindings } from "../env";
import { emitLive } from "../live/hub";
import { GoogleNotConnectedError, getGoogleConnection } from "../google/token";
import { createIntroEvent, deleteEvent, getBusy } from "../booking/calendar";
import { computeSlots, slotWindow } from "../booking/slots";
import { adminName, firstName, scribeValues } from "../email/context";
import { deliver } from "../email/outbox";
import { getEmailSettings } from "../email/settings";
import { getSystemTemplate } from "../email/templates";
import { companyAppUrl } from "../company/identity";

const m = schema.introMeetings;

async function listMeetings(env: Bindings, orgId: string, id?: string): Promise<IntroMeeting[]> {
  const rows = await db(env.DB)
    .select({
      meeting: {
        id: m.id,
        scribeId: m.scribeId,
        status: m.status,
        startsAt: m.startsAt,
        endsAt: m.endsAt,
        meetLink: m.meetLink,
        createdAt: m.createdAt,
      },
      scribe: { name: schema.scribes.name, personalEmail: schema.scribes.personalEmail },
    })
    .from(m)
    .innerJoin(schema.scribes, eq(m.scribeId, schema.scribes.id))
    .where(id ? and(eq(m.orgId, orgId), eq(m.id, id)) : eq(m.orgId, orgId))
    .orderBy(desc(m.createdAt))
    .limit(200);
  return rows.map(({ meeting, scribe }) => ({
    id: meeting.id,
    scribeId: meeting.scribeId,
    scribeName: scribe.name,
    scribeEmail: scribe.personalEmail,
    status: meeting.status,
    startsAt: meeting.startsAt,
    endsAt: meeting.endsAt,
    meetLink: meeting.meetLink,
    createdAt: meeting.createdAt,
  }));
}

async function meetingByToken(env: Bindings, token: string) {
  if (!token || token.length < 20) return null;
  const d = db(env.DB);
  const meeting = await d.select().from(m).where(and(eq(m.bookingTokenHash, await sha256Hex(token)), inActiveCompany(m.orgId))).get();
  if (!meeting) return null;
  const scribe = await d.select().from(schema.scribes).where(and(eq(schema.scribes.id, meeting.scribeId), eq(schema.scribes.orgId, meeting.orgId))).get();
  return scribe ? { meeting, scribe } : null;
}

/** Free slots right now, or [] with calendarConnected=false when Google isn't connected. */
async function freeSlots(env: Bindings, orgId: string) {
  const settings = await getEmailSettings(env, orgId);
  const now = Date.now();
  try {
    const { timeMin, timeMax } = slotWindow(settings, now);
    const busy = await getBusy(env, orgId, timeMin, timeMax);
    return { settings, slots: computeSlots(settings, now, busy), calendarConnected: true };
  } catch (err) {
    if (err instanceof GoogleNotConnectedError) return { settings, slots: [], calendarConnected: false };
    throw err;
  }
}

const live = (env: Bindings, ctx: { waitUntil(p: Promise<unknown>): void }, orgId: string, id: string, op: "create" | "update") =>
  ctx.waitUntil(emitLive(env, orgId, { entity: "intro_meeting", id, op }));

/**
 * Creates a Booking Link for a Scribe and, with sendEmail, emails it to their personal email.
 * Replaces any unbooked link for that Scribe. Also used by New hire in one step (onboarding/service.ts).
 */
export async function createBookingLink(
  env: Bindings,
  orgId: string,
  scribe: typeof schema.scribes.$inferSelect,
  actor: { userId: string; name: string },
  sendEmail: boolean,
): Promise<{ id: string; bookingUrl: string; email: CreateBookingLinkResult["email"] }> {
  const d = db(env.DB);
  await d.update(m).set({ status: "cancelled", bookingTokenHash: null }).where(and(eq(m.orgId, orgId), eq(m.scribeId, scribe.id), eq(m.status, "link_sent")));
  const token = newToken();
  const id = newId("mtg");
  await d.insert(m).values({ id, orgId, scribeId: scribe.id, status: "link_sent", bookingTokenHash: await sha256Hex(token) });
  const bookingUrl = `${await companyAppUrl(env, orgId)}/book/${token}`;

  let email: CreateBookingLinkResult["email"] = { status: "skipped", composeUrl: null, error: null };
  if (sendEmail) {
    if (!scribe.personalEmail) {
      email = { status: "skipped", composeUrl: null, error: "No personal email on file. Copy the link and send it yourself." };
    } else {
      const tpl = await getSystemTemplate(env, orgId, "booking_invite");
      const values = { ...scribeValues(scribe), "booking.link": bookingUrl, "admin.name": actor.name };
      const res = await deliver(env, {
        orgId,
        kind: "booking_invite",
        to: scribe.personalEmail,
        toName: scribe.name,
        subject: renderTemplate(tpl.subject, values).text,
        body: renderTemplate(tpl.body, values).text,
        templateId: tpl.id,
        subjectId: id,
        sentBy: actor.userId,
      });
      email = { status: res.status, composeUrl: res.status === "sent" ? null : res.composeUrl, error: res.error };
    }
  }
  return { id, bookingUrl, email };
}

export const bookingRoutes = new Hono<AppEnv>()
  // ---- Admin -----------------------------------------------------------
  .get("/", requireManager("edit_directory"), async (c) => c.json(await listMeetings(c.env, c.var.user.orgId)))
  /** Creates a Booking Link for a Scribe and emails it. Replaces any unbooked link for that Scribe. */
  .post("/", requireManager("edit_directory"), async (c) => {
    const { scribeId, sendEmail } = z.object({ scribeId: z.string().min(1), sendEmail: z.boolean().default(true) }).parse(await c.req.json());
    const orgId = c.var.user.orgId;
    const scribe = await db(c.env.DB).select().from(schema.scribes).where(and(eq(schema.scribes.id, scribeId), eq(schema.scribes.orgId, orgId))).get();
    if (!scribe) return c.json({ error: "not_found" }, 404);
    const { id, bookingUrl, email } = await createBookingLink(c.env, orgId, scribe, { userId: c.var.user.userId, name: c.var.user.name }, sendEmail);
    live(c.env, c.executionCtx, orgId, id, "create");
    const [meeting] = await listMeetings(c.env, orgId, id);
    const body: CreateBookingLinkResult = { meeting: meeting!, bookingUrl, email };
    return c.json(body, 201);
  })
  .post("/:id/cancel", requireManager("edit_directory"), async (c) => {
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    const row = await db(c.env.DB).select().from(m).where(and(eq(m.id, id), eq(m.orgId, orgId))).get();
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.calendarEventId && row.status === "booked") {
      try {
        await deleteEvent(c.env, orgId, row.calendarEventId);
      } catch (err) {
        console.warn("could not delete calendar event", err);
      }
    }
    await db(c.env.DB).update(m).set({ status: "cancelled", bookingTokenHash: null }).where(eq(m.id, id));
    live(c.env, c.executionCtx, orgId, id, "update");
    return c.json({ ok: true });
  })
  .post("/:id/done", requireManager("edit_directory"), async (c) => {
    const orgId = c.var.user.orgId;
    const id = c.req.param("id");
    const res = await db(c.env.DB)
      .update(m)
      .set({ status: "done", bookingTokenHash: null })
      .where(and(eq(m.id, id), eq(m.orgId, orgId)))
      .returning({ id: m.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    live(c.env, c.executionCtx, orgId, id, "update");
    return c.json({ ok: true });
  })

  // ---- Public Booking Link (no sign-in; the token is the credential) -------
  .get("/public/:token", async (c) => {
    const found = await meetingByToken(c.env, c.req.param("token"));
    if (!found) return c.json({ error: "not_found" }, 404);
    const { meeting, scribe } = found;
    const open = meeting.status === "link_sent";
    const { settings, slots, calendarConnected } = open
      ? await freeSlots(c.env, meeting.orgId)
      : { settings: await getEmailSettings(c.env, meeting.orgId), slots: [], calendarConnected: !!(await getGoogleConnection(c.env, meeting.orgId)) };
    const body: PublicBooking = {
      firstName: firstName(scribe.name),
      status: meeting.status,
      timezone: settings.bookingTimezone,
      meetingMinutes: settings.meetingMinutes,
      startsAt: meeting.startsAt,
      meetLink: meeting.meetLink,
      slots,
      calendarConnected,
      // PUB8: who the visitor will meet, shown before and after booking.
      hostName: await adminName(c.env, meeting.orgId).catch(() => null),
    };
    c.header("cache-control", "no-store");
    return c.json(body);
  })
  .post("/public/:token", async (c) => {
    const { startsAt } = BookSlotInput.parse(await c.req.json());
    const found = await meetingByToken(c.env, c.req.param("token"));
    if (!found) return c.json({ error: "not_found" }, 404);
    const { meeting, scribe } = found;
    if (meeting.status !== "link_sent") return c.json({ error: "already_booked" }, 409);
    if (!scribe.personalEmail) return c.json({ error: "no_email" }, 400);

    // Re-check against the live calendar so two people can't take the same slot.
    const { settings, slots } = await freeSlots(c.env, meeting.orgId);
    const start = new Date(startsAt).toISOString();
    if (!slots.includes(start)) return c.json({ error: "slot_taken" }, 409);
    const end = new Date(Date.parse(start) + settings.meetingMinutes * 60_000).toISOString();

    // Claim the meeting before creating the event, so a double submit books once.
    const d = db(c.env.DB);
    const claimed = await d
      .update(m)
      .set({ status: "booked", startsAt: start, endsAt: end })
      .where(and(eq(m.id, meeting.id), inArray(m.status, ["link_sent"])))
      .returning({ id: m.id });
    if (!claimed[0]) return c.json({ error: "already_booked" }, 409);

    try {
      const admin = await adminName(c.env, meeting.orgId);
      const ev = await createIntroEvent(c.env, meeting.orgId, {
        requestId: meeting.id,
        startsAt: start,
        endsAt: end,
        timeZone: settings.bookingTimezone,
        attendeeEmail: scribe.personalEmail,
        attendeeName: scribe.name,
        summary: `Intro meeting: ${scribe.name}${admin ? ` and ${admin}` : ""}`,
        description: "Intro meeting booked through the Booking Link.",
      });
      await d.update(m).set({ calendarEventId: ev.id, meetLink: ev.meetLink }).where(eq(m.id, meeting.id));
      await d.insert(schema.automationLog).values({ id: newId("aut"), orgId: meeting.orgId, kind: "booking_invite", subjectId: meeting.id });
      live(c.env, c.executionCtx, meeting.orgId, meeting.id, "update");
      c.executionCtx.waitUntil(
        Promise.all([
          recordActivity(c.env, {
            orgId: meeting.orgId,
            actor: { type: "public", userId: null, name: scribe.name },
            action: "meeting.booked",
            entityType: "intro_meeting",
            entityId: meeting.id,
            summary: "Booked an intro meeting",
          }),
          notify(c.env, {
            orgId: meeting.orgId,
            to: MANAGERS,
            kind: "meeting_booked",
            title: `${scribe.name} booked an intro meeting`,
            body: shiftWhen(start, settings.bookingTimezone),
            link: "/meetings",
            dedupeKey: `booked:${meeting.id}`,
          }),
        ]),
      );
      return c.json({ ok: true, startsAt: start, meetLink: ev.meetLink });
    } catch (err) {
      await d.update(m).set({ status: "link_sent", startsAt: null, endsAt: null }).where(eq(m.id, meeting.id));
      console.error("booking failed", err);
      return c.json({ error: "calendar_failed" }, 502);
    }
  });
