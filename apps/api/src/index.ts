import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireUser } from "./auth/session";
import { hubFor } from "./live/hub";
import { meRoutes } from "./routes/me";
import { siteRoutes } from "./routes/sites";
import { shiftRoutes } from "./routes/shifts";
import { patternRoutes } from "./routes/patterns";
import { openShiftRoutes } from "./routes/open-shifts";
import { emailRoutes } from "./routes/email";
import { bookingRoutes } from "./routes/booking";
import { directoryRoutes } from "./routes/directory";
import { documentRoutes } from "./routes/documents";
import { metricsRoutes } from "./routes/metrics";
import { widgetRoutes } from "./routes/widget";
import { assistantRoutes } from "./routes/assistant";
import { taskRoutes } from "./routes/tasks";
import "./events/subscribers";
import { ASSISTANT_CRON, runAssistantCron } from "./assistant/cron";
import { db } from "./db/client";
import { GENERATOR_CRON, generateAll } from "./shifts/generate";

export { LiveHub } from "./live/hub";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  const allowed = [c.env.APP_URL, "capacitor://localhost", "https://localhost", "tauri://localhost", "http://tauri.localhost"];
  return cors({ origin: (o) => (allowed.includes(o) ? o : null), credentials: true })(c, next);
});

app.onError((err, c) => {
  if (err instanceof ZodError) return c.json({ error: "invalid_input", issues: err.issues }, 400);
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return c.json({ error: "internal" }, 500);
});

app.get("/health", (c) => c.json({ ok: true }));
app.route("/auth", authRoutes);

/** Live sync: one WebSocket per client, fanned out by the org's LiveHub. */
app.get("/live", requireUser(), (c) => hubFor(c.env, c.var.user.orgId).fetch(c.req.raw));

const api = new Hono<AppEnv>()
  .route("/me", meRoutes)
  .route("/sites", siteRoutes)
  .route("/shifts", shiftRoutes)
  .route("/patterns", patternRoutes)
  .route("/open-shifts", openShiftRoutes)
  .route("/email", emailRoutes)
  .route("/booking", bookingRoutes)
  .route("/directory", directoryRoutes)
  .route("/documents", documentRoutes)
  .route("/metrics", metricsRoutes)
  .route("/widget", widgetRoutes)
  .route("/assistant", assistantRoutes)
  .route("/tasks", taskRoutes);
app.route("/api", api);

export type Api = typeof api;

export default {
  fetch: app.fetch,
  /** Cron Triggers (e.g. day-before Shift Reminders) are added by the email workstream. */
  async scheduled(event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    if (event.cron === ASSISTANT_CRON) ctx.waitUntil(runAssistantCron(env, new Date(event.scheduledTime)));
    // Shift generator: keeps Weekly Patterns materialised GENERATION_WEEKS ahead.
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(generateAll(db(env.DB)));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
