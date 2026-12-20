/**
 * Settings history (ADM4, docs/adr/0032). One middleware records every settings save: for a PUT
 * to a path in AREAS, it reads the settings rows before and after the route runs and stores each
 * changed row (before and after) in settings_changes. Settings routes stay as they are: a new
 * settings area is one entry in AREAS. Revert writes the "before" values back, but only while
 * nothing has changed those values since (otherwise it would quietly undo a later change).
 */
import { and, desc, eq, type SQL } from "drizzle-orm";
import type { MiddlewareHandler } from "hono";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import { allowed, type LiveEntity, type SettingsChangeView, type SettingsFieldChange } from "@scribe-ops/shared";
import { loadUser } from "../auth/session";
import { db, newId, schema, type DB } from "../db/client";
import type { AppEnv, Bindings, SessionUser } from "../env";
import { emitLive } from "../live/hub";

type Row = Record<string, unknown>;

interface Area {
  area: string;
  label: string;
  table: SQLiteTable & Record<string, SQLiteColumn>;
  /** PUT paths that save this area; named groups become row filters (e.g. divisionId). */
  paths: RegExp[];
  /** Columns (other than org) that tell one row from another; [] = one row per org. */
  keys: string[];
  /** Columns that change on their own (cursors, timestamps, one-time seeds): not shown or reverted. */
  ignore: string[];
  live: LiveEntity;
}

const t = schema;
export const AREAS: Area[] = [
  { area: "schedule", label: "Schedule", table: t.scheduleSettings as never, paths: [/^\/api\/schedule\/settings$/, /^\/api\/calendar\/publishing$/, /^\/api\/calendar\/travel$/], keys: [], ignore: [], live: "schedule_settings" },
  { area: "coverage", label: "Coverage", table: t.coverageSettings as never, paths: [/^\/api\/coverage\/settings$/], keys: [], ignore: [], live: "coverage" },
  { area: "time_off", label: "Time off rules", table: t.timeOffRules as never, paths: [/^\/api\/time-off\/rules$/], keys: [], ignore: [], live: "time_off" },
  { area: "attendance", label: "Attendance", table: t.attendanceSettings as never, paths: [/^\/api\/attendance\/settings$/], keys: [], ignore: ["requirementsSeeded", "timeCodesSeeded"], live: "schedule_settings" },
  { area: "time_cards", label: "Time cards", table: t.timeCardSettings as never, paths: [/^\/api\/time-cards\/settings$/], keys: [], ignore: [], live: "time_card" },
  { area: "email", label: "Email", table: t.emailSettings as never, paths: [/^\/api\/email\/settings$/], keys: [], ignore: ["updatedAt"], live: "email" },
  { area: "messaging", label: "Notifications and messaging", table: t.messagingSettings as never, paths: [/^\/api\/messages\/settings$/], keys: [], ignore: ["updatedAt"], live: "messaging" },
  { area: "security", label: "Security", table: t.securitySettings as never, paths: [/^\/api\/security\/settings$/], keys: [], ignore: [], live: "schedule_settings" },
  { area: "reports", label: "Reports", table: t.reportSettings as never, paths: [/^\/api\/metrics\/report-settings$/], keys: [], ignore: ["updatedAt"], live: "schedule_settings" },
  { area: "portal", label: "Scribe portal", table: t.portalSettings as never, paths: [/^\/api\/scribe-portal\/settings$/], keys: [], ignore: ["updatedAt"], live: "scribe" },
  { area: "people", label: "People", table: t.peopleSettings as never, paths: [/^\/api\/talent\/settings$/], keys: [], ignore: [], live: "scribe" },
  { area: "assistant", label: "Assistant", table: t.assistantSettings as never, paths: [/^\/api\/assistant\/settings$/], keys: [], ignore: ["inboxCursor", "lastInboxRunAt", "lastInboxError", "updatedAt"], live: "suggestion" },
  { area: "chief_ops", label: "Chief daily operations", table: t.chiefOpsSettings as never, paths: [/^\/api\/chief-ops\/settings$/], keys: [], ignore: [], live: "coverage" },
  { area: "tunables", label: "Settings values", table: t.orgTunables as never, paths: [/^\/api\/tunables$/], keys: ["key"], ignore: [], live: "schedule_settings" },
  { area: "words", label: "Words", table: t.orgWords as never, paths: [/^\/api\/words$/], keys: ["key"], ignore: [], live: "words" },
  { area: "division", label: "Division settings", table: t.divisionSettings as never, paths: [/^\/api\/admin-tools\/division-settings\/(?<divisionId>[^/]+)$/], keys: ["divisionId"], ignore: ["updatedAt"], live: "division" },
];

