/**
 * Admin tools (workstream 8), each behind its Feature Flag:
 *   GET    /search?q=                    global search (ADM3, admin_search)
 *   GET    /view-as/targets              who a senior manager may view as (ADM5, view_as)
 *   POST   /view-as/:userId              logs that acting as them started; the web app then sends the view-as header
 *   GET    /delegations                  cover when away (ADM6, cover_when_away)
 *   POST   /delegations                  { fromUserId?, toUserId, startsOn, endsOn }
 *   DELETE /delegations/:id
 *   GET    /division-settings            per-division settings (ADM7, division_settings)
 *   PUT    /division-settings/:divisionId
 *   GET    /deleted                      restore deleted records (ADM9, restore_deleted)
 *   POST   /deleted/:id/restore
 */
import { Hono } from "hono";
import { and, desc, eq, gte, inArray, isNull, like, or, sql } from "drizzle-orm";
import {
  allowed, DelegationInput,
  DivisionSettingsInput,
  ROLE_LABELS,
  delegationActive,
  isManager,
  matchRank,
  normalizeSearch,
  seesAllDivisions,
  type DeletedRecordView,
  type DelegationView,
  type DivisionSettingsView,
  type SearchHit,
  type SearchResults,
  type ViewAsTarget,
} from "@scribe-ops/shared";
import { requireAdmin, requireManager, userSwitcherOn } from "../auth/session";
import { providerFilter, providerScope } from "../auth/scope";
import { roleLabeller } from "../roles/service";
import { db, newId, schema } from "../db/client";
import { requireFlag } from "../ops/flags";
import { setActivity } from "../activity/middleware";
import { emitLive } from "../live/hub";
import { dateIn, shiftLabel } from "../assistant/util";
import { RestoreError, restoreDeleted } from "../admin/restore";
import type { AppEnv } from "../env";
import { COMMAND_MAX, mentioned, runCommand, type CommandContext } from "../assistant/command";
import type { AiRunner } from "../assistant/extract";
import { AutomationRuleInput, ruleSentence, type AutomationRuleView } from "@scribe-ops/shared";
import { todayOf } from "../org-zone";

const { scribes, providers, sites, shifts, tasks, users, delegations, divisionSettings, divisions, deletedRecords, automationRules, automationRuleHits } = schema;

/** LIKE pattern for a query, with % and _ escaped. */
const likeOf = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

