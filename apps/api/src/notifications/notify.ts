/**
 * notify(): the one way to tell a user something. Every notification lands in the bell; then
 * channels.ts sends it on as web push, email and (urgent only, opt-in) a text, per each
 * user's notification settings (docs/adr/0017). Recipients are resolved here, by role or by
 * Scribe, so role changes only touch recipients(). Never throws.
 */
import { and, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { dateIn } from "../assistant/util";
import type { NotificationAction, NotificationKind } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { emitLive } from "../live/hub";
import { fanOut } from "./channels";

export type Recipients =
  /** Everyone in the org with one of these roles (managers). */
  | { roles: SessionUser["role"][] }
  /** The managers responsible for a Shift: senior roles, plus Chief Scribes of its Provider's Division (docs/adr/0011). */
  | { managersOfShift: string }
  /** The signed-in accounts linked to these Scribes. */
  | { scribeIds: string[] }
  | { userIds: string[] };

export interface NotifyInput {
  orgId: string;
  to: Recipients;
  kind: NotificationKind;
  title: string;
  body?: string | null;
  link?: string | null;
  /** Same key for the same user = one notification. */
  dedupeKey?: string | null;
  /** The user who caused it; never notified about their own action. */
  exceptUserId?: string | null;
  /** Urgent (call-outs, same-day open shifts): high-priority push, and a text for users who opted in. */
  urgent?: boolean;
  /** One-tap actions (e.g. approve a pickup request) in the bell and on the phone notification. */
  actions?: NotificationAction[];
  /** Only the people named, not whoever covers for them (tests you send yourself). */
  noCovers?: boolean;
}

export async function recipients(env: Bindings, orgId: string, to: Recipients): Promise<string[]> {
  const d = db(env.DB);
  if ("userIds" in to) return to.userIds;
  if ("roles" in to) {
    const rows = await d
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.role, to.roles), isNull(schema.users.removedAt)));
    return rows.map((r) => r.id);
  }
  if ("managersOfShift" in to) {
    const seniors = await recipients(env, orgId, SENIOR_MANAGERS);
    const chiefs = await d
      .select({ id: schema.users.id })
      .from(schema.shifts)
      .innerJoin(schema.providers, eq(schema.providers.id, schema.shifts.providerId))
      .innerJoin(schema.managerDivisions, eq(schema.managerDivisions.divisionId, schema.providers.divisionId))
      .innerJoin(schema.users, eq(schema.users.id, schema.managerDivisions.userId))
      .where(
        and(
          eq(schema.shifts.id, to.managersOfShift),
          eq(schema.shifts.orgId, orgId),
          eq(schema.users.role, "chief_scribe"),
          isNull(schema.users.removedAt),
        ),
      );
    return [...new Set([...seniors, ...chiefs.map((r) => r.id)])];
  }
  if (!to.scribeIds.length) return [];
  const rows = await d
    .select({ userId: schema.scribes.userId })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, to.scribeIds)));
  return rows.flatMap((r) => (r.userId ? [r.userId] : []));
}

/**
 * Cover when away (ADM6, workstream 8): managers covering for an away recipient today get the
 * notification too. Scribes never delegate, so this only adds rows for managers.
 */
export async function withCovers(env: Bindings, orgId: string, userIds: string[]): Promise<string[]> {
  if (!userIds.length) return userIds;
  const today = dateIn(new Date());
  // D1 caps bound parameters per statement: ask in chunks.
  const rows: { to: string }[] = [];
  for (let i = 0; i < userIds.length; i += 80) {
    rows.push(
      ...(await db(env.DB)
        .select({ to: schema.delegations.toUserId })
        .from(schema.delegations)
        .where(
          and(
            eq(schema.delegations.orgId, orgId),
            inArray(schema.delegations.fromUserId, userIds.slice(i, i + 80)),
            lte(schema.delegations.startsOn, today),
            gte(schema.delegations.endsOn, today),
          ),
        )),
    );
  }
  return rows.length ? [...new Set([...userIds, ...rows.map((r) => r.to)])] : userIds;
}

export async function notify(env: Bindings, n: NotifyInput): Promise<number> {
  try {
    const named = await recipients(env, n.orgId, n.to);
    const users = (n.noCovers ? named : await withCovers(env, n.orgId, named)).filter((u) => u !== n.exceptUserId);
    if (!users.length) return 0;
    const d = db(env.DB);
    const rows = users.map((userId) => ({
      id: newId("ntf"),
      orgId: n.orgId,
      userId,
      kind: n.kind,
      title: n.title.slice(0, 200),
      body: n.body?.slice(0, 500) ?? null,
      link: n.link ?? null,
      dedupeKey: n.dedupeKey ?? null,
      urgent: !!n.urgent,
      actions: n.actions?.length ? n.actions : null,
    }));
    // D1 caps bound parameters per statement; insert in small batches.
    const created: (typeof schema.notifications.$inferSelect)[] = [];
    for (let i = 0; i < rows.length; i += 8) {
      created.push(...(await d.insert(schema.notifications).values(rows.slice(i, i + 8)).onConflictDoNothing().returning()));
    }
    if (created.length) await emitLive(env, n.orgId, { entity: "notification", id: n.kind, op: "create" }).catch(() => undefined);
    await fanOut(env, n.orgId, created);
    return created.length;
  } catch (err) {
    console.error("notify failed", err);
    return 0;
  }
}

/**
 * Senior roles: they see every Division and handle the Review Queue, intro meetings and
 * Change Requests. For something about one Shift, use { managersOfShift } so its Division's
 * Chief Scribes hear too.
 */
export const SENIOR_MANAGERS: Recipients = { roles: ["senior_chief", "account_manager"] };
/** @deprecated name kept for existing callers: same as SENIOR_MANAGERS. */
export const MANAGERS = SENIOR_MANAGERS;