const areaOf = (key: string) => AREAS.find((a) => a.area === key);
const col = (a: Area, name: string) => a.table[name] as SQLiteColumn;

function rowWhere(a: Area, orgId: string, filter: Record<string, string>): SQL {
  const parts = [eq(col(a, "orgId"), orgId), ...Object.entries(filter).map(([k, v]) => eq(col(a, k), v))];
  return and(...parts)!;
}

async function snapshot(d: DB, a: Area, orgId: string, filter: Record<string, string>): Promise<Row[]> {
  return (await d.select().from(a.table).where(rowWhere(a, orgId, filter)).all()) as Row[];
}

const keyOf = (a: Area, r: Row) => JSON.stringify(Object.fromEntries(a.keys.map((k) => [k, r[k]])));
const same = (x: unknown, y: unknown) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);

/** Field-by-field differences, ignoring the org and the area's ignored columns. */
export function diffRows(a: Pick<Area, "ignore" | "keys">, before: Row | null, after: Row | null): SettingsFieldChange[] {
  const skip = new Set(["orgId", ...a.ignore, ...a.keys]);
  const fields = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].filter((f) => !skip.has(f));
  return fields.filter((f) => !same(before?.[f], after?.[f])).map((f) => ({ field: f, before: before ? (before[f] ?? null) : "(default)", after: after ? (after[f] ?? null) : "(default)" }));
}

/** Stores one change per row that a save changed. */
export async function recordChanges(
  d: DB,
  a: Area,
  orgId: string,
  user: { userId: string; name: string } | null,
  before: Row[],
  after: Row[],
  revertOf: string | null = null,
): Promise<string[]> {
  const keys = new Set([...before, ...after].map((r) => keyOf(a, r)));
  const ids: string[] = [];
  for (const k of keys) {
    const b = before.find((r) => keyOf(a, r) === k) ?? null;
    const n = after.find((r) => keyOf(a, r) === k) ?? null;
    if (!diffRows(a, b, n).length) continue;
    const id = newId("stc");
    ids.push(id);
    await d.insert(schema.settingsChanges).values({
      id,
      orgId,
      area: a.area,
      rowKey: k,
      before: b,
      after: n,
      changedBy: user?.userId ?? null,
      changedByName: user?.name ?? null,
      revertOf,
    });
  }
  return ids;
}

export function matchArea(path: string): { area: Area; filter: Record<string, string> } | null {
  for (const a of AREAS) {
    for (const re of a.paths) {
      const m = path.match(re);
      if (m) return { area: a, filter: Object.fromEntries(Object.entries(m.groups ?? {}).map(([k, v]) => [k, decodeURIComponent(v)])) };
    }
  }
  return null;
}

/** Records settings saves. Runs before the route's own auth, so it signs the user in itself and skips anyone without the settings permission. */
export function settingsHistoryMiddleware(): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const hit = c.req.method === "PUT" ? matchArea(c.req.path) : null;
    if (!hit) return next();
    let user: SessionUser | null = null;
    let before: Row[] | null = null;
    const d = db(c.env.DB);
    try {
      user = await loadUser(c);
      if (user && allowed(user, "settings")) before = await snapshot(d, hit.area, user.orgId, hit.filter);
    } catch {
      before = null;
    }
    await next();
    if (!user || !before || c.res.status >= 300) return;
    try {
      const after = await snapshot(d, hit.area, user.orgId, hit.filter);
      const ids = await recordChanges(d, hit.area, user.orgId, user, before, after);
      if (ids.length) c.executionCtx.waitUntil(emitLive(c.env, user.orgId, { entity: "admin_health", id: "settings_history", op: "create" }));
    } catch (err) {
      console.warn("settings history not recorded", err);
    }
  };
}

// ---- Reading and reverting ------------------------------------------------------

function areaLabel(area: string, rowKey: string, divisionNames: Map<string, string>): string {
  const a = areaOf(area);
  if (!a) return area;
  const key = JSON.parse(rowKey) as Record<string, string>;
  if (area === "division") return `Division settings: ${divisionNames.get(key.divisionId ?? "") ?? "removed Division"}`;
  return a.label;
}

