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
import { assistantRoutes } from "./routes/assistant";
import { taskRoutes } from "./routes/tasks";
import { sheetRoutes } from "./routes/sheets";
import { whatsappRoutes } from "./routes/whatsapp";
import { portalRoutes } from "./routes/portal";
import { teamRoutes } from "./routes/team";
import { activityRoutes } from "./routes/activity";
import { notificationRoutes } from "./routes/notifications";
import { scheduleRoutes } from "./routes/schedule";
import { timeOffRoutes } from "./routes/time-off";
import { kudosRoutes } from "./routes/kudos";
import { feedRoutes } from "./portal/feed";
import { calendarRoutes } from "./routes/calendar";
import { coverageRoutes } from "./routes/coverage";
import { coveragePortalRoutes } from "./routes/coverage-portal";
import { COVERAGE_CRON, runCoverageCron } from "./coverage/cron";
import { importRoutes } from "./routes/import";
import { exportRoutes } from "./routes/export";
import { activityMiddleware } from "./activity/middleware";
import { EMAIL_CRON, runEmailCron } from "./email/cron";
import "./events/subscribers";
import { ASSISTANT_CRON, runAssistantCron } from "./assistant/cron";
import { GENERATOR_CRON } from "./shifts/generate";
import { runGeneratorCron } from "./shifts/cron";

export { LiveHub } from "./live/hub";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  const allowed = [c.env.APP_URL];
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
  // Every write by a signed-in user lands in the Activity Log.
  .use("*", activityMiddleware())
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
  .route("/assistant", assistantRoutes)
  .route("/tasks", taskRoutes)
  .route("/sheets", sheetRoutes)
  .route("/whatsapp", whatsappRoutes)
  // Before /portal so the portal's own routes don't shadow it (workstream 4).
  .route("/portal/coverage", coveragePortalRoutes)
  .route("/portal", portalRoutes)
  .route("/team", teamRoutes)
  .route("/activity", activityRoutes)
  .route("/notifications", notificationRoutes)
  .route("/time-off", timeOffRoutes)
  .route("/kudos", kudosRoutes)
  // Private calendar feeds (POR1): no sign-in, the token in the URL is the secret.
  .route("/feeds", feedRoutes)
  .route("/schedule", scheduleRoutes)
  .route("/calendar", calendarRoutes)
  .route("/coverage", coverageRoutes)
  .route("/import", importRoutes)
  .route("/export", exportRoutes);
app.route("/api", api);

export type Api = typeof api;

export default {
  fetch: app.fetch,
  /** Cron Triggers, dispatched by schedule. Each module adds its own line (keep the list in wrangler.jsonc in step). */
  async scheduled(event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    if (event.cron === ASSISTANT_CRON) ctx.waitUntil(runAssistantCron(env, new Date(event.scheduledTime)));
    // Shift generator: keeps Weekly Patterns materialised GENERATION_WEEKS ahead.
    // Then reminds managers about regular schedules that end soon (shifts/cron.ts).
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(runGeneratorCron(env));
    // Hourly Shift Reminders (email/cron.ts).
    if (event.cron === EMAIL_CRON) ctx.waitUntil(runEmailCron(env));
    // Coverage: escalation ladder every 5 minutes, morning Open Shift Digest (coverage/cron.ts).
    if (event.cron === COVERAGE_CRON) ctx.waitUntil(runCoverageCron(env, new Date(event.scheduledTime)));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
