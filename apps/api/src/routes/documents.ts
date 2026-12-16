/** Owned by workstream: Directories, documents and metrics. Preference Document upload/download via the DOCS R2 bucket. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const documentRoutes = new Hono<AppEnv>();
