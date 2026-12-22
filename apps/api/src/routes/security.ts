/**
 * Owned by workstream 1 (platform). Settings > Security (docs/adr/0016). Mounted at /api/security:
 *   GET    /settings                 idle sign-out, retention, alert address (settings permission)
 *   PUT    /settings
 *   GET    /sessions                 the signed-in user's own sessions (any user, portal too)
 *   DELETE /sessions/:id             sign out one of your devices
 *   POST   /sessions/sign-out-others sign out every other device
 *   DELETE /users/:userId/sessions   sign a team member or Scribe out everywhere (team permission)
 *   GET    /backups                  nightly backup status (settings)
 *   POST   /backups                  back up now (settings)
 *   GET    /backups/download         this org's data as a gzipped SQL file (settings)
 *   GET    /errors                   recent errors (settings)
 *   GET    /activity.csv?from&to     Activity Log export for HR or client audits (team)
 */
import { multiCompany } from "../company/address";
import { Hono, type Context } from "hono";
import { and, desc, eq, gte, isNull, lt, ne, or } from "drizzle-orm";
import { z } from "zod";
import {
  SecuritySettings,
  toCsv,
  type BackupStatus,
  type OpsErrorView,
  type SessionView,
} from "@scribe-ops/shared";
import { SESSION_COOKIE, requireManager, requireSignedIn, sha256Hex } from "../auth/session";
import { setActivity } from "../activity/middleware";
import { actorOf, recordActivity } from "../activity/record";
import { db, schema } from "../db/client";
import type { AppEnv } from "../env";
import { KEEP_DAYS, dumpDatabase, gzip, hasBackupStorage, recentRuns, runBackup } from "../ops/backup";
import { getSecuritySettings, saveSecuritySettings } from "../ops/settings";
import { getCookie } from "hono/cookie";

const { sessions, users, activityLog, opsErrors } = schema;
/** Sessions are shown by the first characters of their hash, never the token. */
const PUBLIC_ID_LEN = 16;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function currentSessionId(c: Context<AppEnv>): Promise<string | null> {
  const auth = c.req.header("authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : getCookie(c, SESSION_COOKIE);
  return token ? sha256Hex(token) : null;
}

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());

