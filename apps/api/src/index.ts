import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { routePath } from "hono/route";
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
import { scribeProfileRoutes } from "./routes/scribe-profiles";
import { documentRoutes } from "./routes/documents";
import { metricsRoutes } from "./routes/metrics";
import { assistantRoutes } from "./routes/assistant";
import { taskRoutes } from "./routes/tasks";
import { sheetRoutes } from "./routes/sheets";
import { whatsappRoutes, whatsappWebhook } from "./routes/whatsapp";
import { messageRoutes, myNoticeRoutes } from "./routes/messages";
import { shiftCommentRoutes } from "./routes/shift-comments";
import { chatRoutes } from "./routes/chat";
import { portalRoutes } from "./routes/portal";
import { teamRoutes } from "./routes/team";
import { activityRoutes } from "./routes/activity";
import { notificationRoutes } from "./routes/notifications";
import { scheduleRoutes } from "./routes/schedule";
import { timeOffRoutes } from "./routes/time-off";
import { patientInfoFromZod } from "./ops/patient-info";
import { securityRoutes } from "./routes/security";
import { guarded, reportError } from "./ops/errors";
import { BOOKING_READ, BOOKING_WRITE, SIGN_IN, rateLimit } from "./ops/rate-limit";
import { runNightlyOps } from "./ops/cron";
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
import { runTimeCardReminders } from "./time-cards/service";
import { portalTimeCardRoutes, timeCardRoutes } from "./routes/time-cards";
import "./events/subscribers";
import { ASSISTANT_CRON, runAssistantCron } from "./assistant/cron";
import { GENERATOR_CRON } from "./shifts/generate";
import { runGeneratorCron } from "./shifts/cron";
import { runMessagingEvery5, runMessagingHourly } from "./notifications/cron";
import { runReportEmails } from "./assistant/briefing";
import { insightRoutes } from "./routes/insights";
import { adminToolRoutes } from "./routes/admin-tools";
import { purgeDeleted } from "./admin/restore";
import { attendanceRoutes, portalClockRoutes } from "./routes/attendance";
import { peopleRoutes } from "./routes/people";
import { providerToolRoutes, publicProviderRoutes } from "./routes/provider-tools";
import { runAttendanceHourly, runPeopleDaily } from "./attendance/cron";
import { payrollRoutes } from "./routes/payroll";
import { runClockOutNudges, runPayPeriodClose, runPayrollDaily } from "./payroll/cron";
import { portalTrainingRoutes, publicRatingRoutes, talentRoutes } from "./routes/talent";
import { runTalentDaily, runTalentHourly } from "./talent/cron";

export { LiveHub } from "./live/hub";

const app = new Hono<AppEnv>();

app.use("*", async (c, next) => {
  const allowed = [c.env.APP_URL];
  return cors({ origin: (o) => (allowed.includes(o) ? o : null), credentials: true })(c, next);
});

app.onError((err, c) => {
  if (err instanceof ZodError) {
    // Text refused by the patient-info guard (docs/adr/0015) gets its own answer the web app can show.
    const phi = patientInfoFromZod(err);
    if (phi) return c.json(phi, 422);
    return c.json({ error: "invalid_input", issues: err.issues }, 400);
  }
  if (err instanceof HTTPException) return err.getResponse();
  // Error monitoring (docs/adr/0016): logged, counted and alerted. Route pattern only, never the body.
  const user = c.get("user") as AppEnv["Variables"]["user"] | undefined;
  c.executionCtx.waitUntil(reportError(c.env, { orgId: user?.orgId ?? null, where: `api ${c.req.method} ${routePath(c, -1) || c.req.path}`, error: err }));
  return c.json({ error: "internal" }, 500);
});

