import { portalRound3Routes, scribeInsightRoutes } from "./routes/portal-round3";
import { credentialRoutes, portalCredentialRoutes } from "./routes/credentials";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { ZodError } from "zod";
import { routePath } from "hono/route";
import type { AppEnv } from "./env";
import { authRoutes } from "./auth/routes";
import { requireUser } from "./auth/session";
import { hubFor, LIVE_CHANNELS, LIVE_NAME, LIVE_USER, syncLiveChannels } from "./live/hub";
import { liveChannelIds } from "./chat/service";
import { db } from "./db/client";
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
import { portalShiftToolRoutes, publicEmergencyRoutes, shiftToolRoutes, smsWebhook } from "./routes/shift-tools";
import "./shift-tools/subscribers";
import { messageRoutes, myNoticeRoutes } from "./routes/messages";
import { shiftCommentRoutes } from "./routes/shift-comments";
import { chatRoutes } from "./routes/chat";
import { portalRoutes } from "./routes/portal";
import { onboardingRoutes, portalOnboardingRoutes } from "./routes/onboarding";
import { trainingStepRoutes } from "./routes/training-steps";
import { shiftRuleRoutes } from "./routes/shift-rules";
import { teamRoutes } from "./routes/team";
import { activityRoutes } from "./routes/activity";
import { notificationRoutes } from "./routes/notifications";
import { scheduleRoutes } from "./routes/schedule";
import { timeOffRoutes } from "./routes/time-off";
import { patientInfoFromZod } from "./ops/patient-info";
import { securityRoutes } from "./routes/security";
import { reportError } from "./ops/errors";
import { job, checkMissedJobs } from "./ops/heartbeat";
import { runAdminHealthHourly } from "./admin/health-cron";
import { retryFeedbackReports } from "./ease/feedback-board";
import { adminHealthRoutes } from "./routes/admin-health";
import { settingsHistoryMiddleware } from "./admin/settings-history";
import { AI_PER_ORG, AI_PER_USER, BOOKING_READ, BOOKING_WRITE, EMAIL_LINK, SIGN_IN, SIGN_UP_CHECK, rateLimit, rateLimitSignedIn } from "./ops/rate-limit";
import { runNightlyOps } from "./ops/cron";
import { sameOriginSocket, securityHeaders } from "./ops/security-headers";
import { kudosRoutes } from "./routes/kudos";
import { feedRoutes } from "./portal/feed";
import { planningRoutes } from "./routes/planning";
import { calendarRoutes } from "./routes/calendar";
import { coverageRoutes } from "./routes/coverage";
import { coveragePortalRoutes } from "./routes/coverage-portal";
import { COVERAGE_CRON, runCoverageCron } from "./coverage/cron";
import { importRoutes } from "./routes/import";
import { exportRoutes } from "./routes/export";
import { activityMiddleware } from "./activity/middleware";
import { EMAIL_CRON, runEmailCron, runEmailRulesEvery5 } from "./email/cron";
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
import { followUpRoutes } from "./routes/follow-up";
import { runSnoozeReturns } from "./follow-up/snoozes";
import { runNotificationDigest } from "./follow-up/digest";
import { purgeOldViews } from "./follow-up/usage";
import { attendanceRoutes, portalClockRoutes } from "./routes/attendance";
import { peopleRoutes } from "./routes/people";
import { providerToolRoutes, publicProviderRoutes } from "./routes/provider-tools";
import { runAttendanceHourly, runPeopleDaily } from "./attendance/cron";
import { clientReportRoutes } from "./routes/client-reports";
import { clientRoutes } from "./routes/clients";
import { structureRoutes } from "./routes/structure";
import { rolesRoutes } from "./routes/roles";
import { clientPortalRoutes } from "./routes/client-portal";
import { providerPortalRoutes } from "./routes/provider-portal";
import { clientSuccessRoutes } from "./routes/client-success";
import { clientToolsRoutes } from "./routes/client-tools";
import { runClientMonthlyEmails } from "./client-tools/service";
import { runClientSuccessDaily } from "./client-success/service";
import { runClientReportsDaily } from "./client-reports/service";
import { payrollRoutes } from "./routes/payroll";
import { runClockOutNudges, runPayPeriodClose, runPayrollDaily } from "./payroll/cron";
import { portalTrainingRoutes, publicRatingRoutes, talentRoutes } from "./routes/talent";
import { runTalentDaily, runTalentHourly } from "./talent/cron";
import { photoRoutes, portalHubRoutes, scribePortalAdminRoutes } from "./routes/scribe-portal";
import { runPortalNudges, runWeeklyScheduleEmails } from "./scribe-portal/cron";
import { managerAiRoutes } from "./routes/manager-ai";
import { taskRuleRoutes } from "./routes/task-rules";
import { helpRoutes, peekRoutes, problemReportRoutes } from "./routes/ease";
import { runStaleNudges } from "./manager-ai/stale";
import { runTaskAgeReminders, runTaskDeadlineReminders } from "./manager-ai/task-age";
import { runUnusualDaily } from "./manager-ai/unusual";
import { chiefOpsRoutes, portalChiefOpsRoutes } from "./routes/chief-ops";
import { tunablesRoutes } from "./routes/tunables";
import { companyRoutes } from "./routes/company";
import { ownerRoutes } from "./routes/owner";
import { supportAccessRoutes } from "./routes/support-access";
import { wordsRoutes } from "./routes/words";
import { setupRoutes } from "./routes/setup";
import { leadershipRoutes } from "./routes/leadership";
import { runDaySummaryDrafts } from "./leadership/day-summary";
import { runCheckIns } from "./leadership/check-ins";
import { runConfirmationReminders, runOnCallEscalation, runTomorrowRiskCheck } from "./chief-ops/cron";

