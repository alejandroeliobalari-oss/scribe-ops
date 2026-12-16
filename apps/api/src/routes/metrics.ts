/** Owned by workstream: Directories, documents and metrics. Metrics dashboard queries. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const metricsRoutes = new Hono<AppEnv>();