/** The latest change of each row, so we know which changes can still be reverted. */
async function latestPerRow(d: DB, orgId: string): Promise<Set<string>> {
  const rows = await d
    .select({ id: schema.settingsChanges.id, area: schema.settingsChanges.area, rowKey: schema.settingsChanges.rowKey })
    .from(schema.settingsChanges)
    .where(eq(schema.settingsChanges.orgId, orgId))
    .orderBy(desc(schema.settingsChanges.createdAt), desc(schema.settingsChanges.id))
    .limit(500);
  const seen = new Set<string>();
  const latest = new Set<string>();
  for (const r of rows) {
    const k = `${r.area}|${r.rowKey}`;
    if (seen.has(k)) continue;
    seen.add(k);
    latest.add(r.id);
  }
  return latest;
}

export async function settingsHistory(env: Bindings, orgId: string, limit = 100): Promise<SettingsChangeView[]> {
  const d = db(env.DB);
  const rows = await d
    .select()
    .from(schema.settingsChanges)
    .where(eq(schema.settingsChanges.orgId, orgId))
    .orderBy(desc(schema.settingsChanges.createdAt), desc(schema.settingsChanges.id))
    .limit(limit);
  const divs = await d.select({ id: schema.divisions.id, name: schema.divisions.name }).from(schema.divisions).where(eq(schema.divisions.orgId, orgId));
  const names = new Map(divs.map((x) => [x.id, x.name]));
  const latest = await latestPerRow(d, orgId);
  const out: SettingsChangeView[] = [];
  for (const r of rows) {
    const a = areaOf(r.area);
    out.push({
      id: r.id,
      area: r.area,
      areaLabel: areaLabel(r.area, r.rowKey, names),
      changedBy: r.changedByName,
      changedAt: r.createdAt,
      fields: a ? diffRows(a, r.before, r.after) : [],
      revertOf: r.revertOf,
      revertedAt: r.revertedAt,
      revertedBy: r.revertedByName,
      canRevert: !!a && !r.revertedAt && !r.revertOf && latest.has(r.id),
    });
  }
  return out;
}

export type RevertResult = { ok: true; id: string } | { ok: false; error: "not_found" | "already_reverted" | "changed_since" };

/** Puts a change's "before" values back, recorded as a new change. Refuses when the row changed since. */
export async function revertChange(env: Bindings, user: SessionUser, changeId: string): Promise<RevertResult> {
  const d = db(env.DB);
  const ch = await d
    .select()
    .from(schema.settingsChanges)
    .where(and(eq(schema.settingsChanges.id, changeId), eq(schema.settingsChanges.orgId, user.orgId)))
    .get();
  const a = ch && areaOf(ch.area);
  if (!ch || !a) return { ok: false, error: "not_found" };
  if (ch.revertedAt || ch.revertOf) return { ok: false, error: "already_reverted" };
  const filter = JSON.parse(ch.rowKey) as Record<string, string>;
  const current = (await snapshot(d, a, user.orgId, filter))[0] ?? null;
  // Only the fields this change touched must still hold its "after" values.
  const touched = diffRows(a, ch.before, ch.after).map((f) => f.field);
  const unchanged = ch.after === null ? current === null : current !== null && touched.every((f) => same(current[f], ch.after![f]));
  if (!unchanged) return { ok: false, error: "changed_since" };
  const where = rowWhere(a, user.orgId, filter);
  if (ch.before === null) {
    await d.delete(a.table).where(where);
  } else if (current === null) {
    await d.insert(a.table).values(ch.before as never);
  } else {
    await d.update(a.table).set(Object.fromEntries(touched.map((f) => [f, ch.before![f] ?? null])) as never).where(where);
  }
  const after = (await snapshot(d, a, user.orgId, filter))[0] ?? null;
  const [id] = await recordChanges(d, a, user.orgId, user, current ? [current] : [], after ? [after] : [], ch.id);
  await d
    .update(schema.settingsChanges)
    .set({ revertedAt: new Date().toISOString(), revertedByName: user.name })
    .where(eq(schema.settingsChanges.id, ch.id));
  await emitLive(env, user.orgId, { entity: a.live, id: a.area, op: "update" });
  return { ok: true, id: id ?? ch.id };
}
