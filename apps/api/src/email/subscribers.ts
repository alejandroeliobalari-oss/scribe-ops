/** Automatic shift emails: every scribe change (and every opened shift) runs the email rules (docs/adr/0038). */
import { subscribe } from "../events/bus";
import { handleShiftChange } from "./rules";

subscribe("shift.scribe_changed", async (e, ctx) =>
  void (await handleShiftChange(ctx.env, ctx.orgId, { shiftId: e.shiftId, fromScribeId: e.fromScribeId, toScribeId: e.toScribeId, via: e.via ?? null })),
);
// Some paths only raise shift.opened (closures, restoring a cancelled shift); the dedupe key merges it with scribe_changed.
subscribe("shift.opened", async (e, ctx) => void (await handleShiftChange(ctx.env, ctx.orgId, { shiftId: e.shiftId, fromScribeId: null, toScribeId: null, openedOnly: true })));
