/**
 * Mention a manager (COM5, docs/adr/0031): "@Dana Lee" in a Shift Comment, Task or Chat message
 * notifies that manager and lists it on their Today page. In Shift Comments and Tasks only managers
 * can be mentioned; in Chat anyone reading the channel can (inbox #53). Someone who couldn't see the
 * place isn't notified.
 */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { findMentions, MANAGER_ROLES, type Mentionable } from "@scribe-ops/shared";
import { db, newId, schema, type DB } from "../db/client";
import type { Bindings } from "../env";
import { notify } from "../notifications/notify";

const { users } = schema;

/** Every manager in the org who can sign in, by name. */
export async function mentionables(d: DB, orgId: string): Promise<(Mentionable & { role: string })[]> {
  return d
    .select({ userId: users.id, name: users.name, role: users.role })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.role, [...MANAGER_ROLES]), isNull(users.removedAt)))
    .orderBy(users.name);
}

export interface MentionSource {
  orgId: string;
  by: { userId: string; name: string };
  where: "shift_comment" | "task" | "chat";
  /** The Shift, Task or chat channel. */
  entityId: string;
  /** The comment or message id (the Task id for Tasks). */
  sourceId: string;
  text: string;
  link: string;
  /** "a shift comment on Dr. Lee, Mon Dec 18". */
  place: string;
  /** Who can be mentioned here. Default: every manager (Chat passes everyone reading the channel, inbox #53). */
  people?: Mentionable[];
  /** Filters out managers who can't see the place. Default: everyone. */
  canSee?: (userIds: string[]) => Promise<Set<string>>;
}

/** Records and notifies new mentions. Mentioning yourself, or the same person twice in one text, does nothing. Never throws. */
export async function recordMentions(env: Bindings, m: MentionSource): Promise<string[]> {
  try {
    if (!m.text.includes("@")) return [];
    const d = db(env.DB);
    const people = m.people ?? (await mentionables(d, m.orgId));
    let ids = findMentions(m.text, people)
      .map((p) => p.userId)
      .filter((id) => id !== m.by.userId);
    if (!ids.length) return [];
    if (m.canSee) {
      const ok = await m.canSee(ids);
      ids = ids.filter((id) => ok.has(id));
    }
    const excerpt = m.text.replace(/\s+/g, " ").trim().slice(0, 160);
    const fresh: string[] = [];
    for (const userId of ids) {
      const row = await d
        .insert(schema.mentions)
        .values({ id: newId("men"), orgId: m.orgId, userId, byUserId: m.by.userId, byName: m.by.name, where: m.where, entityId: m.entityId, sourceId: m.sourceId, excerpt, link: m.link })
        .onConflictDoNothing()
        .returning({ id: schema.mentions.id });
      if (row[0]) fresh.push(userId);
    }
    if (fresh.length) {
      await notify(env, {
        orgId: m.orgId,
        to: { userIds: fresh },
        kind: "mention",
        title: `${m.by.name} mentioned you in ${m.place}`,
        body: excerpt,
        link: m.link,
        dedupeKey: `mention:${m.sourceId}`,
        exceptUserId: m.by.userId,
      });
    }
    return fresh;
  } catch (err) {
    console.error("mentions failed", err);
    return [];
  }
}

/** Managers among userIds who may see Shifts of this Provider: senior roles, and Chief Scribes of its Division. */
export async function managersSeeingProvider(d: DB, orgId: string, providerId: string | null, userIds: string[]): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const rows = await d
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(and(eq(users.orgId, orgId), inArray(users.id, userIds)));
  const ok = new Set(rows.filter((r) => r.role === "senior_chief" || r.role === "account_manager").map((r) => r.id));
  const chiefs = rows.filter((r) => r.role === "chief_scribe").map((r) => r.id);
  if (chiefs.length && providerId) {
    const p = await d.select({ divisionId: schema.providers.divisionId }).from(schema.providers).where(and(eq(schema.providers.id, providerId), eq(schema.providers.orgId, orgId))).get();
    if (p?.divisionId) {
      const md = await d
        .select({ userId: schema.managerDivisions.userId })
        .from(schema.managerDivisions)
        .where(and(eq(schema.managerDivisions.divisionId, p.divisionId), inArray(schema.managerDivisions.userId, chiefs)));
      for (const r of md) ok.add(r.userId);
    }
  }
  return ok;
}