export { LiveHub } from "./live/hub";

const app = new Hono<AppEnv>();

// Browser security headers on everything the Worker answers (docs/adr/0054).
app.use("*", securityHeaders());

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
// Email sign-in links for Provider logins (docs/adr/0051): asking for one and using one.
app.post("/auth/email-link", rateLimit(EMAIL_LINK));
app.post("/auth/email-link/redeem", rateLimit(SIGN_IN));
// Sign-in across company addresses (docs/adr/0067): handoff codes and Pick your company.
app.get("/auth/handoff", rateLimit(SIGN_IN));
app.post("/auth/pick", rateLimit(SIGN_IN));
// Starting a company (docs/adr/0072): the address is checked as it's typed; creating has its own limits too (company/sign-up.ts).
app.get("/auth/signup/address", rateLimit(SIGN_UP_CHECK));
app.post("/auth/signup", rateLimit(SIGN_IN));
// Roster support opening a company that let them in (docs/adr/0071): one-time codes.
app.get("/auth/support", rateLimit(SIGN_IN));
// Provider read-only links and pulse (workstream 7): public, token in the URL.
app.get("/api/public/*", rateLimit(BOOKING_READ));
app.post("/api/public/*", rateLimit(BOOKING_WRITE));
// AI features, counted per person and per company (docs/adr/0069).
const aiLimit = rateLimitSignedIn(AI_PER_USER, AI_PER_ORG);
app.get("/api/insights/*", aiLimit);
app.get("/api/manager-ai/shifts/:id/explain", aiLimit);
app.get("/api/leadership/packs/:userId", aiLimit);
for (const path of ["/api/insights/*", "/api/admin-tools/command", "/api/assistant/inbox/run", "/api/task-rules/test", "/api/help/ask", "/api/whatsapp/tasks", "/api/whatsapp/tasks/:id/reply", "/api/whatsapp/translate", "/api/manager-ai/ask", "/api/leadership/providers/:id/preference-summary"]) app.post(path, aiLimit);
app.route("/auth", authRoutes);
/** WhatsApp Business number webhook (public, signed by Meta; off until configured). */
app.route("/webhooks/whatsapp", whatsappWebhook);
/** Inbound texts for Reply YES (public, signed by Twilio or Telnyx; 404 until texts are configured, docs/adr/0026). */
app.route("/webhooks/sms", smsWebhook);