export const securityRoutes = new Hono<AppEnv>()
  .get("/settings", requireManager("settings"), async (c) => c.json(await getSecuritySettings(db(c.env.DB), c.var.user.orgId)))
  .put("/settings", requireManager("settings"), async (c) => {
    // Partial saves: the Backups card sends only its switch.
    const d = db(c.env.DB);
    const input = SecuritySettings.parse({ ...(await getSecuritySettings(d, c.var.user.orgId)), ...SecuritySettings.partial().parse(await c.req.json()) });
    await saveSecuritySettings(d, c.var.user.orgId, input);
    setActivity(c, { entityType: "settings", entityId: null, summary: "Changed security settings", subject: null });
    return c.json(input);
  })

  .get("/sessions", requireSignedIn(), async (c) => {
    const current = await currentSessionId(c);
    const rows = await db(c.env.DB)
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, c.var.user.userId), gte(sessions.expiresAt, Date.now())));
    const out: SessionView[] = rows
      .map((r) => ({ id: r.id.slice(0, PUBLIC_ID_LEN), current: r.id === current, device: r.device ?? "Unknown device", createdAt: r.createdAt, lastSeenAt: iso(r.lastSeenAt) }))
      .sort((a, b) => Number(b.current) - Number(a.current) || (b.lastSeenAt ?? "").localeCompare(a.lastSeenAt ?? ""));
    return c.json(out);
  })
  .delete("/sessions/:id", requireSignedIn(), async (c) => {
    const prefix = c.req.param("id");
    if (prefix.length !== PUBLIC_ID_LEN) return c.json({ error: "not_found" }, 404);
    const d = db(c.env.DB);
    const mine = await d.select({ id: sessions.id }).from(sessions).where(eq(sessions.userId, c.var.user.userId));
    const target = mine.find((s) => s.id.startsWith(prefix));
    if (!target) return c.json({ error: "not_found" }, 404);
    await d.delete(sessions).where(and(eq(sessions.id, target.id), eq(sessions.userId, c.var.user.userId)));
    setActivity(c, { entityType: "session", entityId: null, summary: "Signed out a device", subject: null });
    return c.json({ ok: true });
  })
  .post("/sessions/sign-out-others", requireSignedIn(), async (c) => {
    const current = await currentSessionId(c);
    const res = await db(c.env.DB)
      .delete(sessions)
      .where(and(eq(sessions.userId, c.var.user.userId), current ? ne(sessions.id, current) : undefined))
      .run();
    setActivity(c, { entityType: "session", entityId: null, summary: "Signed out every other device", subject: null });
    return c.json({ ok: true, signedOut: res.meta.changes ?? 0 });
  })
  .delete("/users/:userId/sessions", requireManager("team"), async (c) => {
    const d = db(c.env.DB);
    const target = await d
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.id, c.req.param("userId")), eq(users.orgId, c.var.user.orgId)))
      .get();
    if (!target) return c.json({ error: "not_found" }, 404);
    const res = await d.delete(sessions).where(eq(sessions.userId, target.id)).run();
    setActivity(c, { entityType: "session", entityId: null, summary: `Signed ${target.name} out everywhere`, subject: target.name });
    return c.json({ ok: true, signedOut: res.meta.changes ?? 0 });
  })

  .get("/backups", requireManager("settings"), async (c) => {
    const runs = await recentRuns(c.env, 10);
    const out: BackupStatus = {
      storage: hasBackupStorage(c.env),
      enabled: (await getSecuritySettings(db(c.env.DB), c.var.user.orgId)).nightlyBackupsOn,
      keepDays: KEEP_DAYS,
      runs: runs.map((r) => ({ id: r.id, trigger: r.trigger, status: r.status, startedAt: r.startedAt, finishedAt: r.finishedAt, sizeBytes: r.sizeBytes, tables: r.tables, rows: r.rows, error: r.error })),
    };
    return c.json(out);
  })
  .post("/backups", requireManager("settings"), async (c) => {
    const run = await runBackup(c.env, "manual").catch(() => null);
    setActivity(c, { entityType: "settings", entityId: null, summary: "Backed up the database", subject: null });
    if (!run) return c.json({ error: "backup_failed" }, 500);
    return c.json({ status: run.status });
  })
  .get("/backups/download", requireManager("settings"), async (c) => {
    const { orgId } = c.var.user;
    const dump = await dumpDatabase(c.env.DB, { orgId });
    const body = await gzip(dump.sql);
    c.executionCtx.waitUntil(
      recordActivity(c.env, { orgId, actor: actorOf(c.var.user), action: "backup.download", entityType: "settings", entityId: null, summary: "Downloaded a backup of Roster's data", subject: null }),
    );
    const day = new Date().toISOString().slice(0, 10);
    return new Response(body, {
      headers: {
        "content-type": "application/gzip",
        "content-disposition": `attachment; filename="roster-backup-${day}.sql.gz"`,
        "cache-control": "no-store",
      },
    });
  })

  .get("/errors", requireManager("settings"), async (c) => {
    const rows = await db(c.env.DB)
      .select()
      .from(opsErrors)
      // Errors outside any company belong to Roster staff's Health page (docs/adr/0071). While one company has the whole site, it sees them too.
      .where(multiCompany(c.env) ? eq(opsErrors.orgId, c.var.user.orgId) : or(eq(opsErrors.orgId, c.var.user.orgId), isNull(opsErrors.orgId)))
      .orderBy(desc(opsErrors.lastAt))
      .limit(20);
    const out: OpsErrorView[] = rows.map((r) => ({ id: r.id, where: r.where, message: r.message, count: r.count, firstAt: r.firstAt, lastAt: r.lastAt, alertedAt: r.alertedAt }));
    return c.json(out);
  })

  .get("/activity.csv", requireManager("team"), async (c) => {
    const q = z.object({ from: isoDate.optional(), to: isoDate.optional() }).parse(c.req.query());
    const conds = [eq(activityLog.orgId, c.var.user.orgId)];
    if (q.from) conds.push(gte(activityLog.createdAt, `${q.from}T00:00:00.000Z`));
    if (q.to) conds.push(lt(activityLog.createdAt, new Date(Date.parse(`${q.to}T00:00:00.000Z`) + 86_400_000).toISOString()));
    const rows = await db(c.env.DB).select().from(activityLog).where(and(...conds)).orderBy(desc(activityLog.createdAt)).limit(50_000);
    // Shared CSV writer (workstream 2's export helper): defuses cells a spreadsheet would run as formulas.
    const csv = toCsv({
      columns: ["Time (UTC)", "Who", "Role", "Action", "Area", "About", "What happened", "Fields changed"],
      rows: rows.map((r) => [r.createdAt, r.actorName, r.actorType, r.action, r.entityType, r.subject, r.summary, (r.fields ?? []).join("; ")]),
    });
    const name = `roster-activity${q.from ? `-${q.from}` : ""}${q.to ? `-to-${q.to}` : ""}.csv`;
    // A download is a GET, which the activity middleware doesn't log; an export is worth recording.
    c.executionCtx.waitUntil(
      recordActivity(c.env, { orgId: c.var.user.orgId, actor: actorOf(c.var.user), action: "activity.export", entityType: "settings", entityId: null, summary: `Exported the Activity Log (${rows.length} entries)`, subject: null }),
    );
    return new Response(`\uFEFF${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
  });
