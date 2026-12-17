/** A Short Notice Time Off Request is approved once its last Shift changes hands (docs/adr/0012). */
import { subscribe } from "../events/bus";
import { settleTimeOff } from "./service";

subscribe("shift.scribe_changed", async (e, { env, orgId }) => {
  if (e.toScribeId) await settleTimeOff(env, orgId, e.shiftId);
});
