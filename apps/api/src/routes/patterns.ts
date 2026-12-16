/** Owned by workstream: Shift calendar and weekly patterns. Weekly Pattern CRUD and Shift generation. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const patternRoutes = new Hono<AppEnv>();
