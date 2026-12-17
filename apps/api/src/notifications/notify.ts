/**
 * notify(): the one way to raise an in-app notification (the bell). Ale chose in-app only
 * for now (2026-12-17); phone push comes with the iOS/Android apps. Recipients are resolved
 * here, by role or by Scribe, so role changes only touch recipients(). Never throws.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { NotificationKind } from "@scribe-ops/shared";
import { db, newId, schema } from "../db/client";
import type { Bindings, SessionUser } from "../env";
import { emitLive } from "../live/hub";

export type Recipients =
  /** Everyone in the org with one of these roles (managers). */
  | { roles: SessionUser["role"][] }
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
}

export async function recipients(env: Bindings, orgId: string, to: Recipients): Promise<string[]> {
  const d = db(env.DB);
  if ("userIds" in to) return to.userIds;
  if ("roles" in to) {
    const rows = await d
      .select({ id: schema.users.id })
      .from(schema.users)
      .where(and(eq(schema.users.orgId, orgId), inArray(schema.users.role, to.roles)));
    return rows.map((r) => r.id);
  }
  if (!to.scribeIds.length) return [];
  const rows = await d
    .select({ userId: schema.scribes.userId })
    .from(schema.scribes)
    .where(and(eq(schema.scribes.orgId, orgId), inArray(schema.scribes.id, to.scribeIds)));
  return rows.flatMap((r) => (r.userId ? [r.userId] : []));
}

export async function notify(env: Bindings, n: NotifyInput): Promise<number> {
  try {
    const users = (await recipients(env, n.orgId, n.to)).filter((u) => u !== n.exceptUserId);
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
    }));
    // D1 caps bound parameters per statement; insert in small batches.
    let created = 0;
    for (let i = 0; i < rows.length; i += 8) {
      const res = await d.insert(schema.notifications).values(rows.slice(i, i + 8)).onConflictDoNothing().returning({ id: schema.notifications.id });
      created += res.length;
    }
    if (created) await emitLive(env, n.orgId, { entity: "notification", id: n.kind, op: "create" }).catch(() => undefined);
    return created;
  } catch (err) {
    console.error("notify failed", err);
    return 0;
  }
}

/** Managers who run the schedule. Today that is the Admin role. */
export const MANAGERS: Recipients = { roles: ["admin"] };
