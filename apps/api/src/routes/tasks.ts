/** Owned by workstream: AI assistant: LDA, inbox and Review Queue. Tasks CRUD. */
import { Hono } from "hono";
import type { AppEnv } from "../env";

export const taskRoutes = new Hono<AppEnv>();
