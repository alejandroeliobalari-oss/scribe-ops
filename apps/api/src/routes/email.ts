/** Owned by workstream: Email automation and intro meetings. Gmail connection, templates, send log. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const emailRoutes = new Hono<AppEnv>();
