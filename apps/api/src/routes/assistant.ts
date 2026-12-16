/** Owned by workstream: AI assistant: LDA, inbox and Review Queue. Review Queue (suggestions), LDA requests, departures. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const assistantRoutes = new Hono<AppEnv>();