/** Live sync: one WebSocket per client, fanned out by the org's LiveHub. */
app.get("/live", requireUser(), async (c) => {
  // Only Roster's own pages may open the live channel (docs/adr/0054).
  if (!sameOriginSocket(c.req.header("origin"), c.req.header("host"), [c.env.APP_URL, c.env.API_URL])) return c.json({ error: "forbidden_origin" }, 403);
  const u = c.var.user;
  // Chat (docs/adr/0060): the hub sends a chat message only to people who read its channel, so
  // it's told who this socket is and which channels they read. Set here, never by the browser.
  const headers = new Headers(c.req.raw.headers);
  for (const h of [LIVE_USER, LIVE_NAME, LIVE_CHANNELS]) headers.delete(h);
  let channels: string[] = [];
  // Roster support (docs/adr/0071) gets page updates only: no chat, and nobody sees them as online.
  if (!u.support) {
    channels = await liveChannelIds(db(c.env.DB), u).catch(() => []);
    headers.set(LIVE_USER, u.userId);
    headers.set(LIVE_NAME, encodeURIComponent(u.name).slice(0, 240));
    const list = channels.join(",");
    // A very long list doesn't fit in a header: send it once the socket is open.
    if (list.length <= 6000) {
      headers.set(LIVE_CHANNELS, list);
      channels = [];
    }
  }
  const res = await hubFor(c.env, u.orgId).fetch(new Request(c.req.raw, { headers }));
  if (channels.length) c.executionCtx.waitUntil(syncLiveChannels(c.env, u.orgId, u.userId, channels));
  return res;
});

const api = new Hono<AppEnv>()
  // Every write by a signed-in user lands in the Activity Log.
  .use("*", activityMiddleware())
  // Settings history (ADM4, docs/adr/0032): records each settings save with the values before and after.
  .use("*", settingsHistoryMiddleware())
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
  .route("/task-rules", taskRuleRoutes)
  .route("/peek", peekRoutes)
  .route("/problem-reports", problemReportRoutes)
  .route("/help", helpRoutes)
  .route("/sheets", sheetRoutes)
  .route("/whatsapp", whatsappRoutes)
  // Before /portal so the portal's own routes don't shadow it (workstream 4).
  .route("/portal/coverage", coveragePortalRoutes)
  // Chief daily operations (round-three ideas WS6, docs/adr/0047): shift confirmations, on-call chief.
  .route("/portal/chief-ops", portalChiefOpsRoutes)
  .route("/portal/shift-tools", portalShiftToolRoutes)
  // Chat (docs/adr/0024): the same routes for the portal and the admin app.
  .route("/portal/chat", chatRoutes)
  .route("/chat", chatRoutes)
  .route("/portal/clock", portalClockRoutes)
  .route("/portal/time-cards", portalTimeCardRoutes)
  .route("/portal/training", portalTrainingRoutes)
  // Scribe portal round two (workstream 3, docs/adr/0027)
  .route("/portal/hub", portalHubRoutes)
  .route("/portal/onboarding", portalOnboardingRoutes)
  .route("/portal/credentials", portalCredentialRoutes)
  .route("/portal/extra", portalRound3Routes)
  .route("/portal", portalRoutes)
  .route("/team", teamRoutes)
  .route("/onboarding", onboardingRoutes)
  .route("/training-steps", trainingStepRoutes)
  .route("/shift-rules", shiftRuleRoutes)
  .route("/activity", activityRoutes)
  .route("/notifications", notificationRoutes)
  .route("/time-off", timeOffRoutes)
  .route("/time-cards", timeCardRoutes)
  .route("/kudos", kudosRoutes)
  .route("/scribe-insights", scribeInsightRoutes)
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
  .route("/credentials", credentialRoutes)
  .route("/provider-tools", providerToolRoutes)
  .route("/shift-tools", shiftToolRoutes)
  .route("/public/emergency", publicEmergencyRoutes)
  .route("/public", publicProviderRoutes)
  // Workstream 5 round two: people, training and quality (docs/adr/0029)
  .route("/talent", talentRoutes)
  .route("/public/ratings", publicRatingRoutes)
  // Round two workstream 8: admin and reliability (docs/adr/0032)
  .route("/admin-health", adminHealthRoutes)
  // Round two, workstream 6: providers, clients and reports (docs/adr/0030)
  .route("/client-reports", clientReportRoutes)
  .route("/clients", clientRoutes)
  .route("/structure", structureRoutes)
  .route("/roles", rolesRoutes)
  .route("/client-portal", clientPortalRoutes)
  .route("/provider-portal", providerPortalRoutes)
  .route("/client-success", clientSuccessRoutes)
  .route("/client-tools", clientToolsRoutes)
  // Round two, workstream 1: scheduling and calendar (docs/adr/0025)
  .route("/planning", planningRoutes)
  // Round two, workstream 7: AI, automation and manager messaging (docs/adr/0031)
  .route("/ai", managerAiRoutes)
  // Round two, workstream 3: scribe portal (docs/adr/0027)
  .route("/scribe-portal", scribePortalAdminRoutes)
  .route("/photos", photoRoutes)
  // Chief daily operations (round-three ideas WS6, docs/adr/0047)
  .route("/chief-ops", chiefOpsRoutes)
  .route("/tunables", tunablesRoutes)
  // The company's own settings: its time zone (multi-company M2, docs/adr/0068).
  .route("/company", companyRoutes)
  // Support access, the company's side (docs/adr/0071).
  .route("/support-access", supportAccessRoutes)
  // Words and starter kits, readiness WS6 (docs/adr/0066).
  .route("/words", wordsRoutes)
  // First-run setup, multi-company M4 (docs/adr/0072).
  .route("/setup", setupRoutes)
  // Senior Chief and leadership tools, round-three ideas WS7 (docs/adr/0048).
  .route("/leadership", leadershipRoutes)
  // Notifications and follow-up, ideas round three WS3 (docs/adr/0044).
  .route("/follow-up", followUpRoutes);