export const adminToolRoutes = new Hono<AppEnv>()
  /**
   * Command bar (AI2): POST { text } turns a plain-English change into Review Queue Suggestions.
   * Only shifts in the manager's Divisions are offered to the model.
   */
  .post("/command", requireManager("schedule"), requireFlag("command_bar"), async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { text?: unknown };
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (text.length < 5 || text.length > COMMAND_MAX) return c.json({ error: "invalid_input", message: `Type a change of 5 to ${COMMAND_MAX} characters.` }, 400);
    const { orgId, name } = c.var.user;
    const d = db(c.env.DB);
    const now = new Date();
    const scope = await providerFilter(c, shifts.providerId);
    const [allScribes, allProviders] = await Promise.all([
      d.select({ id: scribes.id, name: scribes.name }).from(scribes).where(and(eq(scribes.orgId, orgId), eq(scribes.active, true))).orderBy(scribes.name),
      d.select({ id: providers.id, name: providers.name }).from(providers).where(and(eq(providers.orgId, orgId), await providerFilter(c, providers.id))),
    ]);
    const whoScribes = mentioned(allScribes, text).map((s) => s.id);
    const whoProviders = mentioned(allProviders, text).map((p) => p.id);
    const named = whoScribes.length + whoProviders.length > 0;
    const days = named ? 28 : 7;
    const rows = await d
      .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, scribeId: shifts.scribeId, scribeName: scribes.name, siteName: sites.name, timezone: sites.timezone, providerName: providers.name })
      .from(shifts)
      .innerJoin(sites, eq(sites.id, shifts.siteId))
      .innerJoin(providers, eq(providers.id, shifts.providerId))
      .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
      .where(
        and(
          eq(shifts.orgId, orgId),
          gte(shifts.startsAt, now.toISOString()),
          sql`${shifts.startsAt} < ${new Date(now.getTime() + days * 86_400_000).toISOString()}`,
          sql`${shifts.status} != 'cancelled'`,
          named ? or(inArray(shifts.scribeId, whoScribes.concat("-")), inArray(shifts.providerId, whoProviders.concat("-"))) : undefined,
          scope,
        ),
      )
      .orderBy(shifts.startsAt)
      .limit(80);
    const ctx: CommandContext = {
      today: (await todayOf(c, now)),
      scribes: allScribes.slice(0, 300),
      shifts: rows.map((r) => ({ id: r.id, label: shiftLabel(r), scribeId: r.scribeId, scribeName: r.scribeName })),
    };
    let outcome;
    try {
      outcome = await runCommand(c.env.AI as unknown as AiRunner, ctx, text);
    } catch {
      return c.json({ error: "ai_unavailable", message: "The assistant is busy. Try again in a minute." }, 503);
    }
    if (outcome.status !== "proposed") return c.json({ status: outcome.status, message: outcome.message, suggestionIds: [] });
    const ids: string[] = [];
    for (const dr of outcome.drafts) {
      const id = newId("sug");
      await d.insert(schema.suggestions).values({
        id,
        orgId,
        kind: dr.payload.kind,
        summary: dr.summary,
        rationale: `Typed in the command bar by ${name}: “${text.slice(0, 150)}”`,
        payload: dr.payload as unknown as Record<string, unknown>,
        confidence: dr.confidence,
        scribeId: dr.scribeId,
      });
      ids.push(id);
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "suggestion", id, op: "create" }));
    }
    setActivity(c, { summary: `Proposed ${ids.length} change${ids.length === 1 ? "" : "s"} from the command bar` });
    return c.json({ status: "proposed", message: null, suggestionIds: ids });
  })
  .get("/search", requireAdmin(), requireFlag("admin_search"), async (c) => {
    const q = (c.req.query("q") ?? "").trim().slice(0, 80);
    if (q.length < 2) return c.json({ q, hits: [] } satisfies SearchResults);
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const pat = likeOf(q);
    const scope = await providerScope(c);
    const [sc, pr, si, ts] = await Promise.all([
      d
        .select({ id: scribes.id, name: scribes.name, email: scribes.workEmail, active: scribes.active })
        .from(scribes)
        .where(and(eq(scribes.orgId, orgId), or(like(scribes.name, pat), like(scribes.workEmail, pat), like(sql`coalesce(${scribes.personalEmail}, '')`, pat), like(sql`coalesce(${scribes.phone}, '')`, pat))))
        .limit(20),
      d
        .select({ id: providers.id, name: providers.name, specialty: providers.specialty, divisionId: providers.divisionId })
        .from(providers)
        .where(and(eq(providers.orgId, orgId), or(like(providers.name, pat), like(sql`coalesce(${providers.email}, '')`, pat)), await providerFilter(c, providers.id)))
        .limit(20),
      d.select({ id: sites.id, name: sites.name, address: sites.address }).from(sites).where(and(eq(sites.orgId, orgId), or(like(sites.name, pat), like(sql`coalesce(${sites.address}, '')`, pat)))).limit(10),
      d
        .select({ id: tasks.id, title: tasks.title, status: tasks.status, providerId: tasks.providerId })
        .from(tasks)
        .where(and(eq(tasks.orgId, orgId), like(tasks.title, pat), eq(tasks.status, "open")))
        .limit(10),
    ]);
    const rank = (name: string) => matchRank(name, q) ?? 4;
    const hits: (SearchHit & { rank: number })[] = [
      ...sc.map((s) => ({ kind: "scribe" as const, id: s.id, title: s.name, detail: `${s.email}${s.active ? "" : " · inactive"}`, href: `/scribes?id=${s.id}`, rank: rank(s.name) })),
      ...pr.map((p) => ({ kind: "provider" as const, id: p.id, title: p.name, detail: p.specialty, href: `/providers?id=${p.id}`, rank: rank(p.name) })),
      ...si.map((s) => ({ kind: "site" as const, id: s.id, title: s.name, detail: s.address, href: "/sites", rank: rank(s.name) })),
      ...ts
        .filter((t) => scope === "all" || !t.providerId || scope.includes(t.providerId))
        .map((t) => ({ kind: "task" as const, id: t.id, title: t.title, detail: "Open task", href: "/tasks", rank: rank(t.title) + 1 })),
    ];
    // Upcoming Shifts of the best-matching Scribes and Providers (next 14 days), so "Sam" also finds Sam's next shifts.
    const people = hits.filter((h) => (h.kind === "scribe" || h.kind === "provider") && h.rank <= 2).slice(0, 3);
    if (people.length) {
      const now = new Date();
      const rows = await d
        .select({ id: shifts.id, startsAt: shifts.startsAt, endsAt: shifts.endsAt, siteName: sites.name, timezone: sites.timezone, providerName: providers.name, scribeName: scribes.name })
        .from(shifts)
        .innerJoin(sites, eq(sites.id, shifts.siteId))
        .innerJoin(providers, eq(providers.id, shifts.providerId))
        .leftJoin(scribes, eq(scribes.id, shifts.scribeId))
        .where(
          and(
            eq(shifts.orgId, orgId),
            gte(shifts.startsAt, now.toISOString()),
            sql`${shifts.startsAt} < ${new Date(now.getTime() + 14 * 86_400_000).toISOString()}`,
            sql`${shifts.status} != 'cancelled'`,
            or(
              inArray(shifts.scribeId, people.filter((p) => p.kind === "scribe").map((p) => p.id).concat("-")),
              inArray(shifts.providerId, people.filter((p) => p.kind === "provider").map((p) => p.id).concat("-")),
            ),
            await providerFilter(c, shifts.providerId),
          ),
        )
        .orderBy(shifts.startsAt)
        .limit(6);
      hits.push(
        ...rows.map((s) => ({
          kind: "shift" as const,
          id: s.id,
          title: shiftLabel(s),
          detail: s.scribeName ?? "Open",
          href: `/?view=day&date=${dateIn(new Date(s.startsAt), s.timezone)}`,
          rank: 3,
        })),
      );
    }
    hits.sort((a, b) => a.rank - b.rank || normalizeSearch(a.title).localeCompare(normalizeSearch(b.title)));
    return c.json({ q, hits: hits.slice(0, 25).map(({ rank: _r, ...h }) => h) } satisfies SearchResults);
  })

  // ---- View as (ADM5) ----
  .get("/view-as/targets", requireManager("view_as"), requireFlag("view_as"), async (c) => {
    if (!userSwitcherOn(c.env)) return c.json({ error: "not_found" }, 404);
    if (!allowed(c.var.user, "view_as")) return c.json({ error: "forbidden" }, 403);
    const rows = await db(c.env.DB)
      .select({ userId: users.id, name: users.name, role: users.role, roleId: users.roleId })
      .from(users)
      .where(and(eq(users.orgId, c.var.user.orgId), isNull(users.removedAt)))
      .orderBy(users.name);
    // The switch-user list shows you first (picking yourself goes back to your own account).
    const me = c.var.user.userId;
    const label = await roleLabeller(db(c.env.DB), c.var.user.orgId);
    return c.json(rows.map(({ roleId, ...r }) => ({ ...r, roleLabel: label({ role: r.role, roleId }), ...(r.userId === me ? { you: true } : {}) })) satisfies ViewAsTarget[]);
  })
  .post("/view-as/:userId", requireManager("view_as"), requireFlag("view_as"), async (c) => {
    if (!userSwitcherOn(c.env)) return c.json({ error: "not_found" }, 404);
    if (!allowed(c.var.user, "view_as")) return c.json({ error: "forbidden" }, 403);
    const target = await db(c.env.DB)
      .select({ name: users.name, role: users.role })
      .from(users)
      .where(and(eq(users.id, c.req.param("userId")), eq(users.orgId, c.var.user.orgId), isNull(users.removedAt)))
      .get();
    if (!target) return c.json({ error: "not_found" }, 404);
    setActivity(c, { summary: `Started acting as ${target.name} in Roster`, subject: `${target.name} · ${ROLE_LABELS[target.role]}` });
    return c.json({ ok: true });
  })

  // ---- Cover when away (ADM6) ----
  .get("/delegations", requireAdmin(), requireFlag("cover_when_away"), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const today = (await todayOf(c));
    const rows = await d.select().from(delegations).where(and(eq(delegations.orgId, orgId), gte(delegations.endsOn, today))).orderBy(delegations.startsOn);
    const names = new Map((await d.select({ id: users.id, name: users.name }).from(users).where(eq(users.orgId, orgId))).map((u) => [u.id, u.name]));
    const mine = seesAllDivisions(c.var.user.role) ? rows : rows.filter((r) => r.fromUserId === c.var.user.userId || r.toUserId === c.var.user.userId);
    return c.json(
      mine.map((r) => ({
        id: r.id,
        from: { userId: r.fromUserId, name: names.get(r.fromUserId) ?? "Removed manager" },
        to: { userId: r.toUserId, name: names.get(r.toUserId) ?? "Removed manager" },
        startsOn: r.startsOn,
        endsOn: r.endsOn,
        active: delegationActive(r, today),
      })) satisfies DelegationView[],
    );
  })
  .get("/delegations/managers", requireAdmin(), requireFlag("cover_when_away"), async (c) => {
    const rows = await db(c.env.DB)
      .select({ userId: users.id, name: users.name, role: users.role, roleId: users.roleId })
      .from(users)
      .where(and(eq(users.orgId, c.var.user.orgId), isNull(users.removedAt)))
      .orderBy(users.name);
    const label = await roleLabeller(db(c.env.DB), c.var.user.orgId);
    return c.json(rows.filter((r) => isManager(r.role)).map(({ roleId, ...r }) => ({ ...r, roleLabel: label({ role: r.role, roleId }) })));
  })
  .post("/delegations", requireAdmin(), requireFlag("cover_when_away"), async (c) => {
    const input = DelegationInput.parse(await c.req.json());
    const u = c.var.user;
    const from = input.fromUserId ?? u.userId;
    if (from !== u.userId && !seesAllDivisions(u.role)) return c.json({ error: "forbidden", message: "Only senior managers can set cover for someone else." }, 403);
    if (from === input.toUserId) return c.json({ error: "invalid_input", message: "Pick someone else to cover for you." }, 400);
    const d = db(c.env.DB);
    const people = await d
      .select({ id: users.id, role: users.role, name: users.name })
      .from(users)
      .where(and(eq(users.orgId, u.orgId), inArray(users.id, [from, input.toUserId]), isNull(users.removedAt)));
    if (people.length !== 2 || people.some((p) => !isManager(p.role))) return c.json({ error: "invalid_input", message: "Both people must be managers." }, 400);
    const id = newId("dlg");
    await d.insert(delegations).values({ id, orgId: u.orgId, fromUserId: from, toUserId: input.toUserId, startsOn: input.startsOn, endsOn: input.endsOn, createdBy: u.userId });
    const name = (x: string) => people.find((p) => p.id === x)?.name ?? "";
    setActivity(c, { entityId: id, subject: `${name(input.toUserId)} covers for ${name(from)}, ${input.startsOn} to ${input.endsOn}` });
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "team", id, op: "create" }));
    return c.json({ id }, 201);
  })
  .delete("/delegations/:id", requireAdmin(), requireFlag("cover_when_away"), async (c) => {
    const u = c.var.user;
    const d = db(c.env.DB);
    const row = await d.select().from(delegations).where(and(eq(delegations.id, c.req.param("id")), eq(delegations.orgId, u.orgId))).get();
    if (!row || (!seesAllDivisions(u.role) && row.fromUserId !== u.userId && row.createdBy !== u.userId)) return c.json({ error: "not_found" }, 404);
    await d.delete(delegations).where(eq(delegations.id, row.id));
    c.executionCtx.waitUntil(emitLive(c.env, u.orgId, { entity: "team", id: row.id, op: "delete" }));
    return c.body(null, 204);
  })

  // ---- Per-division settings (ADM7) ----
  .get("/division-settings", requireAdmin(), requireFlag("division_settings"), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const rows = await d
      .select({
        divisionId: divisions.id,
        name: divisions.name,
        weeklyHoursLimit: divisionSettings.weeklyHoursLimit,
        dailyHoursLimit: divisionSettings.dailyHoursLimit,
        announcementGroup: divisionSettings.announcementGroup,
      })
      .from(divisions)
      .leftJoin(divisionSettings, eq(divisionSettings.divisionId, divisions.id))
      .where(eq(divisions.orgId, orgId))
      .orderBy(divisions.name);
    const mine = c.var.user.divisionIds;
    return c.json(rows.filter((r) => mine === null || mine.includes(r.divisionId)) satisfies DivisionSettingsView[]);
  })
  .put("/division-settings/:divisionId", requireManager("settings"), requireFlag("division_settings"), async (c) => {
    const orgId = c.var.user.orgId;
    const divisionId = c.req.param("divisionId");
    const input = DivisionSettingsInput.parse(await c.req.json());
    const d = db(c.env.DB);
    const div = await d.select({ name: divisions.name }).from(divisions).where(and(eq(divisions.id, divisionId), eq(divisions.orgId, orgId))).get();
    if (!div) return c.json({ error: "not_found" }, 404);
    const values = { ...input, announcementGroup: input.announcementGroup || null, updatedAt: new Date().toISOString() };
    await d.insert(divisionSettings).values({ divisionId, orgId, ...values }).onConflictDoUpdate({ target: divisionSettings.divisionId, set: values });
    setActivity(c, { subject: div.name });
    c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: "division", id: divisionId, op: "update" }));
    return c.json({ divisionId, name: div.name, ...input } satisfies DivisionSettingsView);
  })

  // ---- Restore deleted records (ADM9) ----
  .get("/deleted", requireManager("edit_directory"), requireFlag("restore_deleted"), async (c) => {
    const rows = await db(c.env.DB)
      .select()
      .from(deletedRecords)
      .where(eq(deletedRecords.orgId, c.var.user.orgId))
      .orderBy(desc(deletedRecords.createdAt))
      .limit(100);
    return c.json(
      rows.map((r) => ({
        id: r.id,
        entityType: r.entityType,
        entityId: r.entityId,
        label: r.label,
        deletedByName: r.deletedByName,
        deletedAt: r.createdAt,
        restoredAt: r.restoredAt,
      })) satisfies DeletedRecordView[],
    );
  })
  .post("/deleted/:id/restore", requireManager("edit_directory"), requireFlag("restore_deleted"), async (c) => {
    const orgId = c.var.user.orgId;
    try {
      const r = await restoreDeleted(db(c.env.DB), orgId, c.req.param("id"));
      setActivity(c, { entityType: r.entityType, entityId: r.entityId });
      c.executionCtx.waitUntil(emitLive(c.env, orgId, { entity: r.entityType, id: r.entityId, op: "create" }));
      return c.json(r);
    } catch (e) {
      if (e instanceof RestoreError) return c.json({ error: e.code, message: e.message }, e.code === "not_found" ? 404 : 409);
      throw e;
    }
  })
  // Automation rules (AI8): "when this happens, do that".
  .get("/rules", requireManager("settings"), requireFlag("automation_rules"), async (c) => {
    const orgId = c.var.user.orgId;
    const d = db(c.env.DB);
    const rows = await d
      .select({ r: automationRules, targetName: users.name })
      .from(automationRules)
      .leftJoin(users, eq(users.id, automationRules.targetUserId))
      .where(eq(automationRules.orgId, orgId))
      .orderBy(automationRules.createdAt);
    const ids = rows.map((x) => x.r.id).concat("-");
    const stats = await d
      .select({ ruleId: automationRuleHits.ruleId, runs: sql<number>`count(*)`, last: sql<string | null>`max(${automationRuleHits.createdAt})` })
      .from(automationRuleHits)
      .where(and(inArray(automationRuleHits.ruleId, ids.slice(0, 80)), eq(automationRuleHits.acted, true)))
      .groupBy(automationRuleHits.ruleId);
    const by = new Map(stats.map((s) => [s.ruleId, s]));
    return c.json(
      rows.map(({ r, targetName }) => ({
        id: r.id,
        trigger: r.trigger,
        action: r.action,
        targetUserId: r.targetUserId,
        targetName,
        enabled: r.enabled,
        sentence: ruleSentence(r.trigger, r.action, targetName),
        runs: Number(by.get(r.id)?.runs ?? 0),
        lastRunAt: by.get(r.id)?.last ?? null,
        createdAt: r.createdAt,
      })) satisfies AutomationRuleView[],
    );
  })
  .get("/rules/managers", requireManager("settings"), requireFlag("automation_rules"), async (c) => {
    const rows = await db(c.env.DB)
      .select({ userId: users.id, name: users.name, role: users.role, roleId: users.roleId })
      .from(users)
      .where(and(eq(users.orgId, c.var.user.orgId), isNull(users.removedAt)))
      .orderBy(users.name);
    const label = await roleLabeller(db(c.env.DB), c.var.user.orgId);
    return c.json(rows.filter((r) => isManager(r.role)).map(({ roleId, ...r }) => ({ ...r, roleLabel: label({ role: r.role, roleId }) })));
  })
  .post("/rules", requireManager("settings"), requireFlag("automation_rules"), async (c) => {
    const input = AutomationRuleInput.parse(await c.req.json());
    const { orgId, userId } = c.var.user;
    const d = db(c.env.DB);
    const count = await d.select({ n: sql<number>`count(*)` }).from(automationRules).where(eq(automationRules.orgId, orgId)).get();
    if (Number(count?.n ?? 0) >= 30) return c.json({ error: "too_many", message: "That's 30 rules already; remove one first." }, 400);
    if (input.action === "notify_user") {
      const u = await d.select({ id: users.id }).from(users).where(and(eq(users.id, input.targetUserId!), eq(users.orgId, orgId), isNull(users.removedAt))).get();
      if (!u) return c.json({ error: "invalid_input", message: "Pick a manager in Roster." }, 400);
    }
    const id = newId("rul");
    await d.insert(automationRules).values({ id, orgId, trigger: input.trigger, action: input.action, targetUserId: input.action === "notify_user" ? input.targetUserId! : null, enabled: input.enabled ?? true, createdBy: userId });
    setActivity(c, { entityId: id, subject: ruleSentence(input.trigger, input.action) });
    return c.json({ id }, 201);
  })
  .patch("/rules/:id", requireManager("settings"), requireFlag("automation_rules"), async (c) => {
    const body = (await c.req.json()) as { enabled?: unknown };
    if (typeof body.enabled !== "boolean") return c.json({ error: "invalid_input" }, 400);
    const res = await db(c.env.DB)
      .update(automationRules)
      .set({ enabled: body.enabled })
      .where(and(eq(automationRules.id, c.req.param("id")), eq(automationRules.orgId, c.var.user.orgId)))
      .returning({ id: automationRules.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    return c.json({ ok: true });
  })
  .delete("/rules/:id", requireManager("settings"), requireFlag("automation_rules"), async (c) => {
    const res = await db(c.env.DB)
      .delete(automationRules)
      .where(and(eq(automationRules.id, c.req.param("id")), eq(automationRules.orgId, c.var.user.orgId)))
      .returning({ id: automationRules.id });
    if (!res[0]) return c.json({ error: "not_found" }, 404);
    return c.body(null, 204);
  });
