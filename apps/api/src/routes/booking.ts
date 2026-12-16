/** Owned by workstream: Email automation and intro meetings. Intro Meetings and public Booking Link pages. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const bookingRoutes = new Hono<AppEnv>();
