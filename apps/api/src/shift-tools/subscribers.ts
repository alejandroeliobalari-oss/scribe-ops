/**
 * Domain event handlers for workstream 2, round two (docs/adr/0026): stamp why a Shift opened
 * (OPE7), and take a Scribe off a Shift's waitlist once they get it (OPE6).
 */
import { subscribe } from "../events/bus";
import { stampOpenReason } from "./open-reason";
import { doneWaiting } from "./waitlist";

subscribe("shift.opened", async (e, { env, orgId }) => {
  await stampOpenReason(env, orgId, e.shiftId);
});

subscribe("shift.scribe_changed", async (e, { env, orgId }) => {
  if (e.toScribeId) await doneWaiting(env, orgId, e.shiftId, e.toScribeId);
});
