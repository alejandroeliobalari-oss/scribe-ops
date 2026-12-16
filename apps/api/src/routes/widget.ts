/** Owned by workstream: Android and Mac wrappers + widget. GET /summary for the Android widget (bearer token auth). */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const widgetRoutes = new Hono<AppEnv>();
