/** Owned by workstream: Shift calendar and weekly patterns. Shifts CRUD, My Shifts. Publish shift.scribe_changed / shift.opened via events/bus when a Shift's Scribe changes. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const shiftRoutes = new Hono<AppEnv>();
