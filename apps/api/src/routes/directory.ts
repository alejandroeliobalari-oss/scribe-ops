/** Owned by workstream: Directories, documents and metrics. Scribe and Provider directories, Site Training. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const directoryRoutes = new Hono<AppEnv>();
