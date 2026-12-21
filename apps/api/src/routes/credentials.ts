/**
 * Credentials (readiness WS3, docs/adr/0058). Mounted at /api/credentials (managers):
 *   GET    /submissions?status=pending|approved|declined   entries workers sent, for the managers who decide them
 *   POST   /submissions/:id/approve                         it becomes the credential on file
 *   POST   /submissions/:id/deny                            { reason? } the worker is told why
 *   GET    /submissions/:id/file                            the document sent with it (?inline=1 to view)
 *   GET    /scribes/:scribeId/:typeId/file                  the document behind an approved credential
 * And at /api/portal/credentials (the signed-in worker):
 *   GET    /                                                every Credential Type, mine, what's waiting
 *   POST   /                                                multipart { typeId, completedOn, expiresOn?, file?, noPatientInfo }
 *   DELETE /submissions/:id                                 take back an entry still waiting
 */
import { Hono, type Context } from "hono";
import { CREDENTIAL_SUBMISSION_STATUSES, CredentialDecisionInput, CredentialSubmissionInput, type CredentialSubmissionStatus } from "@scribe-ops/shared";
import { requireManager, requireUser } from "../auth/session";
import { db } from "../db/client";
import { emitLive } from "../live/hub";
import { dateIn } from "../assistant/util";
import { credentialFile, decideSubmission, listSubmissions, portalCredentials, serveFile, submissionFile, submitCredential, withdrawSubmission, type Fail } from "../credentials/service";
import type { AppEnv } from "../env";
import { todayOf } from "../org-zone";

type C = Context<AppEnv>;
const live = (c: C, id: string) => {
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "credential", id, op: "update" }));
  c.executionCtx.waitUntil(emitLive(c.env, c.var.user.orgId, { entity: "scribe", id, op: "update" }));
};
const fail = (c: C, f: Fail) => c.json({ error: f.error, ...(f.message ? { message: f.message } : {}) }, f.status);
const notFound = (c: C) => c.json({ error: "not_found" }, 404);

const decide = (approve: boolean) => async (c: C) => {
  const body = approve ? {} : CredentialDecisionInput.parse(await c.req.json().catch(() => ({})));
  const res = await decideSubmission(c.env, c.var.user, c.req.param("id")!, approve, approve ? null : (body as { reason?: string }).reason ?? null);
  if (!res.ok) return fail(c, res);
  live(c, res.scribeId);
  return c.json({ ok: true });
};

/**
 * Deciding follows the scribe-editing rule (docs/adr/0023): senior roles for everyone, a Chief
 * Scribe for Scribes in their Divisions, so the route admits any manager and the service checks.
 */
export const credentialRoutes = new Hono<AppEnv>()
  .use("*", requireManager("schedule"))
  .get("/submissions", async (c) => {
    const raw = c.req.query("status") ?? "pending";
    const status = ((CREDENTIAL_SUBMISSION_STATUSES as readonly string[]).includes(raw) ? raw : "pending") as CredentialSubmissionStatus;
    return c.json(await listSubmissions(c.env, c.var.user, status, (await todayOf(c))));
  })
  .post("/submissions/:id/approve", decide(true))
  .post("/submissions/:id/deny", decide(false))
  .get("/submissions/:id/file", async (c) => {
    const f = await submissionFile(db(c.env.DB), c.var.user, c.req.param("id"));
    const res = f && (await serveFile(c.env, c.var.user.orgId, f, c.req.query("inline") === "1"));
    return res || notFound(c);
  })
  .get("/scribes/:scribeId/:typeId/file", async (c) => {
    const f = await credentialFile(db(c.env.DB), c.var.user, c.req.param("scribeId"), c.req.param("typeId"));
    const res = f && (await serveFile(c.env, c.var.user.orgId, f, c.req.query("inline") === "1"));
    return res || notFound(c);
  });

export const portalCredentialRoutes = new Hono<AppEnv>()
  .use("*", requireUser("scribe"))
  .get("/", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return notFound(c);
    return c.json(await portalCredentials(c.env, c.var.user.orgId, scribeId, (await todayOf(c))));
  })
  .post("/", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return notFound(c);
    const body = await c.req.parseBody();
    const str = (k: string) => (typeof body[k] === "string" && body[k] ? (body[k] as string) : undefined);
    const input = CredentialSubmissionInput.parse({ typeId: str("typeId"), completedOn: str("completedOn"), expiresOn: str("expiresOn") ?? null });
    const file = body.file instanceof File && body.file.size > 0 ? body.file : null;
    // The form makes the worker tick "contains no patient information" before sending a document (docs/adr/0004).
    if (file && body.noPatientInfo !== "true") return c.json({ error: "no_patient_info_not_confirmed", message: "Tick the box to confirm the document has no patient information." }, 400);
    const res = await submitCredential(c.env, c.var.user, scribeId, { ...input, file }, (await todayOf(c)));
    if (!res.ok) return fail(c, res);
    live(c, scribeId);
    return c.json({ id: res.id }, 201);
  })
  .delete("/submissions/:id", async (c) => {
    const scribeId = c.var.user.scribeId;
    if (!scribeId) return notFound(c);
    if (!(await withdrawSubmission(c.env, c.var.user.orgId, scribeId, c.req.param("id")))) return notFound(c);
    live(c, scribeId);
    return c.body(null, 204);
  });