app.get("/health", (c) => c.json({ ok: true }));
// Rate limits on pages anyone can reach without signing in (docs/adr/0016).
app.get("/api/booking/public/*", rateLimit(BOOKING_READ));
app.post("/api/booking/public/*", rateLimit(BOOKING_WRITE));
app.get("/auth/google/login", rateLimit(SIGN_IN));
// Provider read-only links and pulse (workstream 7): public, token in the URL.
app.get("/api/public/*", rateLimit(BOOKING_READ));
app.post("/api/public/*", rateLimit(BOOKING_WRITE));
app.route("/auth", authRoutes);
/** WhatsApp Business number webhook (public, signed by Meta; off until configured). */
app.route("/webhooks/whatsapp", whatsappWebhook);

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
  .route("/scribe-profiles", scribeProfileRoutes)
  .route("/documents", documentRoutes)
  .route("/metrics", metricsRoutes)
  .route("/insights", insightRoutes)
  .route("/admin-tools", adminToolRoutes)
  .route("/assistant", assistantRoutes)
  .route("/tasks", taskRoutes)
  .route("/sheets", sheetRoutes)
  .route("/whatsapp", whatsappRoutes)
  // Before /portal so the portal's own routes don't shadow it (workstream 4).
  .route("/portal/coverage", coveragePortalRoutes)
  // Chat (docs/adr/0024): the same routes for the portal and the admin app.
  .route("/portal/chat", chatRoutes)
  .route("/chat", chatRoutes)
  .route("/portal/clock", portalClockRoutes)
  .route("/portal/time-cards", portalTimeCardRoutes)
  .route("/portal/training", portalTrainingRoutes)
  .route("/portal", portalRoutes)
  .route("/team", teamRoutes)
  .route("/activity", activityRoutes)
  .route("/notifications", notificationRoutes)
  .route("/time-off", timeOffRoutes)
  .route("/time-cards", timeCardRoutes)
  .route("/kudos", kudosRoutes)
  // Private calendar feeds (POR1): no sign-in, the token in the URL is the secret.
  .route("/feeds", feedRoutes)
  .route("/schedule", scheduleRoutes)
  .route("/security", securityRoutes)
  .route("/calendar", calendarRoutes)
  .route("/coverage", coverageRoutes)
  .route("/import", importRoutes)
  .route("/export", exportRoutes)
  .route("/messages", messageRoutes)
  .route("/notices", myNoticeRoutes)
  .route("/shift-comments", shiftCommentRoutes)
  // Workstream 7: attendance, people and providers (docs/adr/0019)
  .route("/attendance", attendanceRoutes)
  .route("/payroll", payrollRoutes)
  .route("/people", peopleRoutes)
  .route("/provider-tools", providerToolRoutes)
  .route("/public", publicProviderRoutes)
  // Workstream 5 round two: people, training and quality (docs/adr/0029)
  .route("/talent", talentRoutes)
  .route("/public/ratings", publicRatingRoutes);
app.route("/api", api);

export type Api = typeof api;
/** The Hono app, for tests that call routes directly (test/tenant-isolation.test.ts). */
export { app };

export default {
  fetch: app.fetch,
  /** Cron Triggers, dispatched by schedule. Each module adds its own line (keep the list in wrangler.jsonc in step). */
  async scheduled(event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    // Every job is guarded: a failure is reported (ops/errors.ts) instead of vanishing.
    if (event.cron === ASSISTANT_CRON) ctx.waitUntil(guarded(env, "cron assistant", () => runAssistantCron(env, new Date(event.scheduledTime))));
    // Nightly backup and data retention (ops/cron.ts); the free plan allows 5 Cron Triggers per account, so this shares the daily one.
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(runNightlyOps(env, new Date(event.scheduledTime)));
    // Restore deleted records (workstream 8): drop copies older than 90 days.
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(guarded(env, "cron purge deleted", () => purgeDeleted(env, new Date(event.scheduledTime))));
    // Shift generator, then reminders about regular schedules that end soon (shifts/cron.ts).
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(guarded(env, "cron shift generator", () => runGeneratorCron(env)));
    // Hourly Shift Reminders (email/cron.ts).
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron shift reminders", () => runEmailCron(env)));
    // Notifications and messaging: queued push/SMS and send-later reminders every 5 minutes; weekly preview and bounce check hourly.
    if (event.cron === ASSISTANT_CRON) ctx.waitUntil(guarded(env, "cron messaging", () => runMessagingEvery5(env, new Date(event.scheduledTime))));
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron messaging hourly", () => runMessagingHourly(env, new Date(event.scheduledTime))));
    // Time card correction reminders before the pay period cutoff (time-cards/service.ts).
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron time card reminders", () => runTimeCardReminders(env, new Date(event.scheduledTime))));
    // Reports (workstream 8): Monday briefing and monthly leadership report check the local hour themselves.
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron report emails", () => runReportEmails(env, new Date(event.scheduledTime))));
    // Coverage: escalation ladder every 5 minutes, morning Open Shift Digest (coverage/cron.ts).
    if (event.cron === COVERAGE_CRON) ctx.waitUntil(guarded(env, "cron coverage", () => runCoverageCron(env, new Date(event.scheduledTime))));
    // Attendance, people and providers (attendance/cron.ts): missed clock-ins hourly; reminders and the monthly pulse daily.
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron attendance", () => runAttendanceHourly(env, new Date(event.scheduledTime))));
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(guarded(env, "cron people", () => runPeopleDaily(env, new Date(event.scheduledTime))));
    // Time off, attendance and payroll round two (payroll/cron.ts): clock-out nudges every 5 minutes,
    // pay period close reminders hourly, advance reminders, leave sync and points alerts daily.
    if (event.cron === ASSISTANT_CRON) ctx.waitUntil(guarded(env, "cron clock-out nudges", () => runClockOutNudges(env, new Date(event.scheduledTime))));
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron pay period close", () => runPayPeriodClose(env, new Date(event.scheduledTime))));
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(guarded(env, "cron payroll daily", () => runPayrollDaily(env, new Date(event.scheduledTime))));
    // People, training and quality (talent/cron.ts): trainer sign-off nudges hourly; coaching follow-ups and departed data cleanup daily.
    if (event.cron === EMAIL_CRON) ctx.waitUntil(guarded(env, "cron trainer sign-off", () => runTalentHourly(env, new Date(event.scheduledTime))));
    if (event.cron === GENERATOR_CRON) ctx.waitUntil(guarded(env, "cron talent", () => runTalentDaily(env, new Date(event.scheduledTime))));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
