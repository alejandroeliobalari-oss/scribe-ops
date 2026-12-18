/** Automatic shift emails (Provider Notices, Scribe emails): react to Shift changes published by the calendar and open-shifts modules. */
import { subscribe } from "../events/bus";
import { sendProviderNotice } from "./notices";
import { sendPickupEmails } from "./pickups";
import { sendScribeChangeEmails } from "./shift-changes";

subscribe("shift.scribe_changed", async (e, ctx) => void (await sendProviderNotice(ctx.env, ctx.orgId, e.shiftId)));
subscribe("shift.opened", async (e, ctx) => void (await sendProviderNotice(ctx.env, ctx.orgId, e.shiftId)));
// Filling an Open Shift is also a scribe change; the dedupe key stops a second email if both events fire.
subscribe("shift.filled", async (e, ctx) => void (await sendProviderNotice(ctx.env, ctx.orgId, e.shiftId)));
// Scribe portal pickups: confirmation to the Scribe who got it, and a note to whoever Posted it.
subscribe("shift.picked_up", async (e, ctx) => void (await sendPickupEmails(ctx.env, ctx.orgId, e)));
// A manager changed who's on a Shift: "Shift assigned" to the new Scribe, "No longer needed" to the old one.
subscribe("shift.scribe_changed", async (e, ctx) => void (await sendScribeChangeEmails(ctx.env, ctx.orgId, e)));