// Owner console for Roster staff: before the company API, so no company middleware runs on it.
app.route("/api/owner", ownerRoutes);
app.route("/api", api);

export type Api = typeof api;
/** The Hono app, for tests that call routes directly (test/tenant-isolation.test.ts). */
export { app };

export default {
  fetch: app.fetch,
  /** Cron Triggers, dispatched by schedule. Each module adds its own line (keep the list in wrangler.jsonc in step). */
  async scheduled(event: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) {
    const now = new Date(event.scheduledTime);
    // Every job runs through job() (ops/heartbeat.ts): a failure is reported (ops/errors.ts) instead of
    // vanishing, and each run is recorded for the job heartbeat (OPS1, docs/adr/0032).
    const run = (cron: string, name: string, fn: () => Promise<unknown>) => {
      if (event.cron === cron) ctx.waitUntil(job(env, cron, name, fn));
    };
    run(ASSISTANT_CRON, "cron assistant", () => runAssistantCron(env, now));
    // Nightly backup and data retention (ops/cron.ts); the free plan allows 5 Cron Triggers per account, so this shares the daily one.
    run(GENERATOR_CRON, "cron nightly ops", () => runNightlyOps(env, now));
    // Restore deleted records (workstream 8): drop copies older than 90 days.
    run(GENERATOR_CRON, "cron purge deleted", () => purgeDeleted(env, now));
    // Shift generator, then reminders about regular schedules that end soon (shifts/cron.ts).
    run(GENERATOR_CRON, "cron shift generator", () => runGeneratorCron(env));
    // Hourly Shift Reminders (email/cron.ts).
    run(EMAIL_CRON, "cron shift reminders", () => runEmailCron(env));
    // Notifications and messaging: queued push/SMS and send-later reminders every 5 minutes; weekly preview and bounce check hourly.
    run(ASSISTANT_CRON, "cron messaging", () => runMessagingEvery5(env, now));
    run(ASSISTANT_CRON, "cron delayed email rules", () => runEmailRulesEvery5(env));
    run(EMAIL_CRON, "cron messaging hourly", () => runMessagingHourly(env, now));
    // Time card correction reminders before the pay period cutoff (time-cards/service.ts).
    run(EMAIL_CRON, "cron time card reminders", () => runTimeCardReminders(env, now));
    // Reports (workstream 8): Monday briefing and monthly leadership report check the local hour themselves.
    run(EMAIL_CRON, "cron report emails", () => runReportEmails(env, now));
    // Coverage: escalation ladder every 5 minutes, morning Open Shift Digest (coverage/cron.ts).
    run(COVERAGE_CRON, "cron coverage", () => runCoverageCron(env, now));
    // Attendance, people and providers (attendance/cron.ts): missed clock-ins hourly; reminders and the monthly pulse daily.
    run(EMAIL_CRON, "cron attendance", () => runAttendanceHourly(env, now));
    run(GENERATOR_CRON, "cron people", () => runPeopleDaily(env, now));
    // Time off, attendance and payroll round two (payroll/cron.ts): clock-out nudges every 5 minutes,
    // pay period close reminders hourly, advance reminders, leave sync and points alerts daily.
    run(ASSISTANT_CRON, "cron clock-out nudges", () => runClockOutNudges(env, now));
    run(EMAIL_CRON, "cron pay period close", () => runPayPeriodClose(env, now));
    run(GENERATOR_CRON, "cron payroll daily", () => runPayrollDaily(env, now));
    // People, training and quality (talent/cron.ts): trainer sign-off nudges hourly; coaching follow-ups and departed data cleanup daily.
    run(EMAIL_CRON, "cron trainer sign-off", () => runTalentHourly(env, now));
    run(GENERATOR_CRON, "cron talent", () => runTalentDaily(env, now));
    // Admin and reliability (round two, docs/adr/0032): missed-job check every 5 minutes; hourly the
    // limits watch and the quarterly access review reminder.
    run(ASSISTANT_CRON, "cron job heartbeat", () => checkMissedJobs(env, now));
    // Notifications and follow-up (docs/adr/0044): snoozes coming back every 5 minutes, the daily
    // notification email at 7 AM org time (hourly), and old page views deleted nightly.
    run(ASSISTANT_CRON, "cron snoozes", () => runSnoozeReturns(env, now));
    run(EMAIL_CRON, "cron notification digest", () => runNotificationDigest(env, now));
    run(GENERATOR_CRON, "cron usage purge", () => purgeOldViews(env, now));
    run(EMAIL_CRON, "cron admin health", () => runAdminHealthHourly(env, now));
    // Report a problem (docs/adr/0055): reports the feedback board couldn't take yet are sent again every hour.
    run(EMAIL_CRON, "cron feedback board", () => retryFeedbackReports(env, now));
    // Providers, clients and reports (client-reports/service.ts): commitment alerts, new site checklists, scribe intros, live Google Sheets.
    run(GENERATOR_CRON, "cron client reports", () => runClientReportsDaily(env, now));
    // Senior Account Manager tools (client-success/service.ts): overdue client concerns, renewal and review reminders.
    run(GENERATOR_CRON, "cron client success", () => runClientSuccessDaily(env, now));
    // Monthly client email drafts on the 2nd (client-tools/service.ts, docs/adr/0046).
    run(GENERATOR_CRON, "cron client monthly email", () => runClientMonthlyEmails(env, now));
    // Scribe portal (round two, docs/adr/0027): the Sunday schedule email, then pulse and exit survey nudges.
    run(EMAIL_CRON, "cron weekly schedule email", () => runWeeklyScheduleEmails(env, now));
    run(EMAIL_CRON, "cron portal nudges", () => runPortalNudges(env, now));
    // AI, automation and manager messaging (round two, docs/adr/0031): stale request nudges hourly,
    // unusual call-out and lateness patterns daily.
    run(EMAIL_CRON, "cron stale nudges", () => runStaleNudges(env, now));
    // Task age (packages/shared/src/task-age.ts): an open Task passing 24 hours reminds its owner once.
    run(EMAIL_CRON, "cron task age", () => runTaskAgeReminders(env, now));
    // Task deadlines: "due soon" and "overdue" reminders, every 5 minutes so timed deadlines land on time.
    run(ASSISTANT_CRON, "cron task deadlines", () => runTaskDeadlineReminders(env, now));
    run(GENERATOR_CRON, "cron unusual patterns", () => runUnusualDaily(env, now));
    // Chief daily operations (docs/adr/0047): off-hours call-outs the on-call chief hasn't answered
    // reach the Division's chiefs; the 3 pm tomorrow risk check and 10 am shift confirmation reminders.
    run(COVERAGE_CRON, "cron on-call escalation", () => runOnCallEscalation(env, now));
    run(EMAIL_CRON, "cron tomorrow risk check", () => runTomorrowRiskCheck(env, now));
    run(EMAIL_CRON, "cron shift confirmations", () => runConfirmationReminders(env, now));
    // Senior Chief and leadership (docs/adr/0048): end-of-day summary drafts at the end of office
    // hours, and new scribe check-in Tasks daily.
    run(EMAIL_CRON, "cron day summaries", () => runDaySummaryDrafts(env, now));
    run(GENERATOR_CRON, "cron scribe check-ins", () => runCheckIns(env, now));
  },
} satisfies ExportedHandler<AppEnv["Bindings"]>;
