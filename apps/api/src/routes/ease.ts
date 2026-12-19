/**
 * Everyday ease of use (ideas round three, WS2, docs/adr/0043).
 *
 * Mounted at /api/peek:
 *   GET  /:kind/:id                 a peek card for a scribe, provider or site (EVE2)
 * Mounted at /api/problem-reports:
 *   POST /                          { kind, text, page, device, screenshot? } → GitHub issue, else a Task (EVE5)
 *   GET  /:id/screenshot            the saved screenshot, managers only
 * Mounted at /api/help:
 *   POST /ask                       { question, sources } → an answer from the help only (ONB7)
 */
import { Hono } from "hono";
import { and, count, eq, gte } from "drizzle-orm";
import { HelpAskInput, PEEK_KINDS, ProblemReportInput, problemIssue, type PeekKind, type ProblemReportResult } from "@scribe-ops/shared";
import { requireAdmin } from "../auth/session";
import { providerScope } from "../auth/scope";
import { db, newId, schema } from "../db/client";
import { createTask } from "../assistant/apply";
import { setActivity } from "../activity/middleware";
import { loadPeek } from "../ease/peek";
import { fileIssue } from "../ease/github";
import { answerHelp } from "../ease/help-ask";
import type { AppEnv } from "../env";

export const peekRoutes = new Hono<AppEnv>().use("*", requireAdmin()).get("/:kind/:id", async (c) => {
  const kind = c.req.param("kind") as PeekKind;
  if (!PEEK_KINDS.includes(kind)) return c.json({ error: "not_found" }, 404);
  const view = await loadPeek(db(c.env.DB), c.var.user, await providerScope(c), kind, c.req.param("id"));
  if (!view) return c.json({ error: "not_found" }, 404);
  return c.json(view);
});

/** At most this many reports per person per hour. */
const REPORTS_PER_HOUR = 10;

export const problemReportRoutes = new Hono<AppEnv>()
  .use("*", requireAdmin())
  .post("/", async (c) => {
    const input = ProblemReportInput.parse(await c.req.json());
    const { orgId, userId, name } = c.var.user;
    const d = db(c.env.DB);
    const since = new Date(Date.now() - 3_600_000).toISOString();
    const recent = await d
      .select({ n: count() })
      .from(schema.problemReports)
      .where(and(eq(schema.problemReports.userId, userId), gte(schema.problemReports.createdAt, since)))
      .get();
    if ((recent?.n ?? 0) >= REPORTS_PER_HOUR) return c.json({ error: "too_many", message: "You've sent a lot of reports this hour. Try again later." }, 429);

    const id = newId("prb");
    await d.insert(schema.problemReports).values({ id, orgId, userId, kind: input.kind, text: input.text, page: input.page, device: input.device, screenshot: input.screenshot ?? null });
    const screenshotUrl = input.screenshot ? `${c.env.API_URL}/api/problem-reports/${id}/screenshot` : null;
    const issue = await fileIssue(c.env, problemIssue({ ...input, reporter: name, screenshotUrl, reportId: id }));
    let result: ProblemReportResult;
    if (issue) {
      await d.update(schema.problemReports).set({ issueNumber: issue.number, issueUrl: issue.url }).where(eq(schema.problemReports.id, id));
      result = { id, filedAs: "issue", issueNumber: issue.number, issueUrl: issue.url, taskId: null };
    } else {
      // GitHub not set up or not answering: keep it in Roster as a Task so nothing is lost.
      const first = input.text.split("\n")[0]!.trim();
      const task = await createTask(
        c.env,
        orgId,
        {
          title: `${input.kind === "bug" ? "Problem" : "Idea"}: ${first.length > 80 ? `${first.slice(0, 77)}…` : first}`,
          details: `${input.text}\n\nPage: ${input.page}\nDevice: ${input.device}${screenshotUrl ? `\nScreenshot: ${screenshotUrl}` : ""}\nSent with Report a problem by ${name}.`,
        },
        "manual",
        null,
        userId,
      );
      await d.update(schema.problemReports).set({ taskId: task.id }).where(eq(schema.problemReports.id, id));
      result = { id, filedAs: "task", issueNumber: null, issueUrl: null, taskId: task.id };
    }
    setActivity(c, { entityId: id, summary: issue ? `Reported a problem (issue #${issue.number})` : "Reported a problem (saved as a task)" });
    return c.json(result, 201);
  })
  .get("/:id/screenshot", async (c) => {
    const row = await db(c.env.DB)
      .select({ screenshot: schema.problemReports.screenshot })
      .from(schema.problemReports)
      .where(and(eq(schema.problemReports.id, c.req.param("id")), eq(schema.problemReports.orgId, c.var.user.orgId)))
      .get();
    const m = row?.screenshot?.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/);
    if (!m) return c.json({ error: "not_found" }, 404);
    const bytes = Uint8Array.from(atob(m[2]!), (ch) => ch.charCodeAt(0));
    return c.body(bytes, 200, { "content-type": m[1]!, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" });
  });

export const helpRoutes = new Hono<AppEnv>().use("*", requireAdmin()).post("/ask", async (c) => {
  const input = HelpAskInput.parse(await c.req.json());
  setActivity(c, { summary: "Asked the help drawer a question" });
  return c.json(await answerHelp(c.env.AI, input));
});
