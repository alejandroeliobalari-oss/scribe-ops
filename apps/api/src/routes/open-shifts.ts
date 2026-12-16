/** Owned by workstream: Open shifts, requests and WhatsApp. Open Shifts, Shift Requests, Drop Requests, Fill Modes, Announcement drafts. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const openShiftRoutes = new Hono<AppEnv>();
